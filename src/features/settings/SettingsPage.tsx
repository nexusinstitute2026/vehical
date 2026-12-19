import { lazy, Suspense, useState, type FormEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useProfile } from '@/app/authContext'
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from '@/components/ui'
import { Notice, type NoticeTone } from '@/components/Notice'
import { errorMessageKey } from '@/components/errorMessage'
import { useAsyncData } from '@/hooks/useAsync'
import { toAppError } from '@/lib/errors'
import { checkUserUpdateGuard, countActiveAdmins, isActiveAdmin } from '@/domain/settingsGuards'
import { fieldErrors, parseNumberInput } from '@/domain/schemas'
import { isValidDriverPhone } from '@/domain/driver'
import { normalizeCategory } from '@/domain/normalize'
import { accountInputSchema, ratesInputSchema, vehicleInputSchema } from '@/domain/schemas'
import { formatBusinessDate, todayBusinessDate } from '@/lib/dates'
import { formatLkr, formatNumber } from '@/lib/format'
import { useI18n, type Lang, type MessageKey } from '@/lib/i18n'
import { listRecentAudit } from '@/services/audit'
import {
  listAccounts,
  createAccount,
  createVehicle,
  listVehicles,
  setAccountActive,
  updateAccount,
  updateAccountOpeningBalance,
  setVehicleActive,
  updateVehicle,
  updateVehicleDepositTarget,
  updateVehicleDriverPhone,
} from '@/services/catalog'
import {
  getPreferences,
  getRates,
  getRepaymentCategories,
  listRateHistory,
  savePreferences,
  saveRates,
  saveRepaymentCategories,
} from '@/services/settings'
import { listReminders } from '@/services/reminders'
import {
  listLedgerTransactions,
  renameOrMergeCategory,
} from '@/services/transactions'
import {
  countLiveBusinessData,
  isResetConfirmation,
  removeOldBusinessData,
  ResetPartialError,
  totalResetCounts,
  type ResetCollection,
} from '@/services/dataReset'
import { listUsers, updateUserFlags } from '@/services/users'
import {
  SEED_CATEGORIES,
  type Account,
  type AccountType,
  type AppUser,
  type AuditLog,
  type FleetRates,
  type RateHistoryEntry,
  type Role,
  type Transaction,
  type TxnType,
  type Vehicle,
} from '@/types/models'
import {
  buildBackup,
  downloadBackup,
  downloadTransactionsCsv,
  downloadVehicleLogsCsv,
} from './backup'

type Banner = { tone: NoticeTone; text: string }

const ROLES: Role[] = ['admin', 'manager', 'driver']
const ACCOUNT_TYPES: AccountType[] = ['vehicle', 'loan', 'investment', 'cash']
const EMPTY_ACCOUNTS: Account[] = []
const EMPTY_VEHICLES: Vehicle[] = []
const EMPTY_USERS: AppUser[] = []
const EMPTY_HISTORY: RateHistoryEntry[] = []
const EMPTY_AUDIT: AuditLog[] = []

function roleLabelKey(role: Role): MessageKey {
  return role === 'admin'
    ? 'settings.role.admin'
    : role === 'manager'
      ? 'settings.role.manager'
      : 'settings.role.driver'
}

function accountTypeLabelKey(type: AccountType): MessageKey {
  return type === 'vehicle'
    ? 'settings.accountType.vehicle'
    : type === 'loan'
      ? 'settings.accountType.loan'
      : type === 'investment'
        ? 'settings.accountType.investment'
        : 'settings.accountType.cash'
}

function errorText(t: (key: MessageKey) => string, reason: unknown, fallback: MessageKey): string {
  return t(errorMessageKey(reason, fallback))
}

function formatTimestamp(
  timestamp: { toDate: () => Date } | null | undefined,
  locale: string,
): string {
  if (!timestamp || typeof timestamp.toDate !== 'function') return '—'
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Colombo',
    }).format(timestamp.toDate())
  } catch {
    return '—'
  }
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p role="alert" className="mt-1 text-xs font-medium text-danger">
      {message}
    </p>
  )
}

function SettingsCard({
  id,
  title,
  description,
  children,
}: {
  id: string
  title: string
  description?: string
  children: ReactNode
}) {
  return (
    <section id={id} className="card animate-fade-up scroll-mt-24 overflow-hidden">
      <div className="border-b border-line px-4 py-3 sm:px-5">
        <h2 className="font-display text-xl font-medium text-ink-900">{title}</h2>
        {description && <p className="mt-0.5 text-xs text-ink-500">{description}</p>}
      </div>
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  )
}

function ActiveToggle({
  active,
  busy,
  onClick,
}: {
  active: boolean
  busy: boolean
  onClick: () => void
}) {
  const { t } = useI18n()
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={busy}
      onClick={onClick}
      className={`pill min-h-9 px-3 transition focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-600/25 disabled:opacity-50 ${
        active
          ? 'bg-success-soft text-success ring-1 ring-success/20 hover:bg-success-soft'
          : 'bg-subtle text-ink-700 hover:bg-page'
      }`}
    >
      <span
        className={`h-2 w-2 rounded-full ${active ? 'bg-success' : 'bg-ink-400'}`}
        aria-hidden
      />
      {active ? t('settings.active') : t('settings.inactive')}
    </button>
  )
}

/* ------------------------------------------------------------------ Rates */

