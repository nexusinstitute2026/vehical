import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useProfile } from '@/app/authContext'
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  KpiCard,
  LoadingState,
  PageHeader,
} from '@/components/ui'
import { Notice, type NoticeTone } from '@/components/Notice'
import { errorMessageKey } from '@/components/errorMessage'
import { useAsyncData } from '@/hooks/useAsync'
import {
  driverAccountSummary,
  driverStatement,
  effectiveDepositTarget,
  rentReceivable,
  scopeDriverRecords,
  type DriverEntryKind,
} from '@/domain/driverAccount'
import {
  CASH_DRIVER_ENTRY_KINDS,
  driverEntryInputSchema,
  fieldErrors,
  parseNumberInput,
} from '@/domain/schemas'
import { formatBusinessDate, todayBusinessDate } from '@/lib/dates'
import { AppError } from '@/lib/errors'
import { formatLkr, formatSignedLkr } from '@/lib/format'
import { useI18n, type MessageKey } from '@/lib/i18n'
import { listAccounts, listVehicles } from '@/services/catalog'
import { listDrivers } from '@/services/drivers'
import {
  accountStatus,
  driverStatus,
  isDriverActive,
  isVehicleActive,
  pickerAccounts,
} from '@/domain/entityStatus'
import {
  assignLegacyToDriver,
  createDriverEntry,
  listDriverEntries,
  softDeleteDriverEntry,
  updateDriverEntry,
} from '@/services/driverAccount'
import { listLedgerTransactions } from '@/services/transactions'
import { listVehicleLogs } from '@/services/vehicleLogs'
import type {
  Account,
  DriverAccountEntry,
  DriverProfile,
  Transaction,
  Vehicle,
  VehicleLog,
} from '@/types/models'

type Banner = { tone: NoticeTone; text: string }

const EMPTY_VEHICLES: Vehicle[] = []
const EMPTY_ACCOUNTS: Account[] = []
const EMPTY_TXNS: Transaction[] = []
const EMPTY_LOGS: VehicleLog[] = []
const EMPTY_ENTRIES: DriverAccountEntry[] = []
const EMPTY_DRIVERS: DriverProfile[] = []

const OPENING_KINDS: DriverEntryKind[] = [
  'opening_owed_to_driver',
  'opening_driver_owes',
  'opening_deposit_held',
  'adjustment_owed_to_driver',
  'adjustment_driver_owes',
]

function FieldError({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p role="alert" className="mt-1 text-xs font-medium text-danger">
      {message}
    </p>
  )
}

