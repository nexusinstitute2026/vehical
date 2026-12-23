import { useEffect, useMemo, useRef, type MouseEventHandler, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Badge, EmptyState, ErrorState, LoadingState, PageHeader } from '@/components/ui'
import { Icon, type IconName } from '@/components/icons'
import { MonthSelector } from '@/components/MonthSelector'
import { currentMonthKey, monthRange } from '@/components/monthPeriod'
import { StatusBadge } from '@/components/StatusBadge'
import { usePeriod } from '@/app/periodContext'
import { useProfile } from '@/app/authContext'
import { errorMessageKey } from '@/components/errorMessage'
import { useAsyncData } from '@/hooks/useAsync'
import { earnedSpentSeries, lastRecords, needsAttention } from '@/domain/home'
import {
  attentionReminders,
  autoReminders,
  evaluateReminders,
  latestOdometerByVehicle,
  missingAggregateIsOnlyYesterday,
} from '@/domain/reminders'
import { trueProfit, vehicleTotals } from '@/domain/ledger'
import { accountCashBalances, mainAccountBalance, moneyOwedSummary } from '@/domain/balances'
import { driverAccountSummary } from '@/domain/driverAccount'
import { whatsappReminderUrl } from '@/domain/driver'
import { formatKm, formatLiters, formatLkr, formatLkrCompact, formatNumber } from '@/lib/format'
import { addDays, formatBusinessDate, isWithinRange, todayBusinessDate } from '@/lib/dates'
import { useI18n } from '@/lib/i18n'
import { isVehicleActive } from '@/domain/entityStatus'
import { listAccounts, listVehicles } from '@/services/catalog'
import { getRepaymentCategories } from '@/services/settings'
import { listLoans } from '@/services/loans'
import { listReminders } from '@/services/reminders'
import { listLedgerTransactions, listTransactionsInRange, watchTransactions } from '@/services/transactions'
import { listVehicleLogs } from '@/services/vehicleLogs'
import { listDriverEntries } from '@/services/driverAccount'
import { listDrivers } from '@/services/drivers'
import type { Account, DriverProfile, Loan, Reminder, Transaction, Vehicle, VehicleLog } from '@/types/models'

const EMPTY_ACCOUNTS: Account[] = []
const EMPTY_TXNS: Transaction[] = []
const EMPTY_LOGS: VehicleLog[] = []
const EMPTY_VEHICLES: Vehicle[] = []
const EMPTY_LOANS: Loan[] = []
const EMPTY_REMINDERS: Reminder[] = []
const EMPTY_DRIVERS: DriverProfile[] = []

const COLORS = {
  earned: '#003323',
  spent: '#b91c1c',
  grid: '#e2d8d2',
  axis: '#676058',
}

const TOOLTIP_STYLE = {
  borderRadius: 10,
  border: '1px solid #e2d8d2',
  boxShadow: '0 8px 24px rgb(31 27 23 / 0.12)',
  fontSize: 12,
  color: '#1f1b17',
  backgroundColor: '#ffffff',
}

function StatRow({
  icon,
  label,
  value,
  valueClass = 'text-ink-900',
}: {
  icon: IconName
  label: string
  value: string
  valueClass?: string
}) {
  return (
    <div className="flex items-center gap-3 py-3">
      <span
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary"
        aria-hidden
      >
        <Icon name={icon} className="h-[18px] w-[18px]" />
      </span>
      <dt className="min-w-0 flex-1 text-[13px] text-ink-500">{label}</dt>
      <dd className={`tnum text-right text-sm font-semibold ${valueClass}`}>{value}</dd>
    </div>
  )
}