function RatesForm({
  rates,
  onSaved,
  onError,
}: {
  rates: FleetRates
  onSaved: (message: string) => void
  onError: (message: string) => void
}) {
  const { t, locale } = useI18n()
  const profile = useProfile()

  const [efficiency, setEfficiency] = useState(() => String(rates.fuelEfficiencyKmPerLiter))
  const [driverRate, setDriverRate] = useState(() => String(rates.driverRatePerKmLkr))
  const [fuelPrice, setFuelPrice] = useState(() => String(rates.fuelPricePerLiterLkr))
  const [effectiveFrom, setEffectiveFrom] = useState(() => rates.effectiveFrom)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    const candidate = {
      fuelEfficiencyKmPerLiter: parseNumberInput(efficiency) ?? Number.NaN,
      driverRatePerKmLkr: parseNumberInput(driverRate) ?? Number.NaN,
      fuelPricePerLiterLkr: parseNumberInput(fuelPrice) ?? Number.NaN,
      effectiveFrom,
    }
    const parsed = ratesInputSchema.safeParse(candidate)
    if (!parsed.success) {
      const next: Record<string, string> = {}
      for (const key of Object.keys(fieldErrors(parsed.error))) {
        next[key] = key === 'effectiveFrom' ? t('settings.effectiveFromInvalid') : t('settings.rateInvalid')
      }
      setErrors(next)
      return
    }
    if (rates.effectiveFrom && parsed.data.effectiveFrom < rates.effectiveFrom) {
      setErrors({
        effectiveFrom: t('settings.effectiveFromBeforePrevious', {
          date: formatBusinessDate(rates.effectiveFrom, locale),
        }),
      })
      return
    }
    setErrors({})
    setSaving(true)
    try {
      await saveRates(parsed.data, profile.uid)
      onSaved(
        t('settings.ratesSaved', {
          date: formatBusinessDate(parsed.data.effectiveFrom, locale),
        }),
      )
    } catch (reason) {
      onError(errorText(t, reason, 'settings.ratesSaveError'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <div>
        <label className="label" htmlFor="rates-efficiency">
          {t('settings.efficiency')}
        </label>
        <input
          id="rates-efficiency"
          type="text"
          inputMode="decimal"
          className="input tnum"
          value={efficiency}
          onChange={(event) => {
            setEfficiency(event.target.value)
            setErrors((prev) => ({ ...prev, fuelEfficiencyKmPerLiter: '' }))
          }}
        />
        <FieldError message={errors.fuelEfficiencyKmPerLiter} />
      </div>
      <div>
        <label className="label" htmlFor="rates-driver">
          {t('settings.driverRate')}
        </label>
        <input
          id="rates-driver"
          type="text"
          inputMode="decimal"
          className="input tnum"
          value={driverRate}
          onChange={(event) => {
            setDriverRate(event.target.value)
            setErrors((prev) => ({ ...prev, driverRatePerKmLkr: '' }))
          }}
        />
        <FieldError message={errors.driverRatePerKmLkr} />
      </div>
      <div>
        <label className="label" htmlFor="rates-fuel">
          {t('settings.fuelPrice')}
        </label>
        <input
          id="rates-fuel"
          type="text"
          inputMode="decimal"
          className="input tnum"
          value={fuelPrice}
          onChange={(event) => {
            setFuelPrice(event.target.value)
            setErrors((prev) => ({ ...prev, fuelPricePerLiterLkr: '' }))
          }}
        />
        <FieldError message={errors.fuelPricePerLiterLkr} />
      </div>
      <div>
        <label className="label" htmlFor="rates-effective">
          {t('settings.effectiveFrom')}
        </label>
        <input
          id="rates-effective"
          type="date"
          className="input"
          min={rates.effectiveFrom || undefined}
          value={effectiveFrom}
          onChange={(event) => {
            setEffectiveFrom(event.target.value)
            setErrors((prev) => ({ ...prev, effectiveFrom: '' }))
          }}
        />
        <FieldError message={errors.effectiveFrom} />
      </div>
      {effectiveFrom && effectiveFrom < todayBusinessDate() && (
        <div className="sm:col-span-2 xl:col-span-4">
          <Notice tone="warning">{t('settings.effectiveFromPastWarning')}</Notice>
        </div>
      )}
      <div className="sm:col-span-2 xl:col-span-4">
        <button type="submit" className="btn-primary sm:min-w-40" disabled={saving}>
          {saving ? t('common.saving') : t('common.save')}
        </button>
      </div>
    </form>
  )
}

function RatesSection() {
  const { t, locale } = useI18n()
  const query = useAsyncData(async () => {
    const [rates, history] = await Promise.all([getRates(), listRateHistory(20)])
    return { rates, history }
  }, [])

  const [banner, setBanner] = useState<Banner | null>(null)

  const history: RateHistoryEntry[] = query.data?.history ?? EMPTY_HISTORY
  const initialLoading = query.loading && !query.data
  const rates = query.data?.rates
  const ratesKey = rates
    ? `${rates.effectiveFrom}-${rates.fuelEfficiencyKmPerLiter}-${rates.driverRatePerKmLkr}-${rates.fuelPricePerLiterLkr}`
    : 'empty'

  return (
    <SettingsCard id="settings-rates" title={t('settings.rates')} description={t('settings.ratesHelp')}>
      <div className="space-y-5">
        {banner && (
          <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
            {banner.text}
          </Notice>
        )}
        {initialLoading ? (
          <LoadingState />
        ) : query.error && !query.data ? (
          <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
        ) : (
          <>
            {rates && (
              <RatesForm
                key={ratesKey}
                rates={rates}
                onSaved={(text) => {
                  setBanner({ tone: 'success', text })
                  query.reload()
                }}
                onError={(text) => setBanner({ tone: 'error', text })}
              />
            )}

            <div>
              <h3 className="mb-2 text-sm font-semibold text-ink-900">{t('settings.history')}</h3>
              {history.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line p-4 text-sm text-ink-500">
                  {t('settings.noHistory')}
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-line">
                  <table className="w-full min-w-[560px]">
                    <thead>
                      <tr>
                        <th className="th">{t('settings.lastUpdated')}</th>
                        <th className="th text-right">{t('settings.efficiency')}</th>
                        <th className="th text-right">{t('settings.driverRate')}</th>
                        <th className="th text-right">{t('settings.fuelPrice')}</th>
                        <th className="th">{t('settings.effectiveFrom')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {history.map((entry) => (
                        <tr key={entry.id}>
                          <td className="td tnum text-ink-700">
                            {formatTimestamp(entry.changedAt, locale)}
                          </td>
                          <td className="td tnum text-right">
                            {formatNumber(entry.fuelEfficiencyKmPerLiter, 2)}
                          </td>
                          <td className="td tnum text-right">
                            {formatLkr(entry.driverRatePerKmLkr)}
                          </td>
                          <td className="td tnum text-right">
                            {formatLkr(entry.fuelPricePerLiterLkr)}
                          </td>
                          <td className="td tnum">{formatBusinessDate(entry.effectiveFrom, locale)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </SettingsCard>
  )
}

/* --------------------------------------------------------------- Accounts */

function AccountsSection() {
  const { t } = useI18n()
  const profile = useProfile()
  const query = useAsyncData(async () => {
    const [accounts, vehicles, txns] = await Promise.all([
      listAccounts(true),
      listVehicles(true).catch(() => EMPTY_VEHICLES),
      listLedgerTransactions({ from: null, to: null }).catch(() => []),
    ])
    return { accounts, vehicles, txns }
  }, [])
  const accounts = query.data?.accounts ?? EMPTY_ACCOUNTS
  const vehicles = query.data?.vehicles ?? EMPTY_VEHICLES
  const txns = query.data?.txns ?? []

  const [id, setId] = useState('')
  const [name, setName] = useState('')
  const [type, setType] = useState<AccountType>('cash')
  const [openingBalance, setOpeningBalance] = useState('')
  const [openingDate, setOpeningDate] = useState('')
  const [openingEdits, setOpeningEdits] = useState<
    Record<string, { amount: string; date: string }>
  >({})
  const [accountEdits, setAccountEdits] = useState<
    Record<string, { name: string; type: AccountType }>
  >({})
  const [editingId, setEditingId] = useState<string | null>(null)
  const [pendingOpening, setPendingOpening] = useState<{
    account: Account
    amount: number | null
    date: string | null
    entriesBeforeCount: number
  } | null>(null)
  const [pendingDeactivate, setPendingDeactivate] = useState<{
    account: Account
    depVehicles: string[]
  } | null>(null)
  const [pendingTypeChange, setPendingTypeChange] = useState<{
    account: Account
    name: string
    type: AccountType
    txnCount: number
  } | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [banner, setBanner] = useState<Banner | null>(null)
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setBanner(null)
    const parsed = accountInputSchema.safeParse({
      id: id.trim(),
      name: name.trim(),
      type,
      openingBalanceLkr:
        openingBalance.trim() === '' ? null : parseNumberInput(openingBalance),
      openingBalanceDate: openingDate.trim() === '' ? null : openingDate.trim(),
    })
    if (!parsed.success) {
      const raw = fieldErrors(parsed.error)
      const next: Record<string, string> = {}
      for (const key of Object.keys(raw)) {
        next[key] =
          key === 'id'
            ? t('settings.accountIdInvalid')
            : key === 'name'
              ? t('settings.accountNameRequired')
              : key.startsWith('openingBalance')
                ? t('settings.openingBalanceInvalid')
                : t('error.invalid')
      }
      setErrors(next)
      return
    }
    setErrors({})
    setSaving(true)
    try {
      await createAccount({ ...parsed.data, actorUid: profile.uid })
      setId('')
      setName('')
      setType('cash')
      setOpeningBalance('')
      setOpeningDate('')
      setBanner({ tone: 'success', text: t('settings.accountAdded') })
      query.reload()
    } catch (reason) {
      const code = toAppError(reason).code
      setBanner({
        tone: 'error',
        text:
          code === 'already_exists'
            ? t('settings.accountExists')
            : errorText(t, reason, 'settings.accountError'),
      })
    } finally {
      setSaving(false)
    }
  }

  async function performToggle(account: Account) {
    setBanner(null)
    setBusyId(account.id)
    try {
      await setAccountActive(account.id, account.isActive === false, profile.uid)
      setPendingDeactivate(null)
      query.reload()
    } catch (reason) {
      setBanner({ tone: 'error', text: errorText(t, reason, 'settings.accountError') })
    } finally {
      setBusyId(null)
    }
  }

  function requestToggle(account: Account) {
    if (account.isActive !== false) {
      const depVehicles = vehicles
        .filter((v) => v.isActive !== false && v.accountId === account.id)
        .map((v) => v.plateNumber)
      if (depVehicles.length > 0) {
        setPendingDeactivate({ account, depVehicles })
        return
      }
    }
    void performToggle(account)
  }

  function requestSaveOpening(account: Account) {
    const edit = openingEdits[account.id] ?? {
      amount:
        account.openingBalanceLkr == null ? '' : String(account.openingBalanceLkr),
      date: account.openingBalanceDate ?? '',
    }
    const amount = edit.amount.trim() === '' ? null : parseNumberInput(edit.amount)
    const date = edit.date.trim() === '' ? null : edit.date.trim()
    if ((amount === null) !== (date === null) || (edit.amount.trim() !== '' && amount === null)) {
      setBanner({ tone: 'error', text: t('settings.openingBalanceInvalid') })
      return
    }
    const checkDate = date ?? account.openingBalanceDate
    const entriesBeforeCount = checkDate
      ? txns.filter((tx) => tx.accountId === account.id && tx.businessDate <= checkDate).length
      : 0
    setPendingOpening({ account, amount, date, entriesBeforeCount })
  }

  async function confirmSaveOpening() {
    if (!pendingOpening) return
    const { account, amount, date } = pendingOpening
    setBanner(null)
    setBusyId(account.id)
    try {
      await updateAccountOpeningBalance(account.id, amount, date, profile.uid)
      setPendingOpening(null)
      setBanner({ tone: 'success', text: t('settings.openingBalanceSaved') })
      query.reload()
    } catch (reason) {
      setBanner({ tone: 'error', text: errorText(t, reason, 'settings.accountError') })
    } finally {
      setBusyId(null)
    }
  }

  async function performSaveEdit(account: Account, nextName: string, nextType: AccountType) {
    setBanner(null)
    setBusyId(account.id)
    try {
      await updateAccount(account.id, { name: nextName, type: nextType }, profile.uid)
      setEditingId(null)
      setPendingTypeChange(null)
      setBanner({ tone: 'success', text: t('settings.accountUpdated') })
      query.reload()
    } catch (reason) {
      setBanner({ tone: 'error', text: errorText(t, reason, 'settings.accountError') })
    } finally {
      setBusyId(null)
    }
  }

  function requestSaveEdit(account: Account) {
    const edit = accountEdits[account.id] ?? { name: account.name, type: account.type }
    const trimmedName = edit.name.trim()
    if (!trimmedName) {
      setBanner({ tone: 'error', text: t('settings.accountNameRequired') })
      return
    }
    if (edit.type !== account.type) {
      const txnCount = txns.filter((tx) => tx.accountId === account.id).length
      setPendingTypeChange({ account, name: trimmedName, type: edit.type, txnCount })
      return
    }
    void performSaveEdit(account, trimmedName, edit.type)
  }

  const initialLoading = query.loading && !query.data

  return (
    <SettingsCard id="settings-accounts" title={t('settings.accounts')}>
      <div className="space-y-4">
        {banner && (
          <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
            {banner.text}
          </Notice>
        )}
        {initialLoading ? (
          <LoadingState />
        ) : query.error && !query.data ? (
          <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
        ) : accounts.length === 0 ? (
          <EmptyState title={t('settings.noAccounts')} />
        ) : (
          <ul className="divide-y divide-line rounded-xl border border-line">
            {accounts.map((account) => {
              const edit = openingEdits[account.id] ?? {
                amount:
                  account.openingBalanceLkr == null
                    ? ''
                    : String(account.openingBalanceLkr),
                date: account.openingBalanceDate ?? '',
              }
              const metaEdit = accountEdits[account.id] ?? {
                name: account.name,
                type: account.type,
              }
              const isEditing = editingId === account.id
              return (
                <li key={account.id} className="space-y-3 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink-900">{account.name}</p>
                      <p className="text-xs text-ink-500">
                        <span className="font-mono">{account.id}</span> ·{' '}
                        {t(accountTypeLabelKey(account.type))}
                        {account.openingBalanceLkr != null &&
                          account.openingBalanceDate && (
                            <>
                              {' · '}
                              {t('settings.openingBalance')}:{' '}
                              <span className="tnum">
                                {formatLkr(account.openingBalanceLkr)}
                              </span>{' '}
                              ({account.openingBalanceDate})
                            </>
                          )}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        className="btn-secondary min-h-9 px-3 text-xs"
                        disabled={busyId === account.id}
                        onClick={() => {
                          if (isEditing) {
                            setEditingId(null)
                          } else {
                            setAccountEdits((prev) => ({
                              ...prev,
                              [account.id]: { name: account.name, type: account.type },
                            }))
                            setEditingId(account.id)
                          }
                        }}
                      >
                        {isEditing ? t('common.cancel') : t('settings.accountEdit')}
                      </button>
                      <ActiveToggle
                        active={account.isActive !== false}
                        busy={busyId === account.id}
                        onClick={() => requestToggle(account)}
                      />
                    </div>
                  </div>
                  {isEditing && (
                    <div className="grid gap-2 rounded-xl bg-page p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                      <div>
                        <label className="label text-xs" htmlFor={`edit-acc-name-${account.id}`}>
                          {t('settings.accountName')}
                        </label>
                        <input
                          id={`edit-acc-name-${account.id}`}
                          type="text"
                          className="input"
                          value={metaEdit.name}
                          onChange={(event) =>
                            setAccountEdits((prev) => ({
                              ...prev,
                              [account.id]: { ...metaEdit, name: event.target.value },
                            }))
                          }
                        />
                      </div>
                      <div>
                        <label className="label text-xs" htmlFor={`edit-acc-type-${account.id}`}>
                          {t('settings.accountType')}
                        </label>
                        <select
                          id={`edit-acc-type-${account.id}`}
                          className="input"
                          value={metaEdit.type}
                          onChange={(event) =>
                            setAccountEdits((prev) => ({
                              ...prev,
                              [account.id]: {
                                ...metaEdit,
                                type: event.target.value as AccountType,
                              },
                            }))
                          }
                        >
                          {ACCOUNT_TYPES.map((value) => (
                            <option key={value} value={value}>
                              {t(accountTypeLabelKey(value))}
                            </option>
                          ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        className="btn-primary min-h-11"
                        disabled={busyId === account.id}
                        onClick={() => requestSaveEdit(account)}
                      >
                        {t('settings.accountEditSave')}
                      </button>
                    </div>
                  )}
                  <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                    <div>
                      <label
                        className="label text-xs"
                        htmlFor={`opening-amount-${account.id}`}
                      >
                        {t('settings.openingBalance')}
                      </label>
                      <input
                        id={`opening-amount-${account.id}`}
                        type="text"
                        inputMode="decimal"
                        className="input tnum"
                        value={edit.amount}
                        onChange={(event) =>
                          setOpeningEdits((prev) => ({
                            ...prev,
                            [account.id]: { ...edit, amount: event.target.value },
                          }))
                        }
                      />
                    </div>
                    <div>
                      <label
                        className="label text-xs"
                        htmlFor={`opening-date-${account.id}`}
                      >
                        {t('settings.openingBalanceDate')}
                      </label>
                      <input
                        id={`opening-date-${account.id}`}
                        type="date"
                        className="input"
                        value={edit.date}
                        onChange={(event) =>
                          setOpeningEdits((prev) => ({
                            ...prev,
                            [account.id]: { ...edit, date: event.target.value },
                          }))
                        }
                      />
                    </div>
                    <button
                      type="button"
                      className="btn-secondary min-h-11"
                      disabled={busyId === account.id}
                      onClick={() => requestSaveOpening(account)}
                    >
                      {t('settings.saveOpeningBalance')}
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}

        <p className="text-xs text-ink-500">{t('settings.openingBalanceHelp')}</p>

        <form onSubmit={onSubmit} noValidate className="rounded-xl bg-brand-50 p-3 sm:p-4">
          <h3 className="mb-3 text-sm font-semibold text-ink-900">{t('settings.addAccount')}</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label text-xs" htmlFor="account-id">
                {t('settings.accountId')}
              </label>
              <input
                id="account-id"
                type="text"
                className="input font-mono"
                placeholder={t('settings.accountIdPlaceholder')}
                value={id}
                onChange={(event) => {
                  setId(event.target.value)
                  setErrors((prev) => ({ ...prev, id: '' }))
                }}
              />
              <FieldError message={errors.id} />
            </div>
            <div>
              <label className="label text-xs" htmlFor="account-name">
                {t('settings.accountName')}
              </label>
              <input
                id="account-name"
                type="text"
                className="input"
                value={name}
                onChange={(event) => {
                  setName(event.target.value)
                  setErrors((prev) => ({ ...prev, name: '' }))
                }}
              />
              <FieldError message={errors.name} />
            </div>
            <div>
              <label className="label text-xs" htmlFor="account-type">
                {t('settings.accountType')}
              </label>
              <select
                id="account-type"
                className="input"
                value={type}
                onChange={(event) => setType(event.target.value as AccountType)}
              >
                {ACCOUNT_TYPES.map((value) => (
                  <option key={value} value={value}>
                    {t(accountTypeLabelKey(value))}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label text-xs" htmlFor="account-opening-balance">
                {t('settings.openingBalance')}
              </label>
              <input
                id="account-opening-balance"
                type="text"
                inputMode="decimal"
                className="input tnum"
                value={openingBalance}
                onChange={(event) => setOpeningBalance(event.target.value)}
              />
              <FieldError message={errors.openingBalanceLkr} />
            </div>
            <div>
              <label className="label text-xs" htmlFor="account-opening-date">
                {t('settings.openingBalanceDate')}
              </label>
              <input
                id="account-opening-date"
                type="date"
                className="input"
                value={openingDate}
                onChange={(event) => setOpeningDate(event.target.value)}
              />
              <FieldError message={errors.openingBalanceDate} />
            </div>
          </div>
          <button type="submit" className="btn-primary mt-3 w-full sm:w-auto" disabled={saving}>
            {saving ? t('common.saving') : t('settings.addAccount')}
          </button>
        </form>
      </div>

      <ConfirmDialog
        open={pendingOpening !== null}
        title={t('settings.openingConfirmTitle', { name: pendingOpening?.account.name ?? '' })}
        body={
          pendingOpening
            ? t('settings.openingConfirmBody', {
                oldVal:
                  pendingOpening.account.openingBalanceLkr == null
                    ? '—'
                    : formatLkr(pendingOpening.account.openingBalanceLkr),
                oldDate: pendingOpening.account.openingBalanceDate ?? '—',
                newVal: pendingOpening.amount == null ? '—' : formatLkr(pendingOpening.amount),
                newDate: pendingOpening.date ?? '—',
                diff: formatLkr(
                  (pendingOpening.amount ?? 0) -
                    (pendingOpening.account.openingBalanceLkr ?? 0),
                ),
              })
            : ''
        }
        confirmLabel={t('settings.saveOpeningBalance')}
        cancelLabel={t('common.cancel')}
        busy={pendingOpening !== null && busyId === pendingOpening.account.id}
        onConfirm={() => void confirmSaveOpening()}
        onCancel={() => setPendingOpening(null)}
      >
        {pendingOpening && pendingOpening.entriesBeforeCount > 0 && (
          <div className="mt-3">
            <Notice tone="warning">
              {t('settings.openingClearBeforeEntries', {
                count: pendingOpening.entriesBeforeCount,
              })}
            </Notice>
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={pendingDeactivate !== null}
        title={t('settings.accountDeactivateTitle', {
          name: pendingDeactivate?.account.name ?? '',
        })}
        body={
          pendingDeactivate
            ? t('settings.accountDeactivateDeps', {
                vehicles: pendingDeactivate.depVehicles.join(', '),
              })
            : ''
        }
        confirmLabel={t('settings.inactive')}
        cancelLabel={t('common.cancel')}
        destructive
        busy={pendingDeactivate !== null && busyId === pendingDeactivate.account.id}
        onConfirm={() => {
          if (pendingDeactivate) void performToggle(pendingDeactivate.account)
        }}
        onCancel={() => setPendingDeactivate(null)}
      />

      <ConfirmDialog
        open={pendingTypeChange !== null}
        title={t('settings.accountTypeChangeTitle', {
          name: pendingTypeChange?.account.name ?? '',
        })}
        body={
          pendingTypeChange
            ? t('settings.accountTypeChangeBody', {
                oldType: t(accountTypeLabelKey(pendingTypeChange.account.type)),
                newType: t(accountTypeLabelKey(pendingTypeChange.type)),
                count: pendingTypeChange.txnCount,
              })
            : ''
        }
        confirmLabel={t('settings.accountEditSave')}
        cancelLabel={t('common.cancel')}
        destructive
        busy={pendingTypeChange !== null && busyId === pendingTypeChange.account.id}
        onConfirm={() => {
          if (pendingTypeChange) {
            void performSaveEdit(
              pendingTypeChange.account,
              pendingTypeChange.name,
              pendingTypeChange.type,
            )
          }
        }}
        onCancel={() => setPendingTypeChange(null)}
      />
    </SettingsCard>
  )
}

/* --------------------------------------------------------------- Vehicles */

function VehiclesSection() {
  const { t } = useI18n()
  const profile = useProfile()
  const query = useAsyncData(async () => {
    const [vehicles, accounts, users, reminders] = await Promise.all([
      listVehicles(true),
      listAccounts(true),
      listUsers().catch(() => EMPTY_USERS),
      listReminders().catch(() => []),
    ])
    return { vehicles, accounts, users, reminders }
  }, [])
  const vehicles: Vehicle[] = query.data?.vehicles ?? EMPTY_VEHICLES
  const accounts: Account[] = query.data?.accounts ?? EMPTY_ACCOUNTS
  const users: AppUser[] = query.data?.users ?? EMPTY_USERS
  const reminders = query.data?.reminders ?? []

  const [plateNumber, setPlateNumber] = useState('')
  const [accountId, setAccountId] = useState('')
  const [driverName, setDriverName] = useState('')
  const [driverPhone, setDriverPhone] = useState('')
  const [depositTarget, setDepositTarget] = useState('')
  // Per-vehicle phone edits (Phase 11); unset means "show the saved value".
  const [phoneEdits, setPhoneEdits] = useState<Record<string, string>>({})
  const [phoneErrorId, setPhoneErrorId] = useState<string | null>(null)
  const [targetEdits, setTargetEdits] = useState<Record<string, string>>({})
  const [targetErrorId, setTargetErrorId] = useState<string | null>(null)
  const [metaEdits, setMetaEdits] = useState<
    Record<string, { accountId: string; driverName: string }>
  >({})
  const [editingId, setEditingId] = useState<string | null>(null)
  const [pendingDeactivate, setPendingDeactivate] = useState<{
    vehicle: Vehicle
    deps: string[]
  } | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [banner, setBanner] = useState<Banner | null>(null)
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  const selectedAccountId = accountId || accounts[0]?.id || ''

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setBanner(null)
    const parsed = vehicleInputSchema.safeParse({
      plateNumber: plateNumber.trim(),
      accountId: selectedAccountId,
      driverName: driverName.trim(),
      driverPhone: driverPhone.trim(),
      securityDepositTargetLkr:
        depositTarget.trim() === '' ? null : parseNumberInput(depositTarget),
    })
    if (!parsed.success) {
      const raw = fieldErrors(parsed.error)
      const next: Record<string, string> = {}
      for (const key of Object.keys(raw)) {
        next[key] =
          key === 'plateNumber'
            ? t('settings.plateRequired')
            : key === 'driverPhone'
              ? t('settings.driverPhoneInvalid')
              : key === 'securityDepositTargetLkr'
                ? t('settings.depositTargetInvalid')
                : t('common.required')
      }
      setErrors(next)
      return
    }
    if (!isValidDriverPhone(driverPhone)) {
      setErrors({ driverPhone: t('settings.driverPhoneInvalid') })
      return
    }
    setErrors({})
    setSaving(true)
    try {
      await createVehicle({ ...parsed.data, actorUid: profile.uid })
      setPlateNumber('')
      setDriverName('')
      setDriverPhone('')
      setDepositTarget('')
      setBanner({ tone: 'success', text: t('settings.vehicleAdded') })
      query.reload()
    } catch (reason) {
      const code = toAppError(reason).code
      setBanner({
        tone: 'error',
        text:
          code === 'already_exists'
            ? t('settings.vehicleExists')
            : errorText(t, reason, 'settings.vehicleError'),
      })
    } finally {
      setSaving(false)
    }
  }

  async function performToggle(vehicle: Vehicle) {
    setBanner(null)
    setBusyId(vehicle.id)
    try {
      await setVehicleActive(vehicle.id, vehicle.isActive === false, profile.uid)
      setPendingDeactivate(null)
      query.reload()
    } catch (reason) {
      setBanner({ tone: 'error', text: errorText(t, reason, 'settings.vehicleError') })
    } finally {
      setBusyId(null)
    }
  }

  function requestToggle(vehicle: Vehicle) {
    if (vehicle.isActive !== false) {
      const deps: string[] = []
      const linkedUsers = users
        .filter((u) => u.isActive !== false && u.vehicleId === vehicle.id)
        .map((u) => u.displayName || u.email)
      if (linkedUsers.length > 0) deps.push(`Users: ${linkedUsers.join(', ')}`)
      const linkedReminders = reminders.filter(
        (r) => !r.deletedAt && r.vehicleId === vehicle.id,
      )
      if (linkedReminders.length > 0) deps.push(`${linkedReminders.length} reminder(s)`)
      if (deps.length > 0) {
        setPendingDeactivate({ vehicle, deps })
        return
      }
    }
    void performToggle(vehicle)
  }

  async function saveMeta(vehicle: Vehicle) {
    const edit = metaEdits[vehicle.id] ?? {
      accountId: vehicle.accountId,
      driverName: vehicle.driverName,
    }
    if (!edit.accountId) {
      setBanner({ tone: 'error', text: t('common.required') })
      return
    }
    setBanner(null)
    setBusyId(vehicle.id)
    try {
      await updateVehicle(
        vehicle.id,
        { accountId: edit.accountId, driverName: edit.driverName },
        profile.uid,
      )
      setEditingId(null)
      setBanner({ tone: 'success', text: t('settings.vehicleUpdated') })
      query.reload()
    } catch (reason) {
      setBanner({ tone: 'error', text: errorText(t, reason, 'settings.vehicleError') })
    } finally {
      setBusyId(null)
    }
  }

  async function savePhone(vehicle: Vehicle) {
    const value = phoneEdits[vehicle.id] ?? vehicle.driverPhone ?? ''
    setBanner(null)
    if (!isValidDriverPhone(value)) {
      setPhoneErrorId(vehicle.id)
      return
    }
    setPhoneErrorId(null)
    setBusyId(vehicle.id)
    try {
      await updateVehicleDriverPhone(vehicle.id, value, profile.uid)
      setPhoneEdits((prev) => {
        const next = { ...prev }
        delete next[vehicle.id]
        return next
      })
      setBanner({ tone: 'success', text: t('settings.driverPhoneSaved') })
      query.reload()
    } catch (reason) {
      setBanner({ tone: 'error', text: errorText(t, reason, 'settings.vehicleError') })
    } finally {
      setBusyId(null)
    }
  }

  async function saveTarget(vehicle: Vehicle) {
    const raw =
      targetEdits[vehicle.id] ??
      (vehicle.securityDepositTargetLkr == null
        ? ''
        : String(vehicle.securityDepositTargetLkr))
    const value = raw.trim() === '' ? null : parseNumberInput(raw)
    setBanner(null)
    if (raw.trim() !== '' && (value === null || value < 0 || value > 100_000_000)) {
      setTargetErrorId(vehicle.id)
      return
    }
    setTargetErrorId(null)
    setBusyId(vehicle.id)
    try {
      await updateVehicleDepositTarget(vehicle.id, value, profile.uid)
      setTargetEdits((prev) => {
        const next = { ...prev }
        delete next[vehicle.id]
        return next
      })
      setBanner({ tone: 'success', text: t('settings.depositTargetSaved') })
      query.reload()
    } catch (reason) {
      setBanner({ tone: 'error', text: errorText(t, reason, 'settings.vehicleError') })
    } finally {
      setBusyId(null)
    }
  }

  const accountNames = new Map(accounts.map((account) => [account.id, account.name]))
  const initialLoading = query.loading && !query.data

  return (
    <SettingsCard id="settings-vehicles" title={t('settings.vehicles')}>
      <div className="space-y-4">
        {banner && (
          <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
            {banner.text}
          </Notice>
        )}
        {initialLoading ? (
          <LoadingState />
        ) : query.error && !query.data ? (
          <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
        ) : vehicles.length === 0 ? (
          <EmptyState title={t('settings.noVehicles')} />
        ) : (
          <ul className="divide-y divide-line rounded-xl border border-line">
            {vehicles.map((vehicle) => {
              const isEditing = editingId === vehicle.id
              const edit = metaEdits[vehicle.id] ?? {
                accountId: vehicle.accountId,
                driverName: vehicle.driverName,
              }
              return (
              <li key={vehicle.id} className="p-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink-900">{vehicle.plateNumber}</p>
                    <p className="text-xs text-ink-500">
                      {vehicle.driverName || '—'} · {t('settings.vehicleAccount')}:{' '}
                      {accountNames.get(vehicle.accountId) ?? vehicle.accountId}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="btn-secondary min-h-9 px-3 text-xs"
                      disabled={busyId === vehicle.id}
                      onClick={() => {
                        if (isEditing) {
                          setEditingId(null)
                        } else {
                          setMetaEdits((prev) => ({
                            ...prev,
                            [vehicle.id]: {
                              accountId: vehicle.accountId,
                              driverName: vehicle.driverName,
                            },
                          }))
                          setEditingId(vehicle.id)
                        }
                      }}
                    >
                      {isEditing ? t('common.cancel') : t('settings.vehicleEdit')}
                    </button>
                    <ActiveToggle
                      active={vehicle.isActive !== false}
                      busy={busyId === vehicle.id}
                      onClick={() => requestToggle(vehicle)}
                    />
                  </div>
                </div>
                {isEditing && (
                  <div className="mt-3 space-y-2 rounded-xl bg-page p-3">
                    <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                      <div>
                        <label className="label text-xs" htmlFor={`edit-veh-acc-${vehicle.id}`}>
                          {t('settings.vehicleAccount')}
                        </label>
                        <select
                          id={`edit-veh-acc-${vehicle.id}`}
                          className="input"
                          value={edit.accountId}
                          onChange={(event) =>
                            setMetaEdits((prev) => ({
                              ...prev,
                              [vehicle.id]: { ...edit, accountId: event.target.value },
                            }))
                          }
                        >
                          {accounts.map((account) => (
                            <option key={account.id} value={account.id}>
                              {account.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="label text-xs" htmlFor={`edit-veh-drv-${vehicle.id}`}>
                          {t('settings.driverName')}
                        </label>
                        <input
                          id={`edit-veh-drv-${vehicle.id}`}
                          type="text"
                          className="input"
                          value={edit.driverName}
                          onChange={(event) =>
                            setMetaEdits((prev) => ({
                              ...prev,
                              [vehicle.id]: { ...edit, driverName: event.target.value },
                            }))
                          }
                        />
                      </div>
                      <button
                        type="button"
                        className="btn-primary min-h-11"
                        disabled={busyId === vehicle.id}
                        onClick={() => void saveMeta(vehicle)}
                      >
                        {t('settings.vehicleEditSave')}
                      </button>
                    </div>
                    <p className="text-xs text-ink-500">{t('settings.vehicleAccountChangeHelp')}</p>
                  </div>
                )}
                <div className="mt-3 flex flex-wrap items-end gap-2">
                  <div className="min-w-0 flex-1 basis-52">
                    <label className="label text-xs" htmlFor={`vehicle-phone-${vehicle.id}`}>
                      {t('settings.driverPhone')}
                    </label>
                    <input
                      id={`vehicle-phone-${vehicle.id}`}
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      className="input tnum"
                      placeholder="077 123 4567"
                      value={phoneEdits[vehicle.id] ?? vehicle.driverPhone ?? ''}
                      onChange={(event) => {
                        setPhoneEdits((prev) => ({ ...prev, [vehicle.id]: event.target.value }))
                        if (phoneErrorId === vehicle.id) setPhoneErrorId(null)
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn-secondary min-h-11"
                    disabled={busyId === vehicle.id}
                    onClick={() => void savePhone(vehicle)}
                  >
                    {t('settings.savePhone')}
                  </button>
                </div>
                {phoneErrorId === vehicle.id && (
                  <FieldError message={t('settings.driverPhoneInvalid')} />
                )}
                <p className="mt-1 text-xs text-ink-500">{t('settings.driverPhoneHelp')}</p>
                <div className="mt-3 flex flex-wrap items-end gap-2">
                  <div className="min-w-0 flex-1 basis-52">
                    <label className="label text-xs" htmlFor={`vehicle-target-${vehicle.id}`}>
                      {t('settings.depositTarget')}
                    </label>
                    <input
                      id={`vehicle-target-${vehicle.id}`}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      className="input tnum"
                      placeholder="40000"
                      value={
                        targetEdits[vehicle.id] ??
                        (vehicle.securityDepositTargetLkr == null
                          ? ''
                          : String(vehicle.securityDepositTargetLkr))
                      }
                      onChange={(event) => {
                        setTargetEdits((prev) => ({
                          ...prev,
                          [vehicle.id]: event.target.value,
                        }))
                        if (targetErrorId === vehicle.id) setTargetErrorId(null)
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn-secondary min-h-11"
                    disabled={busyId === vehicle.id}
                    onClick={() => void saveTarget(vehicle)}
                  >
                    {t('settings.saveDepositTarget')}
                  </button>
                </div>
                {targetErrorId === vehicle.id && (
                  <FieldError message={t('settings.depositTargetInvalid')} />
                )}
                <p className="mt-1 text-xs text-ink-500">{t('settings.depositTargetHelp')}</p>
              </li>
              )
            })}
          </ul>
        )}

        <p className="text-xs text-ink-500">{t('settings.vehiclesHelp')}</p>

        <form onSubmit={onSubmit} noValidate className="rounded-xl bg-brand-50 p-3 sm:p-4">
          <h3 className="mb-3 text-sm font-semibold text-ink-900">{t('settings.addVehicle')}</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label text-xs" htmlFor="vehicle-plate">
                {t('settings.plate')}
              </label>
              <input
                id="vehicle-plate"
                type="text"
                className="input uppercase"
                placeholder={t('settings.platePlaceholder')}
                value={plateNumber}
                onChange={(event) => {
                  setPlateNumber(event.target.value)
                  setErrors((prev) => ({ ...prev, plateNumber: '' }))
                }}
              />
              <FieldError message={errors.plateNumber} />
            </div>
            <div>
              <label className="label text-xs" htmlFor="vehicle-account">
                {t('settings.vehicleAccount')}
              </label>
              <select
                id="vehicle-account"
                className="input"
                value={selectedAccountId}
                onChange={(event) => setAccountId(event.target.value)}
              >
                <option value="">{t('common.account')}…</option>
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name}
                  </option>
                ))}
              </select>
              <FieldError message={errors.accountId} />
            </div>
            <div>
              <label className="label text-xs" htmlFor="vehicle-driver">
                {t('settings.driverName')}
              </label>
              <input
                id="vehicle-driver"
                type="text"
                className="input"
                value={driverName}
                onChange={(event) => setDriverName(event.target.value)}
              />
              <FieldError message={errors.driverName} />
            </div>
            <div>
              <label className="label text-xs" htmlFor="vehicle-driver-phone">
                {t('settings.driverPhone')}
              </label>
              <input
                id="vehicle-driver-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                className="input tnum"
                placeholder="077 123 4567"
                value={driverPhone}
                onChange={(event) => {
                  setDriverPhone(event.target.value)
                  setErrors((prev) => ({ ...prev, driverPhone: '' }))
                }}
              />
              <FieldError message={errors.driverPhone} />
            </div>
            <div>
              <label className="label text-xs" htmlFor="vehicle-deposit-target">
                {t('settings.depositTarget')}
              </label>
              <input
                id="vehicle-deposit-target"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                className="input tnum"
                placeholder="40000"
                value={depositTarget}
                onChange={(event) => {
                  setDepositTarget(event.target.value)
                  setErrors((prev) => ({ ...prev, securityDepositTargetLkr: '' }))
                }}
              />
              <FieldError message={errors.securityDepositTargetLkr} />
            </div>
          </div>
          <button type="submit" className="btn-primary mt-3 w-full sm:w-auto" disabled={saving}>
            {saving ? t('common.saving') : t('settings.addVehicle')}
          </button>
        </form>
      </div>

      <ConfirmDialog
        open={pendingDeactivate !== null}
        title={t('settings.vehicleDeactivateTitle', {
          plate: pendingDeactivate?.vehicle.plateNumber ?? '',
        })}
        body={
          pendingDeactivate
            ? t('settings.vehicleDeactivateDeps', {
                deps: pendingDeactivate.deps.join(' · '),
              })
            : ''
        }
        confirmLabel={t('settings.inactive')}
        cancelLabel={t('common.cancel')}
        destructive
        busy={pendingDeactivate !== null && busyId === pendingDeactivate.vehicle.id}
        onConfirm={() => {
          if (pendingDeactivate) void performToggle(pendingDeactivate.vehicle)
        }}
        onCancel={() => setPendingDeactivate(null)}
      />
    </SettingsCard>
  )
}

/* ------------------------------------------------------------- Categories */

function RepaymentCategoriesForm({
  expenseCategories,
  savedCategories,
  txns,
  onSaved,
  onError,
}: {
  expenseCategories: string[]
  savedCategories: string[]
  txns: Transaction[]
  onSaved: (message: string) => void
  onError: (message: string) => void
}) {
  const { t } = useI18n()
  const profile = useProfile()
  const [selected, setSelected] = useState<string[]>(() => [...savedCategories])
  const [saving, setSaving] = useState(false)
  const [pendingSave, setPendingSave] = useState<{
    removed: string[]
    affectedCount: number
  } | null>(null)

  function toggle(category: string, checked: boolean) {
    setSelected((prev) =>
      checked ? [...prev, category] : prev.filter((item) => item !== category),
    )
  }

  async function commitSave() {
    setSaving(true)
    try {
      await saveRepaymentCategories(selected, profile.uid)
      setPendingSave(null)
      onSaved(t('settings.repaymentSaved'))
    } catch (reason) {
      onError(errorText(t, reason, 'settings.repaymentSaveError'))
    } finally {
      setSaving(false)
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    const removed = savedCategories.filter((cat) => !selected.includes(cat))
    if (removed.length > 0) {
      const removedSet = new Set(removed.map((c) => normalizeCategory(c)))
      const affectedCount = txns.filter(
        (tx) =>
          tx.type === 'expense' &&
          removedSet.has(normalizeCategory(tx.category)),
      ).length
      if (affectedCount > 0) {
        setPendingSave({ removed, affectedCount })
        return
      }
    }
    void commitSave()
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <div>
        <h3 className="font-display text-lg font-medium text-ink-900">
          {t('settings.repaymentCategories')}
        </h3>
        <p className="mt-0.5 text-sm text-ink-500">{t('settings.repaymentCategoriesHelp')}</p>
      </div>
      <ul className="divide-y divide-line rounded-xl border border-line">
        {expenseCategories.map((category) => {
          const checked = selected.includes(category)
          return (
            <li key={category}>
              <label className="flex min-h-12 cursor-pointer items-center gap-3 px-4 py-2 text-sm font-medium text-ink-900">
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0 rounded border-line accent-primary-container"
                  checked={checked}
                  aria-label={t('settings.repaymentFor', { category })}
                  onChange={(event) => toggle(category, event.target.checked)}
                />
                <span className="min-w-0 flex-1">{category}</span>
                {checked && (
                  <span className="pill bg-brand-50 text-brand-700">
                    {t('txn.repaymentBadge')}
                  </span>
                )}
              </label>
            </li>
          )
        })}
      </ul>
      <button type="submit" className="btn-primary w-full sm:w-auto" disabled={saving}>
        {saving ? t('common.saving') : t('common.save')}
      </button>

      <ConfirmDialog
        open={pendingSave !== null}
        title={t('settings.repaymentImpactTitle')}
        body={
          pendingSave
            ? t('settings.repaymentImpactBody', {
                count: pendingSave.affectedCount,
                categories: pendingSave.removed.join(', '),
              })
            : ''
        }
        confirmLabel={t('common.save')}
        cancelLabel={t('common.cancel')}
        destructive
        busy={saving}
        onConfirm={() => void commitSave()}
        onCancel={() => setPendingSave(null)}
      />
    </form>
  )
}

function CategoriesSection() {
  const { t } = useI18n()
  const profile = useProfile()
  const query = useAsyncData(async () => {
    const [txns, repaymentCategories] = await Promise.all([
      listLedgerTransactions({ from: null, to: null }).catch(() => [] as Transaction[]),
      getRepaymentCategories(),
    ])
    return { txns, repaymentCategories }
  }, [])
  const [banner, setBanner] = useState<Banner | null>(null)
  const [renameType, setRenameType] = useState<TxnType>('expense')
  const [fromCategory, setFromCategory] = useState('')
  const [toCategory, setToCategory] = useState('')
  const [renaming, setRenaming] = useState(false)
  const [pendingRename, setPendingRename] = useState<{
    from: string
    to: string
    type: TxnType
    count: number
  } | null>(null)

  const txns = query.data?.txns ?? []
  const repaymentCategories = query.data?.repaymentCategories ?? []
  const usedIncome = new Set<string>()
  const usedExpense = new Set<string>()
  for (const tx of txns) {
    const cat = normalizeCategory(tx.category)
    if (!cat) continue
    if (tx.type === 'income') usedIncome.add(cat)
    else usedExpense.add(cat)
  }
  const incomeCategories = [...new Set([...SEED_CATEGORIES.income, ...usedIncome])].sort((a, b) =>
    a.localeCompare(b),
  )
  const expenseCategories = [
    ...new Set([...SEED_CATEGORIES.expense, ...usedExpense, ...repaymentCategories]),
  ].sort((a, b) => a.localeCompare(b))
  const sourceOptions = renameType === 'income' ? incomeCategories : expenseCategories

  function requestRename(event: FormEvent) {
    event.preventDefault()
    setBanner(null)
    const fromNorm = normalizeCategory(fromCategory)
    const toNorm = normalizeCategory(toCategory)
    if (!fromNorm || !toNorm) {
      setBanner({ tone: 'error', text: t('settings.categoryRenameInvalid') })
      return
    }
    const count = txns.filter(
      (tx) => tx.type === renameType && normalizeCategory(tx.category) === fromNorm,
    ).length
    setPendingRename({ from: fromNorm, to: toNorm, type: renameType, count })
  }

  async function confirmRename() {
    if (!pendingRename) return
    setRenaming(true)
    try {
      const updated = await renameOrMergeCategory({
        fromCategory: pendingRename.from,
        toCategory: pendingRename.to,
        txnType: pendingRename.type,
        actorUid: profile.uid,
      })
      setPendingRename(null)
      setFromCategory('')
      setToCategory('')
      setBanner({
        tone: 'success',
        text: t('settings.categoryRenamed', { count: updated, to: pendingRename.to }),
      })
      query.reload()
    } catch (reason) {
      setPendingRename(null)
      setBanner({ tone: 'error', text: errorText(t, reason, 'settings.categoryRenameError') })
    } finally {
      setRenaming(false)
    }
  }

  return (
    <SettingsCard
      id="settings-categories"
      title={t('settings.categories')}
      description={t('settings.categoriesHelp')}
    >
      <div className="space-y-5">
        {banner && (
          <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
            {banner.text}
          </Notice>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-500">
              {t('common.income')}
            </h3>
            <ul className="flex flex-wrap gap-2">
              {incomeCategories.map((category) => (
                <li key={category} className="pill text-ink-700 ring-1 ring-line">
                  {category}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-500">
              {t('common.expenses')}
            </h3>
            <ul className="flex flex-wrap gap-2">
              {expenseCategories.map((category) => (
                <li key={category} className="pill bg-brand-50 text-ink-700">
                  {category}
                </li>
              ))}
            </ul>
          </div>
        </div>
        <p className="text-xs text-ink-500">{t('settings.categoriesCustom')}</p>

        <form onSubmit={requestRename} className="rounded-xl bg-brand-50 p-3 sm:p-4">
          <h3 className="mb-3 text-sm font-semibold text-ink-900">
            {t('settings.categoryManageTitle')}
          </h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label text-xs" htmlFor="cat-rename-type">
                {t('settings.categoryType')}
              </label>
              <select
                id="cat-rename-type"
                className="input"
                value={renameType}
                onChange={(event) => {
                  setRenameType(event.target.value as TxnType)
                  setFromCategory('')
                }}
              >
                <option value="expense">{t('common.expenses')}</option>
                <option value="income">{t('common.income')}</option>
              </select>
            </div>
            <div>
              <label className="label text-xs" htmlFor="cat-rename-from">
                {t('settings.categoryFrom')}
              </label>
              <select
                id="cat-rename-from"
                className="input"
                value={fromCategory}
                onChange={(event) => setFromCategory(event.target.value)}
              >
                <option value="">—</option>
                {sourceOptions.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label text-xs" htmlFor="cat-rename-to">
                {t('settings.categoryTo')}
              </label>
              <input
                id="cat-rename-to"
                type="text"
                className="input"
                value={toCategory}
                onChange={(event) => setToCategory(event.target.value)}
              />
            </div>
          </div>
          <button
            type="submit"
            className="btn-secondary mt-3 w-full sm:w-auto"
            disabled={renaming}
          >
            {renaming ? t('common.saving') : t('settings.categoryRenameBtn')}
          </button>
        </form>

        {query.loading && !query.data ? (
          <LoadingState />
        ) : query.error && !query.data ? (
          <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
        ) : (
          <RepaymentCategoriesForm
            key={repaymentCategories.join('|')}
            expenseCategories={expenseCategories}
            savedCategories={repaymentCategories}
            txns={txns}
            onSaved={(text) => {
              setBanner({ tone: 'success', text })
              query.reload()
            }}
            onError={(text) => setBanner({ tone: 'error', text })}
          />
        )}
      </div>

      <ConfirmDialog
        open={pendingRename !== null}
        title={t('settings.categoryRenameConfirmTitle')}
        body={
          pendingRename
            ? t('settings.categoryRenameConfirmBody', {
                count: pendingRename.count,
                type: pendingRename.type === 'income' ? t('common.income') : t('common.expenses'),
                from: pendingRename.from,
                to: pendingRename.to,
              })
            : ''
        }
        confirmLabel={t('settings.categoryRenameBtn')}
        cancelLabel={t('common.cancel')}
        destructive
        busy={renaming}
        onConfirm={() => void confirmRename()}
        onCancel={() => setPendingRename(null)}
      />
    </SettingsCard>
  )
}

/* ------------------------------------------------------------------ Users */

function UsersSection() {
  const { t } = useI18n()
  const profile = useProfile()
  const query = useAsyncData(async () => {
    const [users, vehicles] = await Promise.all([listUsers(), listVehicles(true)])
    return { users, vehicles }
  }, [])
  const users: AppUser[] = query.data?.users ?? EMPTY_USERS
  const vehicles: Vehicle[] = query.data?.vehicles ?? EMPTY_VEHICLES
  const activeAdminCount = countActiveAdmins(users)

  const [banner, setBanner] = useState<Banner | null>(null)
  const [busyUid, setBusyUid] = useState<string | null>(null)
  const [copiedUid, setCopiedUid] = useState<string | null>(null)
  const [pendingRole, setPendingRole] = useState<{ user: AppUser; nextRole: Role } | null>(null)

  async function patchUser(
    uid: string,
    patch: Partial<Pick<AppUser, 'role' | 'isActive' | 'vehicleId'>>,
  ) {
    const guard = checkUserUpdateGuard(uid, patch, profile.uid, users)
    if (guard === 'self_lockout') {
      setBanner({ tone: 'error', text: t('settings.selfLockoutBlocked') })
      return
    }
    if (guard === 'last_admin') {
      setBanner({ tone: 'error', text: t('settings.lastAdminBlocked') })
      return
    }
    setBanner(null)
    setBusyUid(uid)
    try {
      await updateUserFlags(uid, patch, profile.uid)
      setBanner({ tone: 'success', text: t('settings.userUpdated') })
      query.reload()
    } catch (reason) {
      setBanner({ tone: 'error', text: errorText(t, reason, 'settings.userError') })
    } finally {
      setBusyUid(null)
    }
  }

  function copyUid(uid: string) {
    try {
      void navigator.clipboard?.writeText(uid)
      setCopiedUid(uid)
      window.setTimeout(() => setCopiedUid((current) => (current === uid ? null : current)), 1500)
    } catch {
      // Clipboard unavailable (non-secure context): the uid is still selectable text.
    }
  }

  const initialLoading = query.loading && !query.data

  return (
    <SettingsCard
      id="settings-users"
      title={t('settings.users')}
      description={t('settings.usersHelp')}
    >
      <div className="space-y-4">
        <p className="rounded-xl bg-brand-50 px-3 py-2 text-xs text-ink-700">
          {t('settings.firstAdminNote')}
        </p>
        {banner && (
          <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
            {banner.text}
          </Notice>
        )}
        {initialLoading ? (
          <LoadingState />
        ) : query.error && !query.data ? (
          <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
        ) : users.length === 0 ? (
          <EmptyState title={t('settings.noUsers')} />
        ) : (
          <ul className="space-y-3">
            {users.map((user) => {
              const busy = busyUid === user.uid
              const isSelf = user.uid === profile.uid
              const isLastAdmin = isActiveAdmin(user) && activeAdminCount <= 1
              const lockRoleOrActive = isSelf || isLastAdmin
              return (
                <li key={user.uid} className="rounded-xl border border-line p-3 sm:p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink-900">
                        {user.displayName || user.email}
                      </p>
                      <p className="truncate text-xs text-ink-500">{user.email}</p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-ink-400">
                        <span className="truncate font-mono" title={user.uid}>
                          {user.uid}
                        </span>
                        <button
                          type="button"
                          className="shrink-0 rounded px-1.5 py-0.5 font-sans font-semibold text-ink-500 hover:bg-brand-50 hover:text-ink-900"
                          onClick={() => copyUid(user.uid)}
                        >
                          {copiedUid === user.uid ? t('common.copied') : t('common.copy')}
                        </button>
                      </p>
                    </div>
                    <ActiveToggle
                      active={user.isActive !== false}
                      busy={busy || lockRoleOrActive}
                      onClick={() => void patchUser(user.uid, { isActive: user.isActive === false })}
                    />
                  </div>
                  {(isSelf || isLastAdmin) && (
                    <p className="mt-2 text-xs text-ink-500">
                      {isSelf ? t('settings.selfRoleNote') : t('settings.lastAdminNote')}
                    </p>
                  )}
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="label text-xs" htmlFor={`role-${user.uid}`}>
                        {t('settings.userRole')}
                      </label>
                      <select
                        id={`role-${user.uid}`}
                        className="input"
                        disabled={busy || lockRoleOrActive}
                        value={user.role}
                        onChange={(event) => {
                          const nextRole = event.target.value as Role
                          if (nextRole === user.role) return
                          setPendingRole({ user, nextRole })
                        }}
                      >
                        {ROLES.map((role) => (
                          <option key={role} value={role}>
                            {t(roleLabelKey(role))}
                          </option>
                        ))}
                      </select>
                    </div>
                    {user.role === 'driver' && (
                      <div>
                        <label className="label text-xs" htmlFor={`vehicle-${user.uid}`}>
                          {t('settings.userVehicle')}
                        </label>
                        <select
                          id={`vehicle-${user.uid}`}
                          className="input"
                          disabled={busy}
                          value={user.vehicleId ?? ''}
                          onChange={(event) =>
                            void patchUser(user.uid, {
                              vehicleId: event.target.value === '' ? null : event.target.value,
                            })
                          }
                        >
                          <option value="">{t('settings.noVehicle')}</option>
                          {vehicles.map((vehicle) => (
                            <option key={vehicle.id} value={vehicle.id}>
                              {vehicle.plateNumber}
                            </option>
                          ))}
                        </select>
                        {user.isActive !== false && !user.vehicleId && (
                          <p role="alert" className="mt-1 text-xs font-medium text-warning">
                            {t('settings.driverNeedsVehicle')}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <ConfirmDialog
        open={pendingRole !== null}
        title={t('settings.userRoleConfirmTitle', {
          name: pendingRole?.user.displayName || pendingRole?.user.email || '',
        })}
        body={
          pendingRole
            ? t('settings.userRoleConfirmBody', {
                oldRole: t(roleLabelKey(pendingRole.user.role)),
                newRole: t(roleLabelKey(pendingRole.nextRole)),
              })
            : ''
        }
        confirmLabel={t('common.save')}
        cancelLabel={t('common.cancel')}
        busy={pendingRole !== null && busyUid === pendingRole.user.uid}
        onConfirm={() => {
          if (pendingRole) {
            const { user, nextRole } = pendingRole
            setPendingRole(null)
            void patchUser(user.uid, { role: nextRole })
          }
        }}
        onCancel={() => setPendingRole(null)}
      />
    </SettingsCard>
  )
}

/* ------------------------------------------------------- Language Default */

function LanguageDefaultSection() {
  const { t, applyDefaultLang } = useI18n()
  const profile = useProfile()
  const prefsQuery = useAsyncData(() => getPreferences(), [])
  const [selected, setSelected] = useState<Lang | null>(null)
  const [saving, setSaving] = useState(false)
  const [banner, setBanner] = useState<Banner | null>(null)

  const currentLang: Lang = selected ?? prefsQuery.data?.defaultLanguage ?? 'en'

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setBanner(null)
    setSaving(true)
    try {
      await savePreferences(currentLang, profile.uid)
      applyDefaultLang(currentLang)
      setBanner({ tone: 'success', text: t('settings.languageSaved') })
      prefsQuery.reload()
    } catch (reason) {
      setBanner({ tone: 'error', text: errorText(t, reason, 'settings.languageError') })
    } finally {
      setSaving(false)
    }
  }

  return (
    <SettingsCard
      id="settings-language"
      title={t('settings.languageDefault')}
      description={t('settings.languageDefaultHelp')}
    >
      <div className="space-y-4">
        {banner && (
          <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
            {banner.text}
          </Notice>
        )}
        {prefsQuery.loading && !prefsQuery.data ? (
          <LoadingState />
        ) : prefsQuery.error && !prefsQuery.data ? (
          <ErrorState message={t(errorMessageKey(prefsQuery.error))} onRetry={prefsQuery.reload} />
        ) : (
          <form onSubmit={onSubmit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="sm:w-64">
              <label className="label text-xs" htmlFor="settings-default-lang">
                {t('settings.languageDefault')}
              </label>
              <select
                id="settings-default-lang"
                className="input"
                value={currentLang}
                disabled={saving}
                onChange={(event) => setSelected(event.target.value as Lang)}
              >
                <option value="en">{t('settings.languageEn')}</option>
                <option value="si">{t('settings.languageSi')}</option>
              </select>
            </div>
            <button type="submit" className="btn-primary sm:min-w-32" disabled={saving}>
              {saving ? t('common.saving') : t('common.save')}
            </button>
          </form>
        )}
      </div>
    </SettingsCard>
  )
}

/* ----------------------------------------------------------------- Backup */

const RESET_COUNT_LABELS: { collection: ResetCollection; label: MessageKey }[] = [
  { collection: 'vehicleLogs', label: 'settings.resetCountLogs' },
  { collection: 'transactions', label: 'settings.resetCountTransactions' },
  { collection: 'loans', label: 'settings.resetCountLoans' },
  { collection: 'reminders', label: 'settings.resetCountReminders' },
  { collection: 'dataChecks', label: 'settings.resetCountDataChecks' },
  { collection: 'driverAccountEntries', label: 'settings.resetCountDriverEntries' },
]

function BackupSection() {
  const { t } = useI18n()
  const profile = useProfile()
  const isAdmin = profile.role === 'admin'
  const [busy, setBusy] = useState<'json' | 'txns' | 'logs' | null>(null)
  const [banner, setBanner] = useState<Banner | null>(null)
  // Backup-first gate: the reset button only opens after a full JSON backup
  // has been downloaded in this session.
  const [backupDone, setBackupDone] = useState(false)
  const [backupExportedAt, setBackupExportedAt] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [removing, setRemoving] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const countsQuery = useAsyncData(
    () => (isAdmin ? countLiveBusinessData() : Promise.resolve(null)),
    [isAdmin],
  )
  const counts = countsQuery.data
  const totalToRemove = counts ? totalResetCounts(counts) : 0

  async function handleJsonBackup() {
    setBusy('json')
    setBanner(null)
    try {
      const backup = await buildBackup(profile.uid)
      downloadBackup(backup)
      setBackupDone(true)
      setBackupExportedAt(backup.exportedAt)
      setBanner({ tone: 'success', text: t('settings.backupDone') })
    } catch {
      setBanner({ tone: 'error', text: t('settings.backupFailed') })
    } finally {
      setBusy(null)
    }
  }

  async function handleCsvExport(kind: 'txns' | 'logs') {
    setBusy(kind)
    setBanner(null)
    try {
      if (kind === 'txns') await downloadTransactionsCsv()
      else await downloadVehicleLogsCsv()
      setBanner({ tone: 'success', text: t('settings.csvDone') })
    } catch {
      setBanner({ tone: 'error', text: t('settings.backupFailed') })
    } finally {
      setBusy(null)
    }
  }

  async function handleRemoveOldData() {
    setRemoving(true)
    setProgress({ done: 0, total: totalToRemove })
    try {
      const result = await removeOldBusinessData(
        profile.uid,
        undefined,
        (p) => setProgress({ done: p.removed, total: p.total }),
        backupExportedAt,
      )
      setConfirmOpen(false)
      setTyped('')
      // A fresh backup is required before any further removal.
      setBackupDone(false)
      setBackupExportedAt(null)
      setBanner({
        tone: 'success',
        text: t(result.auditWritten ? 'settings.resetDone' : 'settings.resetDoneNoAudit', {
          total: result.totalRemoved,
        }),
      })
    } catch (error) {
      setConfirmOpen(false)
      setTyped('')
      if (error instanceof ResetPartialError) {
        setBanner({
          tone: 'error',
          text: t('settings.resetPartial', { removed: error.totalRemoved }),
        })
      } else {
        setBanner({ tone: 'error', text: t('settings.resetFailed') })
      }
    } finally {
      setRemoving(false)
      setProgress(null)
      countsQuery.reload()
    }
  }

  return (
    <SettingsCard id="settings-backup" title={t('settings.backup')} description={t('settings.backupHelp')}>
      <div className="space-y-4">
        {banner && (
          <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
            {banner.text}
          </Notice>
        )}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <button
            type="button"
            className="btn-primary w-full sm:w-auto"
            disabled={busy !== null}
            onClick={() => void handleJsonBackup()}
          >
            {busy === 'json' ? t('settings.backupBuilding') : t('settings.downloadBackup')}
          </button>
          <button
            type="button"
            className="btn-secondary w-full sm:w-auto"
            disabled={busy !== null}
            onClick={() => void handleCsvExport('txns')}
          >
            {busy === 'txns' ? t('settings.backupBuilding') : t('settings.exportTransactionsCsv')}
          </button>
          <button
            type="button"
            className="btn-secondary w-full sm:w-auto"
            disabled={busy !== null}
            onClick={() => void handleCsvExport('logs')}
          >
            {busy === 'logs' ? t('settings.backupBuilding') : t('settings.exportLogsCsv')}
          </button>
        </div>
        <p className="text-xs text-ink-500">{t('settings.csvBackupHelp')}</p>
        <p className="text-xs text-ink-500">{t('settings.backupScopeNote')}</p>
        <p className="text-xs text-ink-500">{t('settings.auditNote')}</p>

        {isAdmin && (
          <div className="space-y-3 rounded-2xl border border-danger/30 bg-danger-soft/40 p-4">
            <div>
              <h3 className="font-display text-lg font-medium text-ink-900">
                {t('settings.resetTitle')}
              </h3>
              <p className="mt-1 text-sm text-ink-700">{t('settings.resetHelp')}</p>
              <p className="mt-1 text-sm font-medium text-ink-900">{t('settings.resetKeep')}</p>
            </div>

            {countsQuery.loading && !counts ? (
              <LoadingState />
            ) : countsQuery.error && !counts ? (
              <div className="space-y-2">
                <p role="alert" className="text-sm text-danger">
                  {t('settings.resetCountsFailed')}
                </p>
                <button
                  type="button"
                  className="btn-secondary min-h-9 px-3 text-xs"
                  onClick={countsQuery.reload}
                >
                  {t('common.refresh')}
                </button>
              </div>
            ) : counts ? (
              <>
                <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {RESET_COUNT_LABELS.map(({ collection, label }) => (
                    <div
                      key={collection}
                      className="rounded-xl border border-line bg-surface px-3 py-2"
                    >
                      <dt className="text-xs text-ink-500">{t(label)}</dt>
                      <dd className="tnum text-lg font-semibold text-ink-900">
                        {counts[collection].toLocaleString()}
                      </dd>
                    </div>
                  ))}
                  <div className="rounded-xl border border-danger/30 bg-surface px-3 py-2">
                    <dt className="text-xs text-ink-500">{t('settings.resetCountTotal')}</dt>
                    <dd className="tnum text-lg font-semibold text-danger">
                      {totalToRemove.toLocaleString()}
                    </dd>
                  </div>
                </dl>

                {totalToRemove === 0 ? (
                  <p className="text-sm text-ink-700">{t('settings.resetNothing')}</p>
                ) : (
                  <>
                    <p className="text-sm text-ink-700">
                      {backupDone ? t('settings.resetBackupReady') : t('settings.resetBackupFirst')}
                    </p>
                    <button
                      type="button"
                      className="btn-danger w-full sm:w-auto"
                      disabled={!backupDone || removing}
                      onClick={() => {
                        setTyped('')
                        setConfirmOpen(true)
                      }}
                    >
                      {t('settings.resetButton')}
                    </button>
                  </>
                )}
              </>
            ) : null}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title={t('settings.resetConfirmTitle', { total: totalToRemove })}
        body={t('settings.resetConfirmBody')}
        confirmLabel={
          removing && progress
            ? t('settings.resetRemoving', { done: progress.done, total: progress.total })
            : t('settings.resetButton')
        }
        cancelLabel={t('common.cancel')}
        destructive
        busy={removing}
        confirmDisabled={!isResetConfirmation(typed)}
        onConfirm={() => void handleRemoveOldData()}
        onCancel={() => {
          if (!removing) setConfirmOpen(false)
        }}
      >
        <div className="mt-4">
          <label className="label text-xs" htmlFor="settings-reset-type">
            {t('settings.resetTypeLabel')}
          </label>
          <input
            id="settings-reset-type"
            className="input"
            value={typed}
            disabled={removing}
            autoComplete="off"
            autoCapitalize="characters"
            placeholder="REMOVE"
            onChange={(event) => setTyped(event.target.value)}
          />
        </div>
      </ConfirmDialog>
    </SettingsCard>
  )
}

/* --------------------------------------------------------------- Audit Log */

function formatAuditValue(value: unknown): string {
  if (value == null) return '—'
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  try {
    const json = JSON.stringify(value)
    return json.length > 120 ? `${json.slice(0, 117)}...` : json
  } catch {
    return '—'
  }
}

function AuditLogSection() {
  const { t, locale } = useI18n()
  const query = useAsyncData(() => listRecentAudit(30), [])
  const entries = query.data ?? EMPTY_AUDIT
  const initialLoading = query.loading && !query.data

  return (
    <SettingsCard id="settings-audit" title={t('settings.audit')} description={t('settings.auditNote')}>
      {initialLoading ? (
        <LoadingState />
      ) : query.error && !query.data ? (
        <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
      ) : entries.length === 0 ? (
        <EmptyState title={t('settings.noAudit')} />
      ) : (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              type="button"
              className="btn-secondary min-h-9 px-3 text-xs"
              onClick={query.reload}
              disabled={query.loading}
            >
              {t('common.refresh')}
            </button>
          </div>
          <div className="hidden overflow-x-auto rounded-xl border border-line md:block">
            <table className="w-full min-w-[680px]">
              <thead>
                <tr>
                  <th className="th">{t('settings.auditTime')}</th>
                  <th className="th">{t('settings.auditAction')}</th>
                  <th className="th">{t('settings.auditTarget')}</th>
                  <th className="th">{t('settings.auditChanges')}</th>
                  <th className="th">{t('settings.auditActor')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="td tnum text-ink-700">{formatTimestamp(entry.at, locale)}</td>
                    <td className="td font-mono text-xs font-medium text-ink-900">{entry.action}</td>
                    <td className="td font-mono text-xs text-ink-700">
                      {entry.collection}/{entry.docId}
                    </td>
                    <td className="td max-w-xs break-all font-mono text-[11px] text-ink-500">
                      {formatAuditValue(entry.before)} → {formatAuditValue(entry.after)}
                    </td>
                    <td className="td font-mono text-xs text-ink-500">{entry.actorUid}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="divide-y divide-line rounded-xl border border-line md:hidden">
            {entries.map((entry) => (
              <li key={entry.id} className="space-y-1 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-ink-900">{entry.action}</span>
                  <span className="text-ink-500 tnum">{formatTimestamp(entry.at, locale)}</span>
                </div>
                <p className="break-all font-mono text-ink-700">
                  {entry.collection}/{entry.docId}
                </p>
                <p className="break-all font-mono text-[11px] text-ink-500">
                  {formatAuditValue(entry.before)} → {formatAuditValue(entry.after)}
                </p>
                <p className="break-all font-mono text-ink-400">{entry.actorUid}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </SettingsCard>
  )
}

/* -------------------------------------------------------------- Page shell */

const ImportPage = lazy(() =>
  import('@/features/import/ImportPage').then((m) => ({ default: m.ImportPage })),
)

type SettingsTab =
  | 'vehicles'
  | 'accounts'
  | 'rates'
  | 'categories'
  | 'users'
  | 'data'
  | 'language'

const TABS: { id: SettingsTab; label: MessageKey }[] = [
  { id: 'vehicles', label: 'settings.vehicles' },
  { id: 'accounts', label: 'settings.accounts' },
  { id: 'rates', label: 'settings.rates' },
  { id: 'categories', label: 'settings.categories' },
  { id: 'users', label: 'settings.users' },
  { id: 'data', label: 'settings.tabData' },
  { id: 'language', label: 'settings.tabLanguage' },
]

function resolveSettingsTab(value: string | null): SettingsTab {
  if (value === 'import' || value === 'backup') return 'data'
  return TABS.some((tab) => tab.id === value) ? (value as SettingsTab) : 'vehicles'
}

export function SettingsPage() {
  const { t } = useI18n()
  const [searchParams, setSearchParams] = useSearchParams()
  const tabParam = searchParams.get('tab')
  const tab: SettingsTab = resolveSettingsTab(tabParam)

  const selectTab = (next: SettingsTab) => {
    setSearchParams(next === 'vehicles' ? {} : { tab: next }, { replace: true })
  }

  return (
    <div className="space-y-5">
      <PageHeader title={t('settings.title')} subtitle={t('app.tagline')} icon="settings" />

      <div
        role="tablist"
        aria-label={t('settings.title')}
        className="flex gap-1 overflow-x-auto rounded-2xl border border-line bg-surface p-1"
      >
        {TABS.map((item) => {
          const active = tab === item.id
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`settings-tab-${item.id}`}
              aria-selected={active}
              aria-controls={`settings-panel-${item.id}`}
              onClick={() => selectTab(item.id)}
              className={`min-h-11 shrink-0 whitespace-nowrap rounded-xl px-4 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25 ${
                active ? 'bg-primary text-on-primary' : 'text-ink-500 hover:bg-page hover:text-ink-900'
              }`}
            >
              {t(item.label)}
            </button>
          )
        })}
      </div>

      <div
        role="tabpanel"
        id={`settings-panel-${tab}`}
        aria-labelledby={`settings-tab-${tab}`}
        className="min-w-0 space-y-5"
      >
        {tab === 'vehicles' && <VehiclesSection />}
        {tab === 'accounts' && <AccountsSection />}
        {tab === 'rates' && <RatesSection />}
        {tab === 'categories' && <CategoriesSection />}
        {tab === 'users' && <UsersSection />}
        {tab === 'data' && (
          <>
            <Suspense fallback={<LoadingState />}>
              <ImportPage embedded />
            </Suspense>
            <BackupSection />
            <AuditLogSection />
          </>
        )}
        {tab === 'language' && <LanguageDefaultSection />}
      </div>
    </div>
  )
}