export function DriverAccountPage() {
  const { t, locale } = useI18n()
  const profile = useProfile()
  const [vehicleId, setVehicleId] = useState('')
  const [driverId, setDriverId] = useState('')
  const [showLegacy, setShowLegacy] = useState(false)
  const [assignConfirm, setAssignConfirm] = useState(false)
  const [banner, setBanner] = useState<Banner | null>(null)
  const [formKind, setFormKind] = useState<DriverEntryKind | null>(null)
  const [editing, setEditing] = useState<DriverAccountEntry | null>(null)
  const [deleting, setDeleting] = useState<DriverAccountEntry | null>(null)
  const [busy, setBusy] = useState(false)

  const [amount, setAmount] = useState('')
  const [businessDate, setBusinessDate] = useState(todayBusinessDate())
  const [accountId, setAccountId] = useState('')
  const [appliedKind, setAppliedKind] = useState<'arrears' | 'damage_expense'>('arrears')
  const [appliedRefId, setAppliedRefId] = useState('')
  const [notes, setNotes] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})

  const query = useAsyncData(async () => {
    const [vehicles, accounts, transactions, logs, entries, drivers] =
      await Promise.all([
        listVehicles(true),
        listAccounts(true),
        listLedgerTransactions({ from: null, to: null }),
        listVehicleLogs({ from: null, to: null }),
        listDriverEntries(),
        // All statuses incl. removed: a balance must stay visible/labelled.
        listDrivers(true, { includeRemoved: true }),
      ])
    return { vehicles, accounts, transactions, logs, entries, drivers }
  }, [])

  const vehicles = query.data?.vehicles ?? EMPTY_VEHICLES
  const accounts = query.data?.accounts ?? EMPTY_ACCOUNTS
  const transactions = query.data?.transactions ?? EMPTY_TXNS
  const allLogs = query.data?.logs ?? EMPTY_LOGS
  const allEntries = query.data?.entries ?? EMPTY_ENTRIES
  const drivers = query.data?.drivers ?? EMPTY_DRIVERS

  const driver =
    drivers.find((row) => row.id === driverId) ??
    drivers.find((row) =>
      vehicles.some(
        (vehicle) => vehicle.currentDriverId === row.id && isVehicleActive(vehicle),
      ),
    ) ??
    drivers.find((row) => isDriverActive(row)) ??
    drivers[0] ??
    null
  const vehicle =
    vehicles.find((row) => row.id === vehicleId) ??
    vehicles.find((row) => driver && row.currentDriverId === driver.id) ??
    vehicles.find((row) => isVehicleActive(row)) ??
    vehicles[0] ??
    null
  const legacyScope = vehicle
    ? { legacyVehicleId: vehicle.id, legacyVehicleAccountId: vehicle.accountId }
    : {}
  const scoped = useMemo(
    () =>
      scopeDriverRecords(
        { transactions, logs: allLogs, entries: allEntries },
        showLegacy || !driver ? legacyScope : { driverId: driver.id },
      ),
    // legacyScope is derived from vehicle each render
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transactions, allLogs, allEntries, showLegacy, driver, vehicle],
  )
  const logs = scoped.logs
  const entries = scoped.entries
  const scopedTxns = scoped.transactions
  const summary = useMemo(
    () => driverAccountSummary({ transactions: scopedTxns, logs, entries }),
    [scopedTxns, logs, entries],
  )
  const statement = useMemo(
    () => driverStatement({ transactions: scopedTxns, logs, entries }).slice().reverse(),
    [scopedTxns, logs, entries],
  )
  const legacyScoped = useMemo(
    () =>
      scopeDriverRecords(
        { transactions, logs: allLogs, entries: allEntries },
        legacyScope,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transactions, allLogs, allEntries, vehicle],
  )
  const legacySummary = useMemo(
    () => driverAccountSummary(legacyScoped),
    [legacyScoped],
  )
  const legacyCount =
    legacyScoped.entries.length +
    legacyScoped.logs.length +
    legacyScoped.transactions.filter(
      (txn) => txn.type === 'expense' && (txn.driverPaidLkr ?? 0) > 0,
    ).length
  const arrearsLogs = useMemo(
    () => logs.filter((log) => rentReceivable(log) > 0),
    [logs],
  )
  const damageExpenses = useMemo(
    () => scopedTxns.filter((txn) => txn.type === 'expense'),
    [scopedTxns],
  )

  const target = showLegacy || !driver ? (vehicle?.securityDepositTargetLkr ?? null) : effectiveDepositTarget(driver, vehicle)
  const depositRemaining = target === null ? null : Math.max(0, target - summary.depositHeld)
  const depositHint =
    target === null
      ? t('driverAccount.depositNoTarget')
      : depositRemaining !== null && depositRemaining > 0
        ? t('driverAccount.depositTargetLine', {
            target: formatLkr(target),
            remaining: formatLkr(depositRemaining),
          })
        : t('driverAccount.depositComplete')
  const netHint =
    summary.netWithDeposit > 0
      ? t('driverAccount.netOwedToDriver')
      : summary.netWithDeposit < 0
        ? t('driverAccount.netDriverOwes')
        : t('driverAccount.netSettled')

  function openForm(kind: DriverEntryKind, entry: DriverAccountEntry | null = null) {
    setEditing(entry)
    setFormKind(kind)
    setAmount(entry ? String(entry.amountLkr) : '')
    setBusinessDate(entry?.businessDate ?? todayBusinessDate())
    setAccountId(entry?.accountId ?? vehicle?.accountId ?? accounts[0]?.id ?? '')
    setAppliedKind(entry?.appliedTo?.kind ?? 'arrears')
    setAppliedRefId(entry?.appliedTo?.refId ?? '')
    setNotes(entry?.notes ?? '')
    setErrors({})
    setBanner(null)
  }

  function closeForm() {
    setFormKind(null)
    setEditing(null)
    setErrors({})
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (!vehicle || !formKind) return
    const cashKind = (CASH_DRIVER_ENTRY_KINDS as readonly string[]).includes(formKind)
    const candidate = {
      vehicleId: editing?.vehicleId ?? vehicle.id,
      driverId: showLegacy || !driver ? (editing?.driverId ?? null) : driver.id,
      kind: formKind,
      amountLkr: parseNumberInput(amount) ?? Number.NaN,
      businessDate,
      accountId: cashKind ? accountId || null : null,
      appliedTo:
        formKind === 'deposit_applied'
          ? { kind: appliedKind, refId: appliedRefId }
          : null,
      notes,
    }
    const parsed = driverEntryInputSchema.safeParse(candidate)
    if (!parsed.success) {
      const raw = fieldErrors(parsed.error)
      const next: Record<string, string> = {}
      for (const key of Object.keys(raw)) {
        next[key] =
          key === 'amountLkr'
            ? t('driverAccount.amountInvalid')
            : key === 'accountId'
              ? t('driverAccount.accountRequired')
              : key.startsWith('appliedTo')
                ? t('driverAccount.appliedRequired')
                : t('error.invalid')
      }
      setErrors(next)
      return
    }
    setBusy(true)
    try {
      if (editing) await updateDriverEntry(editing.id, parsed.data, profile.uid)
      else await createDriverEntry(parsed.data, profile.uid)
      closeForm()
      setBanner({ tone: 'success', text: t('driverAccount.saved') })
      query.reload()
    } catch (reason) {
      const ceiling =
        reason instanceof AppError && typeof reason.details?.amountLkr === 'number'
          ? formatLkr(reason.details.amountLkr)
          : ''
      const text =
        reason instanceof AppError && reason.code === 'settlement_exceeds_owed'
          ? t('driverAccount.settlementExceedsOwed', { amount: ceiling })
          : reason instanceof AppError && reason.code === 'deposit_exceeds_held'
            ? t('driverAccount.depositExceedsHeld', { amount: ceiling })
            : reason instanceof AppError && reason.message === 'applied_exceeds_ref'
              ? t('driverAccount.appliedExceeds', { amount: ceiling })
              : reason instanceof AppError && reason.message === 'applied_ref_missing'
                ? t('driverAccount.appliedRequired')
                : t(errorMessageKey(reason, 'driverAccount.saveError'))
      setBanner({ tone: 'error', text })
    } finally {
      setBusy(false)
    }
  }

  async function onDelete() {
    if (!deleting) return
    setBusy(true)
    try {
      await softDeleteDriverEntry(deleting.id, profile.uid)
      setDeleting(null)
      setBanner({ tone: 'success', text: t('driverAccount.deleted') })
      query.reload()
    } catch (reason) {
      setBanner({
        tone: 'error',
        text: t(errorMessageKey(reason, 'driverAccount.saveError')),
      })
    } finally {
      setBusy(false)
    }
  }

  async function onAssignLegacy() {
    if (!vehicle || !driver) return
    setBusy(true)
    try {
      const counts = await assignLegacyToDriver(
        vehicle.id,
        vehicle.accountId,
        driver.id,
        profile.uid,
      )
      setAssignConfirm(false)
      setShowLegacy(false)
      setBanner({
        tone: 'success',
        text: t('driverAccount.assignLegacyDone', { count: counts.total }),
      })
      query.reload()
    } catch (reason) {
      setBanner({
        tone: 'error',
        text: t(errorMessageKey(reason, 'driverAccount.saveError')),
      })
    } finally {
      setBusy(false)
    }
  }

  const kindLabel = (kind: string) =>
    t(`driverAccount.kind.${kind}` as MessageKey)
  const statementLabel = (labelKey: string) =>
    labelKey === 'driverPaidRepair' || labelKey === 'rentOffset' || labelKey === 'rentUnpaid'
      ? t(`driverAccount.statement.${labelKey}` as MessageKey)
      : kindLabel(labelKey)

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('driverAccount.title')}
        subtitle={t('driverAccount.subtitle')}
        icon="driver"
        actions={
          <div className="flex flex-wrap gap-2">
            {drivers.length > 0 && driver && (
              <select
                aria-label={t('driverAccount.selectDriver')}
                className="input w-auto"
                value={showLegacy ? '__legacy__' : driver.id}
                onChange={(event) => {
                  if (event.target.value === '__legacy__') {
                    setShowLegacy(true)
                  } else {
                    setShowLegacy(false)
                    setDriverId(event.target.value)
                    const assigned = vehicles.find(
                      (row) => row.currentDriverId === event.target.value,
                    )
                    if (assigned) setVehicleId(assigned.id)
                  }
                }}
              >
                {drivers.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                    {row.deletedAt
                      ? ` (${t('entity.status.removed')})`
                      : driverStatus(row) !== 'active'
                        ? ` (${t(`entity.status.${driverStatus(row)}`)})`
                        : ''}
                  </option>
                ))}
                <option value="__legacy__">{t('driverAccount.legacyUnassigned')}</option>
              </select>
            )}
            {vehicle && (
              <select
                aria-label={t('driverAccount.vehicleContext')}
                className="input w-auto"
                value={vehicle.id}
                onChange={(event) => setVehicleId(event.target.value)}
              >
                {vehicles.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.plateNumber}
                  </option>
                ))}
              </select>
            )}
          </div>
        }
      />

      {banner && (
        <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
          {banner.text}
        </Notice>
      )}

      {query.loading && !query.data ? (
        <LoadingState />
      ) : query.error && !query.data ? (
        <ErrorState message={t('driverAccount.loadError')} onRetry={query.reload} />
      ) : !vehicle ? (
        <EmptyState title={t('settings.noVehicles')} />
      ) : (
        <>
          <section className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 xl:grid-cols-4">
            <KpiCard
              label={t('driverAccount.depositHeld')}
              value={formatLkr(summary.depositHeld)}
              hint={depositHint}
              icon="shield"
            />
            <KpiCard
              label={t('driverAccount.owedToDriver')}
              value={formatLkr(summary.payableOwed)}
              hint={t('driverAccount.owedHint')}
              icon="wallet"
            />
            <KpiCard
              label={t('driverAccount.driverOwes')}
              value={formatLkr(summary.driverOwesBusiness)}
              hint={t('driverAccount.driverOwesHint')}
              icon="receipt"
            />
            <KpiCard
              hero
              label={t('driverAccount.net')}
              value={formatLkr(summary.netWithDeposit)}
              hint={netHint}
              tone={summary.netWithDeposit < 0 ? 'negative' : 'positive'}
              icon="scale"
            />
          </section>

          {!driver && (
            <Notice tone="info">{t('driverAccount.noDriverProfile')}</Notice>
          )}
          {showLegacy && vehicle && (
            <Notice tone="warning">
              {t('driverAccount.showingLegacy', { vehicle: vehicle.plateNumber })}{' '}
              {t('driverAccount.legacyHelp')}
            </Notice>
          )}
          {!showLegacy && driver && vehicle && legacyCount > 0 && (
            <section className="card flex flex-wrap items-center gap-3 p-4 sm:p-5">
              <div className="min-w-0 flex-1 basis-64">
                <h2 className="font-display text-lg font-medium text-ink-900">
                  {t('driverAccount.legacyUnassigned')} · {vehicle.plateNumber}
                </h2>
                <p className="mt-0.5 text-xs text-ink-500">
                  {t('driverAccount.legacyHelp')}
                </p>
                <p className="tnum mt-1 text-sm font-medium text-ink-900">
                  {t('driverAccount.net')}: {formatLkr(legacySummary.netWithDeposit)} ·{' '}
                  {t('driverAccount.depositHeld')}: {formatLkr(legacySummary.depositHeld)}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setShowLegacy(true)}
                >
                  {t('driverAccount.legacyUnassigned')}
                </button>
                {profile.role === 'admin' && (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => setAssignConfirm(true)}
                  >
                    {t('driverAccount.assignLegacy')}
                  </button>
                )}
              </div>
            </section>
          )}

          {!showLegacy && driver && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-accent" onClick={() => openForm('deposit_received')}>
              {t('driverAccount.addDeposit')}
            </button>
            <button type="button" className="btn-secondary" onClick={() => openForm('cash_settlement')}>
              {t('driverAccount.settleCash')}
            </button>
            <button type="button" className="btn-secondary" onClick={() => openForm('deposit_returned')}>
              {t('driverAccount.returnDeposit')}
            </button>
            <button type="button" className="btn-secondary" onClick={() => openForm('deposit_applied')}>
              {t('driverAccount.applyDeposit')}
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => openForm('opening_owed_to_driver')}
            >
              {t('driverAccount.opening')}
            </button>
          </div>
          )}

          {formKind && (
            <form onSubmit={onSubmit} noValidate className="card space-y-4 p-4 sm:p-6">
              <h2 className="font-display text-xl font-medium text-ink-900">
                {editing ? t('driverAccount.editEntry') : kindLabel(formKind)}
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                {OPENING_KINDS.includes(formKind) && (
                  <div>
                    <label className="label" htmlFor="driver-entry-kind">
                      {t('driverAccount.opening')}
                    </label>
                    <select
                      id="driver-entry-kind"
                      className="input"
                      value={formKind}
                      onChange={(event) => setFormKind(event.target.value as DriverEntryKind)}
                    >
                      {OPENING_KINDS.map((kind) => (
                        <option key={kind} value={kind}>
                          {kindLabel(kind)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="label" htmlFor="driver-entry-amount">
                    {t('driverAccount.amount')}
                  </label>
                  <input
                    id="driver-entry-amount"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    className="input tnum"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                  />
                  <FieldError message={errors.amountLkr} />
                </div>
                <div>
                  <label className="label" htmlFor="driver-entry-date">
                    {t('common.date')}
                  </label>
                  <input
                    id="driver-entry-date"
                    type="date"
                    className="input"
                    value={businessDate}
                    onChange={(event) => setBusinessDate(event.target.value)}
                  />
                </div>
                {(CASH_DRIVER_ENTRY_KINDS as readonly string[]).includes(formKind) && (
                  <div>
                    <label className="label" htmlFor="driver-entry-account">
                      {t('common.account')}
                    </label>
                    <select
                      id="driver-entry-account"
                      className="input"
                      value={accountId}
                      onChange={(event) => setAccountId(event.target.value)}
                    >
                      <option value="">{t('driverAccount.accountRequired')}</option>
                      {pickerAccounts(accounts, accountId || null).map((account) => (
                        <option key={account.id} value={account.id}>
                          {account.name}
                          {accountStatus(account) !== 'active'
                            ? ` (${t(`entity.status.${accountStatus(account)}`)})`
                            : ''}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1 text-xs text-ink-500">
                      {t('driverAccount.accountHelp')}
                    </p>
                    <FieldError message={errors.accountId} />
                  </div>
                )}
                {formKind === 'deposit_applied' && (
                  <>
                    <div>
                      <label className="label" htmlFor="driver-applied-kind">
                        {t('driverAccount.appliedTo')}
                      </label>
                      <select
                        id="driver-applied-kind"
                        className="input"
                        value={appliedKind}
                        onChange={(event) => {
                          setAppliedKind(event.target.value as 'arrears' | 'damage_expense')
                          setAppliedRefId('')
                        }}
                      >
                        <option value="arrears">{t('driverAccount.appliedArrears')}</option>
                        <option value="damage_expense">{t('driverAccount.appliedDamage')}</option>
                      </select>
                    </div>
                    <div>
                      <label className="label" htmlFor="driver-applied-ref">
                        {appliedKind === 'arrears'
                          ? t('driverAccount.chooseArrears')
                          : t('driverAccount.chooseDamage')}
                      </label>
                      <select
                        id="driver-applied-ref"
                        className="input"
                        value={appliedRefId}
                        onChange={(event) => setAppliedRefId(event.target.value)}
                      >
                        <option value="">
                          {appliedKind === 'arrears'
                            ? arrearsLogs.length
                              ? t('driverAccount.chooseArrears')
                              : t('driverAccount.noArrears')
                            : damageExpenses.length
                              ? t('driverAccount.chooseDamage')
                              : t('driverAccount.noDamage')}
                        </option>
                        {appliedKind === 'arrears'
                          ? arrearsLogs.map((log) => (
                              <option key={log.id} value={log.id}>
                                {formatBusinessDate(log.businessDate, locale)} ·{' '}
                                {formatLkr(rentReceivable(log))}
                              </option>
                            ))
                          : damageExpenses.map((txn) => (
                              <option key={txn.id} value={txn.id}>
                                {formatBusinessDate(txn.businessDate, locale)} · {txn.category} ·{' '}
                                {formatLkr(txn.amountLkr)}
                              </option>
                            ))}
                      </select>
                      <FieldError message={errors['appliedTo.refId'] ?? errors.appliedTo} />
                    </div>
                  </>
                )}
                <div className="sm:col-span-2">
                  <label className="label" htmlFor="driver-entry-notes">
                    {t('common.notes')}
                  </label>
                  <input
                    id="driver-entry-notes"
                    type="text"
                    className="input"
                    maxLength={2000}
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="submit" className="btn-primary" disabled={busy}>
                  {busy ? t('common.saving') : t('common.save')}
                </button>
                <button type="button" className="btn-secondary" onClick={closeForm} disabled={busy}>
                  {t('common.cancel')}
                </button>
              </div>
            </form>
          )}

          <section className="card overflow-hidden">
            <div className="border-b border-line px-4 py-4 sm:px-5">
              <h2 className="font-display text-xl font-medium text-ink-900">
                {t('driverAccount.statementTitle')}
              </h2>
            </div>
            {statement.length === 0 ? (
              <div className="p-4 sm:p-5">
                <EmptyState title={t('driverAccount.statementEmpty')} />
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {statement.map((row) => {
                  const entry = row.entryId
                    ? entries.find((item) => item.id === row.entryId)
                    : undefined
                  return (
                    <li key={row.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                      <div className="min-w-0 flex-1 basis-52">
                        <p className="text-sm font-medium text-ink-900">
                          {statementLabel(row.labelKey)}
                        </p>
                        <p className="text-xs text-ink-500">
                          {row.businessDate
                            ? formatBusinessDate(row.businessDate, locale)
                            : '—'}
                          {row.notes ? ` · ${row.notes}` : ''}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="tnum text-sm font-semibold text-ink-900">
                          {formatSignedLkr(row.amountLkr)}
                        </p>
                        <p className="tnum text-xs text-ink-500">
                          {t('driverAccount.balance')}: {formatLkr(row.balanceLkr)}
                        </p>
                      </div>
                      {!entry && row.source && (
                        <Link
                          to={
                            row.source.kind === 'vehicleLog'
                              ? `/daily/${row.source.id}/edit`
                              : `/transactions/${row.source.id}/edit?returnTo=/driver-account`
                          }
                          className="btn-secondary min-h-10 px-3"
                        >
                          {t('driverAccount.editSource')}
                        </Link>
                      )}
                      {entry && (
                        <div className="flex gap-1">
                          <button
                            type="button"
                            className="btn-secondary min-h-10 px-3"
                            onClick={() => openForm(entry.kind, entry)}
                          >
                            {t('common.edit')}
                          </button>
                          <button
                            type="button"
                            className="btn-secondary min-h-10 px-3"
                            onClick={() => setDeleting(entry)}
                          >
                            {t('common.delete')}
                          </button>
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        </>
      )}

      <ConfirmDialog
        open={assignConfirm}
        title={
          vehicle && driver
            ? t('driverAccount.assignLegacyConfirm', {
                count: legacyCount,
                vehicle: vehicle.plateNumber,
                driver: driver.name,
              })
            : ''
        }
        body={t('driverAccount.assignLegacyBody')}
        confirmLabel={t('driverAccount.assignLegacy')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onConfirm={() => void onAssignLegacy()}
        onCancel={() => setAssignConfirm(false)}
      />
      <ConfirmDialog
        open={deleting !== null}
        title={t('driverAccount.deleteConfirm')}
        body={t('driverAccount.deleteBody')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        busy={busy}
        onConfirm={() => void onDelete()}
        onCancel={() => setDeleting(null)}
      />
    </div>
  )
}