function AttentionLine({
  icon,
  label,
  to,
  onClick,
  tone = 'warning',
  bare = false,
}: {
  icon: IconName
  label: string
  to: string
  onClick?: MouseEventHandler<HTMLAnchorElement>
  /** Overdue reminders are red, upcoming ones amber (Phase 9). */
  tone?: 'warning' | 'danger'
  /** Render without the <li> when the caller provides one (WhatsApp row). */
  bare?: boolean
}) {
  const line = (
      <Link
        to={to}
        onClick={onClick}
        className="flex min-h-12 items-center gap-3 rounded-xl px-3 py-2 text-[15px] font-medium text-ink-900 transition-colors duration-150 hover:bg-page focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25"
      >
        <span
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
            tone === 'danger' ? 'bg-danger-soft text-danger' : 'bg-warning-soft text-warning'
          }`}
          aria-hidden
        >
          <Icon name={icon} className="h-[18px] w-[18px]" />
        </span>
        <span className="min-w-0 flex-1">{label}</span>
        <Icon name="chevronRight" className="h-5 w-5 shrink-0 text-ink-400" aria-hidden />
      </Link>
  )
  return bare ? line : <li>{line}</li>
}

function Panel({
  title,
  subtitle,
  children,
  className = '',
}: {
  title: string
  subtitle?: string
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`card animate-fade-up min-w-0 p-5 sm:p-6 ${className}`}>
      <h2 className="font-display text-xl font-medium text-ink-900">{title}</h2>
      {subtitle && <p className="mt-0.5 text-[13px] text-ink-500">{subtitle}</p>}
      <div className="mt-4">{children}</div>
    </section>
  )
}

/**
 * Home. Order: the Phase 5 three numbers (cash balance today, business
 * profit for the selected period, money owed today), Needs attention, one
 * chart (earned vs spent per day), last 5 records, then the vehicle/driver
 * summary from the owner's dashboard redesign. The shared period defaults
 * to the current month on a fresh device and otherwise keeps the owner's
 * stored selection.
 */
export function DashboardPage() {
  const { t, locale } = useI18n()
  const profile = useProfile()
  const { range, setPeriod } = usePeriod()
  const navigate = useNavigate()
  const today = todayBusinessDate()
  const currentMonth = currentMonthKey(today)
  const currentMonthRange = useMemo(() => monthRange(currentMonth), [currentMonth])
  const periodIsCurrentMonth = range.from === currentMonthRange.from && range.to === currentMonthRange.to

  const query = useAsyncData(async () => {
    const [
      accounts,
      transactions,
      logs,
      vehicles,
      currentMonthLogs,
      repaymentCategories,
      reminders,
      loans,
      allTransactions,
      allLogs,
      driverEntries,
      drivers,
    ] = await Promise.all([
      listAccounts(true),
      listLedgerTransactions(range),
      listVehicleLogs(range),
      listVehicles(true),
      periodIsCurrentMonth
        ? Promise.resolve<VehicleLog[] | null>(null)
        : listVehicleLogs(currentMonthRange),
      getRepaymentCategories(),
      // Phase 9: reminders, loan next-due, old pending rent, missing
      // yesterday and the latest odometer all need records beyond the
      // selected period, so they load alongside it.
      listReminders(),
      listLoans(),
      listTransactionsInRange({ from: null, to: null }),
      listVehicleLogs({ from: null, to: null }),
      listDriverEntries(),
      listDrivers(true),
    ])
    return {
      accounts,
      transactions,
      logs,
      vehicles,
      currentMonthLogs,
      repaymentCategories,
      reminders,
      loans,
      allTransactions,
      allLogs,
      driverEntries,
      drivers,
    }
    // range/currentMonthRange are recreated each render; their fields are the inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.from, range.to, currentMonthRange.from, currentMonthRange.to, periodIsCurrentMonth])

  const initialSnapshotRef = useRef(true)
  const reloadRef = useRef(query.reload)
  useEffect(() => {
    reloadRef.current = query.reload
  }, [query.reload])
  // A resumed PWA / refocused tab / Firestore update all funnel through one
  // debounced reload so tab returns and writes never fire duplicate queries.
  useEffect(() => {
    let timer: number | null = null
    const scheduleReload = () => {
      if (timer !== null) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        timer = null
        reloadRef.current()
      }, 400)
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') scheduleReload()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', scheduleReload)
    const unsub = watchTransactions(() => {
      if (initialSnapshotRef.current) {
        initialSnapshotRef.current = false
        return
      }
      scheduleReload()
    })
    return () => {
      if (timer !== null) window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', scheduleReload)
      unsub()
    }
  }, [])

  const accounts = query.data?.accounts ?? EMPTY_ACCOUNTS
  const transactions = query.data?.transactions ?? EMPTY_TXNS
  const logs = query.data?.logs ?? EMPTY_LOGS
  const vehicles = query.data?.vehicles ?? EMPTY_VEHICLES
  const currentMonthLogs = query.data?.currentMonthLogs ?? logs

  const repaymentCategories = query.data?.repaymentCategories
  const periodDriverEntries = useMemo(
    () =>
      (query.data?.driverEntries ?? []).filter((entry) =>
        isWithinRange(entry.businessDate, range),
      ),
    // range is recreated each render; its fields are the inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query.data?.driverEntries, range.from, range.to],
  )
  const split = useMemo(
    () => trueProfit(accounts, transactions, repaymentCategories, periodDriverEntries),
    [accounts, transactions, repaymentCategories, periodDriverEntries],
  )
  const fleet = useMemo(() => vehicleTotals(logs), [logs])
  const series = useMemo(
    () => earnedSpentSeries(accounts, transactions, range),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [accounts, transactions, range.from, range.to],
  )
  const attention = useMemo(
    () =>
      needsAttention({
        logs,
        currentMonthLogs,
        transactions,
        activeVehicleIds: vehicles.filter((v) => isVehicleActive(v)).map((v) => v.id),
        currentMonthRange,
        today,
      }),
    [logs, currentMonthLogs, transactions, vehicles, currentMonthRange, today],
  )
  const reminders = query.data?.reminders ?? EMPTY_REMINDERS
  const loans = query.data?.loans ?? EMPTY_LOANS
  const allTransactions = query.data?.allTransactions ?? EMPTY_TXNS
  const allLogs = query.data?.allLogs ?? EMPTY_LOGS
  const storedAttention = useMemo(
    () =>
      attentionReminders(
        evaluateReminders(reminders, today, latestOdometerByVehicle(allLogs)),
      ),
    [reminders, today, allLogs],
  )
  const autos = useMemo(
    () =>
      autoReminders({
        loans,
        transactions: allTransactions,
        logs: allLogs,
        activeVehicleIds: vehicles.filter((v) => isVehicleActive(v)).map((v) => v.id),
        today,
        vehicles,
        drivers: query.data?.drivers ?? EMPTY_DRIVERS,
        driverEntries: query.data?.driverEntries ?? [],
      }),
    [loans, allTransactions, allLogs, vehicles, today, query.data?.driverEntries, query.data?.drivers],
  )
  const loanAutos = autos.filter((item) => item.kind === 'loan')
  // Phase 5 three numbers: cash balance (today, all records), business
  // profit (selected period, in `split`), money owed (today).
  const cashBalance = useMemo(
    () =>
      accountCashBalances(
        accounts,
        allTransactions,
        query.data?.driverEntries ?? [],
        today,
      ),
    [accounts, allTransactions, query.data?.driverEntries, today],
  )
  const moneyOwed = useMemo(() => {
    const driver = driverAccountSummary({
      transactions: allTransactions,
      logs: allLogs,
      entries: query.data?.driverEntries ?? [],
    })
    return moneyOwedSummary({
      loans,
      transactions: allTransactions,
      today,
      driver,
    })
  }, [loans, allTransactions, allLogs, query.data?.driverEntries, today])
  const missingYesterday = autos.filter((item) => item.kind === 'missing-yesterday')
  const oldPending = autos.filter((item) => item.kind === 'pending-rent')
  const oldPendingIds = new Set(oldPending.map((item) => item.logId))
  const pendingOther = Math.max(
    0,
    attention.pendingDays -
      logs.filter((log) => log.status === 'pending' && oldPendingIds.has(log.id)).length,
  )
  const showMissingAggregate =
    attention.missingThisMonth > 0 &&
    !missingAggregateIsOnlyYesterday({
      missingThisMonth: attention.missingThisMonth,
      missingYesterdayCount: missingYesterday.length,
      yesterday: addDays(today, -1),
      currentMonthRange,
    })
  const reminderWhen = (item: (typeof storedAttention)[number]): string => {
    const { daysUntil, kmRemaining } = item.evaluation
    if (kmRemaining !== null && kmRemaining <= 0) {
      return t('reminders.kmOverdue', { km: formatNumber(-kmRemaining, 0) })
    }
    if (daysUntil !== null && daysUntil < 0) {
      return t('reminders.overdueByDays', { count: -daysUntil })
    }
    if (daysUntil !== null && daysUntil <= item.reminder.remindDaysBefore) {
      return daysUntil === 0
        ? t('reminders.dueToday')
        : t('reminders.dueInDays', { count: daysUntil })
    }
    if (kmRemaining !== null) {
      return t('reminders.kmLeft', { km: formatNumber(kmRemaining, 0) })
    }
    return daysUntil === 0
      ? t('reminders.dueToday')
      : t('reminders.dueInDays', { count: daysUntil ?? 0 })
  }
  const records = useMemo(
    () => lastRecords(accounts, logs, transactions, 5),
    [accounts, logs, transactions],
  )
  const plateById = useMemo(() => {
    const map = new Map<string, string>()
    for (const vehicle of vehicles) map.set(vehicle.id, vehicle.plateNumber)
    return map
  }, [vehicles])

  const shortDate = (value: string) =>
    formatBusinessDate(value, locale, { day: '2-digit', month: 'short' })
  const chartHasMoney = series.some((point) => point.earned > 0 || point.spent > 0)
  const hasAnyData = transactions.length > 0 || logs.length > 0

  // The not-entered line counts this month, so its link first puts the
  // shared period on this month, then opens Daily Income filtered to them.
  const openMissingDays = () => {
    setPeriod({ kind: 'month', month: currentMonth })
    navigate('/daily?status=missing')
  }

  return (
    <div className="space-y-5">
      <PageHeader title={t('nav.home')} subtitle={t('dashboard.subtitle')} />

      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <MonthSelector idPrefix="home-range" />
        <p className="text-xs text-ink-500 sm:pt-4">{t('dashboard.preLedgerNote')}</p>
      </div>

      {query.loading && !query.data ? (
        <LoadingState />
      ) : query.error && !query.data ? (
        <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
      ) : (
        <div
          className={`space-y-5 transition-opacity ${query.loading ? 'opacity-60' : ''}`}
          aria-busy={query.loading}
        >
          {query.error && (
            <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
          )}

          {/* Phase 5: the three numbers. Cash balance and money owed are
              as of today; business profit is for the selected period. */}
          <section
            aria-label={t('home.cashBalance')}
            className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 xl:grid-cols-3"
          >
            <div className="card-interactive animate-fade-up stagger-1 p-4 sm:p-5">
              {(() => {
                const main = mainAccountBalance(cashBalance)
                if (!main) {
                  return (
                    <>
                      <p className="text-[12px] font-semibold uppercase tracking-wider text-ink-500">
                        {t('home.mainAccount')}
                      </p>
                      <p className="mt-1.5 text-sm font-medium text-ink-700">
                        {t('home.chooseMainAccountHint')}
                      </p>
                      <Link to="/money-accounts" className="btn-primary mt-3 inline-flex min-h-9 px-3 text-xs">
                        {t('home.chooseMainAccount')}
                      </Link>
                    </>
                  )
                }
                return (
                  <>
                    <p className="text-[12px] font-semibold uppercase tracking-wider text-ink-500">
                      {t('home.mainAccount')} · {main.name}
                    </p>
                    <p
                      className={`tnum mt-1.5 break-words font-display text-[28px] font-medium ${
                        main.balance < 0 ? 'text-danger' : 'text-ink-900'
                      }`}
                    >
                      {formatLkr(main.balance)}
                    </p>
                    <p className="mt-1 text-xs text-ink-500">
                      {main.hasOpeningBalance
                        ? t('home.mainAccountHint')
                        : t('home.cashMovementHint', { count: 1 })}
                    </p>
                  </>
                )
              })()}
              {cashBalance.excludedBeforeCount > 0 && (
                <p className="mt-1.5 rounded-lg bg-warning-soft px-2.5 py-2 text-xs font-medium text-warning">
                  {t('home.excludedBeforeOpening', {
                    count: cashBalance.excludedBeforeCount,
                    amount: formatLkr(cashBalance.excludedBeforeNet),
                  })}
                  {cashBalance.earliestExcludedDate && (
                    <>
                      {' '}
                      {t('home.excludedEarliestHint', {
                        date: cashBalance.earliestExcludedDate,
                      })}
                    </>
                  )}
                </p>
              )}
              {cashBalance.excludedFutureCount > 0 && (
                <p className="mt-1.5 rounded-lg bg-warning-soft px-2.5 py-2 text-xs font-medium text-warning">
                  {t('home.excludedFuture', {
                    count: cashBalance.excludedFutureCount,
                    amount: formatLkr(cashBalance.excludedFutureNet),
                  })}
                </p>
              )}
              {/* Per-account lines: the total is every account together, so
                  an expense on KE-0595 can look "not deducted" when another
                  account moved the other way. Each account is visible. */}
              {cashBalance.rows.length > 1 && (
                <ul className="mt-2 divide-y divide-line">
                  {cashBalance.rows.map((row) => (
                    <li
                      key={row.accountId}
                      className="flex min-h-9 items-center justify-between gap-3 py-1 text-[13px]"
                    >
                      <span className="min-w-0 truncate text-ink-700">{row.name}</span>
                      <span
                        className={`tnum shrink-0 font-semibold ${
                          row.balance < 0 ? 'text-danger' : 'text-ink-900'
                        }`}
                      >
                        {formatLkr(row.balance)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <Link
                to="/accounts"
                className="group mt-2 inline-flex min-h-10 items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25"
              >
                {t('nav.accounts')}
                <Icon
                  name="chevronRight"
                  className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5"
                  aria-hidden
                />
              </Link>
            </div>

            <div className="card-hero animate-fade-up stagger-2 p-4 sm:p-5">
              <p className="text-[12px] font-semibold uppercase tracking-wider text-on-primary/85">
                {t('home.businessProfit')}
              </p>
              <p
                className={`tnum mt-1.5 break-words font-display text-[28px] font-medium ${
                  split.businessProfit < 0 ? 'text-secondary-soft' : 'text-on-primary'
                }`}
              >
                {formatLkr(split.businessProfit)}
              </p>
              <p className="mt-1 text-xs text-on-primary/80">{t('home.businessProfitHint')}</p>
              <p className="tnum mt-2 text-[13px] text-on-primary/90">
                {t('home.profitDetail', {
                  earned: formatLkr(split.earned),
                  spent: formatLkr(split.spent),
                  borrowed: formatLkr(split.borrowed),
                })}
              </p>
              <p className="tnum mt-1 text-[13px] text-on-primary/75">
                {t('home.spentHint', {
                  running: formatLkr(split.runningExpenses),
                  repayments: formatLkr(split.repayments),
                })}
                {' · '}
                {t('home.periodCashLeft', { amount: formatLkr(split.cashLeft) })}
              </p>
            </div>

            <div className="card-interactive animate-fade-up stagger-3 p-4 sm:p-5 min-[480px]:col-span-2 xl:col-span-1">
              <p className="text-[12px] font-semibold uppercase tracking-wider text-ink-500">
                {t('home.moneyOwed')}
              </p>
              <p
                className={`tnum mt-1.5 break-words font-display text-[28px] font-medium ${
                  moneyOwed.total > 0 ? 'text-danger' : 'text-ink-900'
                }`}
              >
                {formatLkr(moneyOwed.total)}
              </p>
              <p className="mt-1 text-xs text-ink-500">{t('home.moneyOwedHint')}</p>
              <div className="mt-2 divide-y divide-line">
                <Link
                  to="/loans"
                  className="flex min-h-11 items-center justify-between gap-3 py-1.5 text-sm focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25"
                >
                  <span className="text-ink-700">{t('home.owedLoans')}</span>
                  <span className="tnum font-semibold text-ink-900">
                    {formatLkr(moneyOwed.loansRemaining)}
                  </span>
                </Link>
                <Link
                  to="/driver-account"
                  className="flex min-h-11 items-center justify-between gap-3 py-1.5 text-sm focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25"
                >
                  <span className="text-ink-700">{t('home.owedDriver')}</span>
                  <span className="tnum font-semibold text-ink-900">
                    {formatLkr(moneyOwed.driverNetWithDeposit)}
                  </span>
                </Link>
              </div>
              {moneyOwed.loansOverpaid > 0 && (
                <p className="mt-1 text-xs font-medium text-warning">
                  {t('home.owedOverpaid', {
                    amount: formatLkr(moneyOwed.loansOverpaid),
                  })}
                </p>
              )}
            </div>
          </section>

          {/* Needs attention (hidden when there is nothing). Phase 9:
              stored + automatic reminders join the Phase 5 lines — overdue
              red, upcoming amber, each clickable. The missing-days aggregate
              is hidden when yesterday is its only day, and old pending rent
              replaces its share of the pending aggregate, so nothing is
              counted twice. */}
          {attention.total +
            split.incompleteRepayments +
            storedAttention.length +
            autos.length >
            0 && (
            <section className="card animate-fade-up stagger-4 p-4 sm:p-5" aria-label={t('home.needsAttention')}>
              <h2 className="flex items-center gap-2 px-1 font-display text-xl font-medium text-ink-900">
                <Icon name="alert" className="h-5 w-5 text-warning" aria-hidden />
                {t('home.needsAttention')}
              </h2>
              <ul className="mt-2 divide-y divide-line">
                {missingYesterday.map((item) => {
                  const vehicle = vehicles.find((v) => v.id === item.vehicleId)
                  const whatsappUrl = whatsappReminderUrl(
                    vehicle?.driverPhone,
                    item.businessDate,
                  )
                  return (
                    <li key={item.id} className="py-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <AttentionLine
                            bare
                            icon="calendar"
                            tone="danger"
                            label={`${t('home.missingYesterday', {
                              date: formatBusinessDate(item.businessDate, locale),
                            })}${
                              vehicles.filter((v) => isVehicleActive(v)).length > 1
                                ? ` · ${plateById.get(item.vehicleId) ?? item.vehicleId}`
                                : ''
                            }`}
                            to={`/daily/add?date=${item.businessDate}&vehicleId=${encodeURIComponent(item.vehicleId)}`}
                          />
                        </div>
                        {whatsappUrl ? (
                          <a
                            href={whatsappUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="btn-secondary min-h-11 shrink-0"
                          >
                            <Icon name="bell" className="h-4 w-4" aria-hidden />
                            {t('home.remindWhatsApp')}
                          </a>
                        ) : profile.role === 'admin' ? (
                          <Link
                            to="/settings"
                            className="w-full px-3 pb-1 text-xs font-medium text-primary hover:underline focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25"
                          >
                            {t('home.driverPhoneMissing')}
                          </Link>
                        ) : (
                          <p className="w-full px-3 pb-1 text-xs text-ink-500">
                            {t('home.driverPhoneMissing')}
                          </p>
                        )}
                      </div>
                    </li>
                  )
                })}
                {loanAutos.map((item) => (
                  <AttentionLine
                    key={item.id}
                    icon="scale"
                    tone={item.severity === 'overdue' ? 'danger' : 'warning'}
                    label={t(
                      item.severity === 'overdue' ? 'home.loanOverdue' : 'home.loanDueSoon',
                      {
                        name: item.loanName,
                        amount: formatLkr(item.installmentLkr),
                        date: formatBusinessDate(item.dueDate, locale),
                      },
                    )}
                    to="/loans"
                  />
                ))}
                {storedAttention.map((item) => (
                  <AttentionLine
                    key={item.reminder.id}
                    icon="bell"
                    tone={item.evaluation.severity === 'overdue' ? 'danger' : 'warning'}
                    label={t('home.reminderLine', {
                      title: item.reminder.title,
                      when: reminderWhen(item),
                    })}
                    to="/reminders"
                  />
                ))}
                {oldPending.length > 0 && (
                  <AttentionLine
                    icon="coins"
                    tone="danger"
                    label={t('home.pendingOld', { count: oldPending.length })}
                    to="/daily?status=pending"
                  />
                )}
                {showMissingAggregate && (
                  <AttentionLine
                    icon="calendar"
                    label={t('home.missingThisMonth', { count: attention.missingThisMonth })}
                    to="/daily?status=missing"
                    onClick={(event) => {
                      event.preventDefault()
                      openMissingDays()
                    }}
                  />
                )}
                {oldPending.length === 0 && attention.pendingDays > 0 && (
                  <AttentionLine
                    icon="coins"
                    label={t('home.pendingDays', { count: attention.pendingDays })}
                    to="/daily?status=pending"
                  />
                )}
                {oldPending.length > 0 && pendingOther > 0 && (
                  <AttentionLine
                    icon="coins"
                    label={t('home.pendingOther', { count: pendingOther })}
                    to="/daily?status=pending"
                  />
                )}
                {attention.withoutProof > 0 && (
                  <AttentionLine
                    icon="receipt"
                    label={t('home.withoutProof', { count: attention.withoutProof })}
                    to={
                      attention.withoutProofLogs > 0
                        ? '/daily?proof=missing'
                        : '/accounts?proof=missing'
                    }
                  />
                )}
                {split.incompleteRepayments > 0 && (
                  <AttentionLine
                    icon="scale"
                    label={t('home.profitIncomplete', {
                      count: split.incompleteRepayments,
                    })}
                    to="/expenses?filter=needs-interest"
                  />
                )}
              </ul>
            </section>
          )}

          {/* 4. One chart: earned vs spent per day */}
          <Panel title={t('home.chartTitle')} subtitle={t('home.chartSubtitle')} className="stagger-5">
            {!chartHasMoney ? (
              <p className="flex h-52 items-center justify-center rounded-xl border border-dashed border-line-strong bg-subtle px-4 text-center text-sm text-ink-500">
                {t('dashboard.chartEmpty')}
              </p>
            ) : (
              <div className="h-64 w-full sm:h-80" role="img" aria-label={t('home.chartTitle')}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={series} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke={COLORS.grid} vertical={false} />
                    <XAxis
                      dataKey="date"
                      tickFormatter={(value) => shortDate(String(value))}
                      tick={{ fontSize: 11, fill: COLORS.axis }}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={28}
                    />
                    <YAxis
                      width={64}
                      tickFormatter={(value) => formatLkrCompact(Number(value))}
                      tick={{ fontSize: 11, fill: COLORS.axis }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip
                      formatter={(value) => formatLkr(Number(value))}
                      labelFormatter={(label) => formatBusinessDate(String(label), locale)}
                      contentStyle={TOOLTIP_STYLE}
                      cursor={{ fill: '#faf6f2' }}
                    />
                    <Legend
                      iconType="circle"
                      iconSize={8}
                      wrapperStyle={{ fontSize: 12, paddingTop: 8 }}
                    />
                    <Bar
                      dataKey="earned"
                      name={t('home.earned')}
                      fill={COLORS.earned}
                      radius={[5, 5, 0, 0]}
                      maxBarSize={18}
                      animationDuration={650}
                      animationEasing="ease-out"
                    />
                    <Bar
                      dataKey="spent"
                      name={t('home.spent')}
                      fill={COLORS.spent}
                      radius={[5, 5, 0, 0]}
                      maxBarSize={18}
                      animationDuration={750}
                      animationEasing="ease-out"
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Panel>

          {/* 5. Last 5 records */}
          <Panel title={t('home.lastRecords')} className="stagger-6">
            {records.length === 0 ? (
              <p className="text-sm text-ink-500">{t('home.noRecords')}</p>
            ) : (
              <ul className="divide-y divide-line">
                {records.map((record) => (
                  <li key={`${record.kind}-${record.id}`}>
                    <Link
                      to={
                        record.kind === 'log'
                          ? `/daily/${record.id}/edit`
                          : `/transactions/${record.id}/edit?returnTo=/`
                      }
                      className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-2 py-2.5 transition-colors duration-150 hover:bg-page focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25"
                    >
                      <span className="tnum w-28 shrink-0 text-sm text-ink-500">
                        {formatBusinessDate(record.businessDate, locale)}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-ink-900">
                        {record.kind === 'log'
                          ? `${t('home.dailyRent')} · ${plateById.get(record.vehicleId) ?? record.vehicleId}`
                          : record.category}
                      </span>
                      {record.kind === 'log' && <StatusBadge status={record.status} />}
                      {record.kind === 'txn' && record.financing && (
                        <Badge tone="warning">{t('common.borrowed')}</Badge>
                      )}
                      <span
                        className={`tnum text-[15px] font-semibold ${
                          record.amountLkr < 0 ? 'text-danger' : 'text-ink-900'
                        }`}
                      >
                        {formatLkr(record.amountLkr)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          {!hasAnyData && attention.total === 0 && autos.length === 0 && storedAttention.length === 0 && (
            <EmptyState title={t('common.noData')} hint={t('dashboard.preLedgerNote')} />
          )}

          {/* Kept from the owner's dashboard redesign: vehicle & driver totals. */}
          <Panel
            title={`${t('common.vehicle')} · ${t('common.driver')}`}
            subtitle={`${formatNumber(fleet.daysRecorded, 0)} ${t('common.days')}`}
            className="stagger-7"
          >
            <dl className="divide-y divide-line">
              <StatRow icon="route" label={t('dashboard.totalDistance')} value={formatKm(fleet.distanceKm)} />
              <StatRow icon="truck" label={t('dashboard.totalRent')} value={formatLkr(fleet.vehicleRent)} />
              <StatRow icon="fuel" label={t('dashboard.totalPetrol')} value={formatLiters(fleet.petrolLiters)} />
              <StatRow icon="fuel" label={t('dashboard.totalFuelCost')} value={formatLkr(fleet.fuelCost)} />
              <StatRow icon="driver" label={t('dashboard.totalDriverIncome')} value={formatLkr(fleet.driverIncome)} />
              <StatRow
                icon="coins"
                label={t('dashboard.totalRemain')}
                value={formatLkr(fleet.driverRemain)}
                valueClass={fleet.driverRemain < 0 ? 'text-danger' : 'text-success'}
              />
            </dl>
          </Panel>
        </div>
      )}
    </div>
  )
}
