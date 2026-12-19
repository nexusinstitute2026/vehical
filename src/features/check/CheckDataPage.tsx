import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useProfile } from '@/app/authContext'
import {
  Badge,
  EmptyState,
  ErrorState,
  KpiCard,
  LoadingState,
  PageHeader,
} from '@/components/ui'
import { Icon } from '@/components/icons'
import { Notice, type NoticeTone } from '@/components/Notice'
import { errorMessageKey } from '@/components/errorMessage'
import { useAsyncData } from '@/hooks/useAsync'
import {
  isMonthKey,
  runDataChecks,
  sheetCompare,
  splitDismissedWarnings,
  type DataWarning,
  type WarningKind,
} from '@/domain/dataChecks'
import { parseNumberInput } from '@/domain/schemas'
import { formatBusinessDate, todayBusinessDate } from '@/lib/dates'
import { formatLkr, formatNumber, formatSignedLkr } from '@/lib/format'
import { useI18n, type MessageKey } from '@/lib/i18n'
import { listAccounts, listVehicles } from '@/services/catalog'
import { listDriverEntries } from '@/services/driverAccount'
import { listDrivers } from '@/services/drivers'
import { listLoans } from '@/services/loans'
import {
  dismissWarning,
  listDataChecks,
  markMonthChecked,
  undismissWarning,
  unmarkMonthChecked,
} from '@/services/dataChecks'
import { listTransactionsInRange } from '@/services/transactions'
import { listVehicleLogs } from '@/services/vehicleLogs'
import type { Account, DataCheck, DriverAccountEntry, DriverProfile, Loan, Transaction, Vehicle, VehicleLog } from '@/types/models'

type Banner = { tone: NoticeTone; text: string }

const EMPTY_LOGS: VehicleLog[] = []
const EMPTY_TXNS: Transaction[] = []
const EMPTY_VEHICLES: Vehicle[] = []
const EMPTY_CHECKS: DataCheck[] = []
const EMPTY_ACCOUNTS: Account[] = []
const EMPTY_LOANS: Loan[] = []
const EMPTY_ENTRIES: DriverAccountEntry[] = []
const EMPTY_DRIVERS: DriverProfile[] = []
const PREVIEW_COUNT = 20

function kindLabelKey(kind: WarningKind): MessageKey {
  return `check.kind.${kind}` as MessageKey
}

/**
 * Check my data (Phase 10). Admin/manager only; drivers never see this page
 * or the dataChecks collection. Automatic checks link to each record's edit
 * screen, warnings can be marked "This is correct", and a month can be
 * compared with the owner's sheet and marked "Checked". Nothing is ever
 * fixed or deleted automatically.
 */
export function CheckDataPage() {
  const { t, locale } = useI18n()
  const profile = useProfile()
  const today = todayBusinessDate()
  const [banner, setBanner] = useState<Banner | null>(null)
  const [kindFilter, setKindFilter] = useState<WarningKind | 'all'>('all')
  const [expandedKinds, setExpandedKinds] = useState<Set<string>>(new Set())
  const [dismissedOpen, setDismissedOpen] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  const [month, setMonth] = useState(() => today.slice(0, 7))
  const [sheetIncomeInput, setSheetIncomeInput] = useState('')
  const [sheetExpensesInput, setSheetExpensesInput] = useState('')
  const [recordsOpen, setRecordsOpen] = useState(false)
  const [monthBusy, setMonthBusy] = useState(false)

  const query = useAsyncData(async () => {
    const [logs, transactions, vehicles, checks, accounts, loans, driverEntries, drivers] =
      await Promise.all([
        listVehicleLogs({ from: null, to: null }),
        listTransactionsInRange({ from: null, to: null }),
        listVehicles(true),
        listDataChecks(),
        listAccounts(true),
        listLoans(),
        listDriverEntries(),
        listDrivers(true),
      ])
    return { logs, transactions, vehicles, checks, accounts, loans, driverEntries, drivers }
  }, [])

  const logs = query.data?.logs ?? EMPTY_LOGS
  const transactions = query.data?.transactions ?? EMPTY_TXNS
  const vehicles = query.data?.vehicles ?? EMPTY_VEHICLES
  const checks = query.data?.checks ?? EMPTY_CHECKS
  const accounts = query.data?.accounts ?? EMPTY_ACCOUNTS
  const loans = query.data?.loans ?? EMPTY_LOANS
  const driverEntries = query.data?.driverEntries ?? EMPTY_ENTRIES
  const drivers = query.data?.drivers ?? EMPTY_DRIVERS

  const plateById = useMemo(() => {
    const map = new Map<string, string>()
    for (const vehicle of vehicles) map.set(vehicle.id, vehicle.plateNumber)
    return map
  }, [vehicles])

  const warnings = useMemo(
    () =>
      runDataChecks({ logs, transactions, today, vehicles, drivers, accounts, loans, driverEntries }),
    [logs, transactions, today, vehicles, drivers, accounts, loans, driverEntries],
  )
  const dismissedIds = useMemo(
    () =>
      checks
        .filter((check) => check.kind === 'warning' && check.warningId)
        .map((check) => check.warningId as string),
    [checks],
  )
  const { active, dismissed } = useMemo(
    () => splitDismissedWarnings(warnings, dismissedIds),
    [warnings, dismissedIds],
  )
  const checkedMonths = useMemo(
    () => checks.filter((check) => check.kind === 'month' && check.month),
    [checks],
  )
  const monthCheck = checkedMonths.find((check) => check.month === month) ?? null

  // Prefill the sheet totals saved when this month was marked checked.
  // Adjusted during render when the month (or first load) changes, so
  // typing is never overwritten by a reload.
  const [prefilledMonth, setPrefilledMonth] = useState<string | null>(null)
  if (query.data && prefilledMonth !== month) {
    setPrefilledMonth(month)
    setSheetIncomeInput(
      monthCheck?.sheetIncomeLkr != null ? String(monthCheck.sheetIncomeLkr) : '',
    )
    setSheetExpensesInput(
      monthCheck?.sheetExpensesLkr != null ? String(monthCheck.sheetExpensesLkr) : '',
    )
    setRecordsOpen(false)
  }

  const sheetIncome = parseNumberInput(sheetIncomeInput)
  const sheetExpenses = parseNumberInput(sheetExpensesInput)
  const sheetTotalsValid =
    isMonthKey(month) &&
    sheetIncome !== null &&
    sheetIncome >= 0 &&
    sheetExpenses !== null &&
    sheetExpenses >= 0
  const compare = useMemo(
    () =>
      isMonthKey(month)
        ? sheetCompare({
            month,
            transactions,
            sheetIncome: sheetIncome ?? 0,
            sheetExpenses: sheetExpenses ?? 0,
          })
        : null,
    [month, transactions, sheetIncome, sheetExpenses],
  )
  const totalsChangedSinceChecked =
    monthCheck !== null &&
    compare !== null &&
    (monthCheck.appIncomeLkr !== compare.appIncome ||
      monthCheck.appExpensesLkr !== compare.appExpenses)

  const kindsPresent = useMemo(() => {
    const counts = new Map<WarningKind, number>()
    for (const warning of active) {
      counts.set(warning.kind, (counts.get(warning.kind) ?? 0) + 1)
    }
    return [...counts.entries()]
  }, [active])

  const visibleActive =
    kindFilter === 'all' ? active : active.filter((warning) => warning.kind === kindFilter)
  const grouped = useMemo(() => {
    const groups = new Map<WarningKind, DataWarning[]>()
    for (const warning of visibleActive) {
      const group = groups.get(warning.kind) ?? []
      group.push(warning)
      groups.set(warning.kind, group)
    }
    return [...groups.entries()]
  }, [visibleActive])

  const vehicleLabel = (warning: DataWarning) =>
    warning.vehicleId ? (plateById.get(warning.vehicleId) ?? warning.vehicleId) : '—'
  const dateLabel = (value: string) => formatBusinessDate(value, locale)

  function warningText(warning: DataWarning): string {
    const v = warning.values
    const date = dateLabel(warning.businessDate)
    const vehicle = vehicleLabel(warning)
    switch (warning.kind) {
      case 'duplicate-log':
        return t('check.text.duplicateLog', { count: v.count, vehicle, date })
      case 'odometer-lower':
        return t('check.text.odometerLower', {
          vehicle,
          date,
          reading: formatNumber(Number(v.reading), 0),
          previousReading: formatNumber(Number(v.previousReading), 0),
          previousDate: dateLabel(String(v.previousDate)),
        })
      case 'odometer-jump':
        return t('check.text.odometerJump', {
          vehicle,
          date,
          difference: formatNumber(Number(v.differenceKm), 0),
          previousReading: formatNumber(Number(v.previousReading), 0),
          previousDate: dateLabel(String(v.previousDate)),
          reading: formatNumber(Number(v.reading), 0),
        })
      case 'rent-zero':
        return t('check.text.rentZero', { vehicle, date })
      case 'rent-unusual':
        return t('check.text.rentUnusual', {
          vehicle,
          date,
          rent: formatLkr(Number(v.rent)),
          usual: formatLkr(Number(v.usualRent)),
        })
      case 'repair-leave-rent':
        return t('check.text.repairLeave', {
          vehicle,
          date,
          status: t(
            v.status === 'leave' ? 'entry.status.leave' : 'entry.status.repair_day',
          ),
          rent: formatLkr(Number(v.rent)),
        })
      case 'log-without-transaction':
        return t('check.text.logWithoutTransaction', {
          vehicle,
          date,
          rent: formatLkr(Number(v.rent)),
        })
      case 'transaction-without-log':
        return t('check.text.transactionWithoutLog', {
          category: String(v.category),
          amount: formatLkr(Number(v.amount)),
          date,
        })
      case 'duplicate-expense':
        return t('check.text.duplicateExpense', {
          count: v.count,
          date,
          amount: formatLkr(Number(v.amount)),
          category: String(v.category),
        })
      case 'future-date':
        return t('check.text.futureDate', { date })
      case 'missing-proof':
        return warning.refs[0]?.recordType === 'log'
          ? t('check.text.missingProofLog', { vehicle, date })
          : t('check.text.missingProofTxn', {
              category: String(v.category),
              amount: formatLkr(Number(v.amount)),
              date,
            })
      case 'deposit-below-target':
        return t('check.text.depositBelowTarget', {
          vehicle: v.driver ? `${vehicle} · ${String(v.driver)}` : vehicle,
          held: formatLkr(Number(v.held)),
          target: formatLkr(Number(v.target)),
          still: formatLkr(Number(v.still)),
        })
      case 'driver-owes-old':
        return t('check.text.driverOwesOld', {
          vehicle: v.driver ? `${vehicle} · ${String(v.driver)}` : vehicle,
          date,
          amount: formatLkr(Number(v.amount)),
          days: v.days,
        })
      case 'offset-exceeds-owed':
        return t('check.text.offsetExceedsOwed', { amount: formatLkr(Number(v.amount)) })
      case 'cash-impact-mismatch':
        return t('check.text.cashImpactMismatch', {
          category: String(v.category),
          amount: formatLkr(Number(v.amount)),
          funded: formatLkr(Number(v.funded)),
          date,
        })
      case 'loan-overpaid':
        return t('check.text.loanOverpaid', {
          name: String(v.name),
          amount: formatLkr(Number(v.amount)),
        })
      case 'negative-cash-balance':
        return t('check.text.negativeCashBalance', {
          name: String(v.name),
          amount: formatLkr(Number(v.amount)),
        })
      case 'loan-income-unlinked':
        return t('check.text.loanIncomeUnlinked', {
          amount: formatLkr(Number(v.amount)),
          date,
        })
      case 'deposit-applied-over':
        return t('check.text.depositAppliedOver', {
          applied: formatLkr(Number(v.applied)),
          limit: formatLkr(Number(v.limit)),
        })
      case 'unknown-driver':
        return t('check.text.unknownDriver', { driver: String(v.driver) })
      case 'driver-paid-unassigned':
        return t('check.text.driverPaidUnassigned', {
          category: String(v.category),
          amount: formatLkr(Number(v.amount)),
        })
      case 'driver-two-vehicles':
        return t('check.text.driverTwoVehicles', {
          driver: String(v.driver),
          vehicles: String(v.vehicles),
        })
      case 'driver-paid-inconsistent':
        return t('check.text.driverPaidInconsistent', {
          category: String(v.category),
          amount: formatLkr(Number(v.amount)),
          driverPaid: formatLkr(Number(v.driverPaid)),
          date,
        })
    }
  }

  async function runWarningAction(
    warning: DataWarning,
    action: () => Promise<string>,
  ) {
    setBusyId(warning.id)
    setBanner(null)
    try {
      const text = await action()
      setBanner({ tone: 'success', text })
      query.reload()
    } catch (reason) {
      setBanner({ tone: 'error', text: t(errorMessageKey(reason, 'check.saveError')) })
    } finally {
      setBusyId(null)
    }
  }

  const warningCard = (warning: DataWarning, isDismissed: boolean) => (
    <li key={warning.id} className="card-interactive animate-fade-up space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 flex-1 break-words text-[15px] text-ink-900">
          {warningText(warning)}
        </p>
        <Badge tone={warning.kind === 'missing-proof' ? 'neutral' : 'warning'}>
          {t(kindLabelKey(warning.kind))}
        </Badge>
      </div>
      <div className="flex flex-wrap gap-2">
        {warning.refs.map((ref) => (
          <Link
            key={`${ref.recordType}-${ref.id}`}
            to={
              ref.recordType === 'log'
                ? `/daily/${ref.id}/edit`
                : ref.recordType === 'transaction'
                  ? `/transactions/${ref.id}/edit?returnTo=/check-data`
                  : ref.recordType === 'driver-account'
                    ? '/driver-account'
                    : ref.recordType === 'loan'
                      ? '/loans'
                      : '/accounts'
            }
            className="btn-secondary min-h-10"
          >
            {ref.recordType === 'log'
              ? t('check.editLog')
              : ref.recordType === 'transaction'
                ? t('check.editTransaction')
                : t('check.openRecord')}
            <span className="tnum text-ink-500">{dateLabel(ref.businessDate)}</span>
            <Icon name="chevronRight" className="h-4 w-4" />
          </Link>
        ))}
        {isDismissed ? (
          <button
            type="button"
            className="btn-ghost min-h-10"
            disabled={busyId === warning.id}
            onClick={() =>
              void runWarningAction(warning, async () => {
                await undismissWarning(warning.id, profile.uid)
                return t('check.undoneDone')
              })
            }
          >
            {t('check.undo')}
          </button>
        ) : (
          <button
            type="button"
            className="btn-ghost min-h-10"
            disabled={busyId === warning.id}
            onClick={() =>
              void runWarningAction(warning, async () => {
                await dismissWarning(warning.id, profile.uid)
                return t('check.dismissedDone')
              })
            }
          >
            <Icon name="check" className="h-4.5 w-4.5" />
            {t('check.thisIsCorrect')}
          </button>
        )}
      </div>
    </li>
  )

  async function onMarkChecked() {
    if (!compare || !sheetTotalsValid) return
    setMonthBusy(true)
    setBanner(null)
    try {
      await markMonthChecked(
        {
          month,
          sheetIncomeLkr: compare.sheetIncome,
          sheetExpensesLkr: compare.sheetExpenses,
          appIncomeLkr: compare.appIncome,
          appExpensesLkr: compare.appExpenses,
          checkedDate: today,
        },
        profile.uid,
      )
      setBanner({ tone: 'success', text: t('check.monthCheckedDone') })
      query.reload()
    } catch (reason) {
      setBanner({ tone: 'error', text: t(errorMessageKey(reason, 'check.saveError')) })
    } finally {
      setMonthBusy(false)
    }
  }

  async function onUnmarkChecked() {
    setMonthBusy(true)
    setBanner(null)
    try {
      await unmarkMonthChecked(month, profile.uid)
      setBanner({ tone: 'success', text: t('check.monthUnmarkedDone') })
      query.reload()
    } catch (reason) {
      setBanner({ tone: 'error', text: t(errorMessageKey(reason, 'check.saveError')) })
    } finally {
      setMonthBusy(false)
    }
  }

  const loading = query.loading && !query.data
  const shownRecords = compare
    ? recordsOpen
      ? compare.records
      : compare.records.slice(0, PREVIEW_COUNT)
    : []

  const compareRow = (
    label: string,
    app: number,
    sheet: number,
    difference: number,
  ) => (
    <tr key={label} className="border-t border-line">
      <th scope="row" className="px-2 py-2.5 text-left font-medium text-ink-700">
        {label}
      </th>
      <td className="tnum px-2 py-2.5 text-right font-semibold text-ink-900">
        {formatLkr(app)}
      </td>
      <td className="tnum px-2 py-2.5 text-right text-ink-700">{formatLkr(sheet)}</td>
      <td
        className={`tnum px-2 py-2.5 text-right font-semibold ${
          difference === 0 ? 'text-success' : 'text-danger'
        }`}
      >
        {difference === 0 ? formatLkr(0) : formatSignedLkr(difference)}
      </td>
    </tr>
  )

  return (
    <div className="space-y-5">
      <PageHeader title={t('nav.checkData')} subtitle={t('check.subtitle')} icon="shield" />

      {banner && (
        <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
          {banner.text}
        </Notice>
      )}
      <Notice tone="info">{t('check.neverFix')}</Notice>

      {loading ? (
        <LoadingState />
      ) : query.error && !query.data ? (
        <ErrorState message={t('check.loadError')} onRetry={query.reload} />
      ) : (
        <div
          className={`space-y-6 transition-opacity ${query.loading ? 'opacity-60' : ''}`}
          aria-busy={query.loading}
        >
          {query.error && (
            <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
          )}

          <section className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-3">
            <KpiCard
              hero
              label={t('check.summaryWarnings')}
              value={formatNumber(active.length, 0)}
              tone={active.length > 0 ? 'negative' : 'positive'}
              icon="alert"
            />
            <KpiCard
              label={t('check.summaryDismissed')}
              value={formatNumber(dismissed.length, 0)}
              icon="check"
            />
            <KpiCard
              label={t('check.summaryMonthsChecked')}
              value={formatNumber(checkedMonths.length, 0)}
              icon="calendar"
            />
          </section>

          {/* Automatic checks */}
          {active.length === 0 ? (
            <EmptyState title={t('check.noWarnings')} hint={t('check.noWarningsHint')} />
          ) : (
            <div className="space-y-5">
              <div
                className="flex flex-wrap gap-2"
                role="group"
                aria-label={t('check.summaryWarnings')}
              >
                <button
                  type="button"
                  aria-pressed={kindFilter === 'all'}
                  onClick={() => setKindFilter('all')}
                  className={`min-h-10 rounded-full px-3.5 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25 ${
                    kindFilter === 'all'
                      ? 'bg-primary text-on-primary'
                      : 'bg-subtle text-ink-700 ring-1 ring-line hover:bg-line/60'
                  }`}
                >
                  {t('common.all')} ({active.length})
                </button>
                {kindsPresent.map(([kind, count]) => (
                  <button
                    key={kind}
                    type="button"
                    aria-pressed={kindFilter === kind}
                    onClick={() => setKindFilter(kind)}
                    className={`min-h-10 rounded-full px-3.5 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25 ${
                      kindFilter === kind
                        ? 'bg-primary text-on-primary'
                        : 'bg-subtle text-ink-700 ring-1 ring-line hover:bg-line/60'
                    }`}
                  >
                    {t(kindLabelKey(kind))} ({count})
                  </button>
                ))}
              </div>

              {grouped.map(([kind, group]) => {
                const expanded = expandedKinds.has(kind)
                const shown = expanded ? group : group.slice(0, PREVIEW_COUNT)
                return (
                  <section key={kind} aria-label={t(kindLabelKey(kind))} className="space-y-3">
                    <h2 className="font-display text-xl font-medium text-ink-900">
                      {t(kindLabelKey(kind))}{' '}
                      <span className="tnum text-base text-ink-500">({group.length})</span>
                    </h2>
                    <ul className="grid gap-3 xl:grid-cols-2">
                      {shown.map((warning) => warningCard(warning, false))}
                    </ul>
                    {group.length > PREVIEW_COUNT && (
                      <button
                        type="button"
                        className="btn-ghost min-h-10 px-2 text-sm"
                        aria-expanded={expanded}
                        onClick={() =>
                          setExpandedKinds((prev) => {
                            const next = new Set(prev)
                            if (next.has(kind)) next.delete(kind)
                            else next.add(kind)
                            return next
                          })
                        }
                      >
                        {expanded
                          ? t('check.showLess')
                          : t('check.showAll', { count: group.length })}
                      </button>
                    )}
                  </section>
                )
              })}
            </div>
          )}

          {/* Dismissed warnings stay dismissed, with an undo. */}
          {dismissed.length > 0 && (
            <section aria-label={t('check.dismissedSection', { count: dismissed.length })}>
              <button
                type="button"
                className="btn-ghost min-h-11 px-2 font-display text-lg font-medium text-ink-900"
                aria-expanded={dismissedOpen}
                onClick={() => setDismissedOpen((open) => !open)}
              >
                {t('check.dismissedSection', { count: dismissed.length })}
                <Icon
                  name="chevronRight"
                  className={`h-5 w-5 transition-transform ${dismissedOpen ? 'rotate-90' : ''}`}
                />
              </button>
              {dismissedOpen && (
                <ul className="mt-3 grid gap-3 xl:grid-cols-2">
                  {dismissed.map((warning) => warningCard(warning, true))}
                </ul>
              )}
            </section>
          )}

          {/* Compare with my sheet */}
          <section className="card space-y-4 p-4 sm:p-6" aria-label={t('check.sheetTitle')}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-display text-xl font-medium text-ink-900">
                  {t('check.sheetTitle')}
                </h2>
                <p className="mt-0.5 max-w-2xl text-sm text-ink-500">{t('check.sheetHelp')}</p>
              </div>
              {monthCheck && <Badge tone="emerald">{t('check.monthChecked')}</Badge>}
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="label" htmlFor="check-month">
                  {t('check.month')}
                </label>
                <input
                  id="check-month"
                  type="month"
                  className="input"
                  value={month}
                  onChange={(event) => setMonth(event.target.value)}
                />
              </div>
              <div>
                <label className="label" htmlFor="check-sheet-income">
                  {t('check.sheetIncome')}
                </label>
                <input
                  id="check-sheet-income"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  className="input tnum"
                  value={sheetIncomeInput}
                  onChange={(event) => setSheetIncomeInput(event.target.value)}
                />
              </div>
              <div>
                <label className="label" htmlFor="check-sheet-expenses">
                  {t('check.sheetExpenses')}
                </label>
                <input
                  id="check-sheet-expenses"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  className="input tnum"
                  value={sheetExpensesInput}
                  onChange={(event) => setSheetExpensesInput(event.target.value)}
                />
              </div>
            </div>

            {!sheetTotalsValid || !compare ? (
              <p className="text-sm text-ink-500">{t('check.sheetTotalsInvalid')}</p>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[340px] text-sm">
                    <thead>
                      <tr className="text-left text-xs uppercase tracking-wide text-ink-500">
                        <th scope="col" className="px-2 py-2 font-medium">
                          <span className="sr-only">{t('common.type')}</span>
                        </th>
                        <th scope="col" className="px-2 py-2 text-right font-medium">
                          {t('check.appColumn')}
                        </th>
                        <th scope="col" className="px-2 py-2 text-right font-medium">
                          {t('check.sheetColumn')}
                        </th>
                        <th scope="col" className="px-2 py-2 text-right font-medium">
                          {t('check.differenceColumn')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {compareRow(
                        t('check.compareIncome'),
                        compare.appIncome,
                        compare.sheetIncome,
                        compare.incomeDifference,
                      )}
                      {compareRow(
                        t('check.compareExpenses'),
                        compare.appExpenses,
                        compare.sheetExpenses,
                        compare.expensesDifference,
                      )}
                      {compareRow(
                        t('check.compareNet'),
                        compare.appNet,
                        compare.sheetNet,
                        compare.netDifference,
                      )}
                    </tbody>
                  </table>
                </div>
                {compare.incomeDifference === 0 && compare.expensesDifference === 0 && (
                  <Notice tone="success">{t('check.matches')}</Notice>
                )}

                <div>
                  <h3 className="font-display text-lg font-medium text-ink-900">
                    {t('check.recordsInMonth', { count: compare.records.length })}
                  </h3>
                  {compare.records.length === 0 ? (
                    <p className="mt-1 text-sm text-ink-500">{t('check.noRecordsInMonth')}</p>
                  ) : (
                    <>
                      <ul className="mt-2 divide-y divide-line">
                        {shownRecords.map((record) => (
                          <li key={record.id}>
                            <Link
                              to={
                                record.linkedVehicleLogId
                                  ? `/daily/${record.linkedVehicleLogId}/edit`
                                  : `/transactions/${record.id}/edit?returnTo=/check-data`
                              }
                              className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-2 py-2.5 text-sm transition-colors duration-150 hover:bg-page focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25"
                            >
                              <span className="tnum shrink-0 text-ink-500">
                                {dateLabel(record.businessDate)}
                              </span>
                              <span className="min-w-0 flex-1 font-medium text-ink-900">
                                {record.category}
                              </span>
                              <span
                                className={`tnum font-semibold ${
                                  record.type === 'expense' ? 'text-danger' : 'text-ink-900'
                                }`}
                              >
                                {formatSignedLkr(
                                  record.type === 'income'
                                    ? record.amountLkr
                                    : -record.amountLkr,
                                )}
                              </span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                      {compare.records.length > PREVIEW_COUNT && (
                        <button
                          type="button"
                          className="btn-ghost mt-1 min-h-10 px-2 text-sm"
                          aria-expanded={recordsOpen}
                          onClick={() => setRecordsOpen((open) => !open)}
                        >
                          {recordsOpen
                            ? t('check.showLess')
                            : t('check.showAll', { count: compare.records.length })}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </>
            )}

            {monthCheck?.checkedDate && (
              <p className="tnum text-sm text-ink-500">
                {t('check.monthCheckedOn', { date: dateLabel(monthCheck.checkedDate) })}
              </p>
            )}
            {totalsChangedSinceChecked && monthCheck && (
              <Notice tone="warning">
                {t('check.totalsChangedSince', {
                  income: formatLkr(monthCheck.appIncomeLkr),
                  expenses: formatLkr(monthCheck.appExpensesLkr),
                })}
              </Notice>
            )}
            <div className="flex flex-wrap gap-2 border-t border-line pt-4">
              <button
                type="button"
                className="btn-primary"
                disabled={!sheetTotalsValid || monthBusy}
                onClick={() => void onMarkChecked()}
              >
                <Icon name="check" className="h-4.5 w-4.5" />
                {t('check.markChecked')}
              </button>
              {monthCheck && (
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={monthBusy}
                  onClick={() => void onUnmarkChecked()}
                >
                  {t('check.unmarkChecked')}
                </button>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
