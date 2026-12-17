import { useId, useMemo, useState, type ReactNode } from 'react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { EmptyState, ErrorState, LoadingState, PageHeader } from '@/components/ui'
import { Icon, type IconName } from '@/components/icons'
import { DateRangeFilter } from '@/components/DateRangeFilter'
import { ALL_TIME_FILTER, type DateFilterValue } from '@/components/dateFilter'
import { errorMessageKey } from '@/components/errorMessage'
import { useAsyncData } from '@/hooks/useAsync'
import { dailySeries, expenseByCategory, summarizeLedger, vehicleTotals } from '@/domain/ledger'
import { formatKm, formatLiters, formatLkr, formatLkrCompact, formatNumber } from '@/lib/format'
import { formatBusinessDate } from '@/lib/dates'
import { useI18n } from '@/lib/i18n'
import { listLedgerTransactions } from '@/services/transactions'
import { listVehicleLogs } from '@/services/vehicleLogs'
import type { Transaction, VehicleLog } from '@/types/models'

type TrendMetric = 'income' | 'distance' | 'petrol'

const EMPTY_TXNS: Transaction[] = []
const EMPTY_LOGS: VehicleLog[] = []

const COLORS = {
  income: '#0F766E',
  expense: '#E5484D',
  fuel: '#F59E0B',
  remain: '#3B82F6',
  grid: '#EEF0F4',
  axis: '#667085',
}

const TREND_COLORS: Record<TrendMetric, string> = {
  income: '#0F766E',
  distance: '#3B82F6',
  petrol: '#F59E0B',
}

const CATEGORY_COLORS = ['#0F766E', '#3B82F6', '#F59E0B', '#E5484D', '#8B5CF6', '#98A2B3']

const TOOLTIP_STYLE = {
  borderRadius: 10,
  border: '1px solid #E4E7EC',
  boxShadow: '0 8px 24px rgb(16 24 40 / 0.10)',
  fontSize: 12,
  color: '#101828',
}

const PANEL =
  'min-w-0 rounded-2xl border border-line bg-white p-5 shadow-[0_1px_3px_rgb(16_24_40/0.04),0_8px_24px_-16px_rgb(16_24_40/0.12)] sm:p-6'

function ChartPanel({
  title,
  subtitle,
  actions,
  isEmpty,
  className = '',
  children,
}: {
  title: string
  subtitle?: string
  actions?: ReactNode
  isEmpty: boolean
  className?: string
  children: ReactNode
}) {
  const { t } = useI18n()
  return (
    <section className={`${PANEL} ${className}`}>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-ink-900">{title}</h2>
          {subtitle && <p className="mt-0.5 text-[13px] text-ink-500">{subtitle}</p>}
        </div>
        {actions}
      </div>
      {isEmpty ? (
        <p className="flex h-52 items-center justify-center rounded-xl border border-dashed border-line-strong bg-subtle px-4 text-center text-sm text-ink-500">
          {t('dashboard.chartEmpty')}
        </p>
      ) : (
        children
      )}
    </section>
  )
}

function Sparkline({ values, color }: { values: number[]; color: string }) {
  const id = useId()
  if (values.length < 2) return <div className="h-12" />
  const max = Math.max(...values, 1)
  const points = values.map(
    (value, index) => `${(index / (values.length - 1)) * 100},${38 - (value / max) * 34}`,
  )
  const line = `M${points.join(' L')}`
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-12 w-full" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.2} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={`${line} L100,40 L0,40 Z`} fill={`url(#${id})`} />
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

function MoneyCard({
  label,
  value,
  icon,
  color,
  iconClass,
  values,
}: {
  label: string
  value: number
  icon: IconName
  color: string
  iconClass: string
  values: number[]
}) {
  return (
    <div className={`${PANEL} flex flex-col`}>
      <div className="flex items-center gap-3">
        <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${iconClass}`} aria-hidden>
          <Icon name={icon} className="h-5 w-5" />
        </span>
        <p className="text-[13px] font-medium text-ink-500">{label}</p>
      </div>
      <p className="tnum mt-4 break-words text-[26px] font-semibold leading-tight text-ink-900">
        {formatLkr(value)}
      </p>
      <div className="mt-auto pt-3">
        <Sparkline values={values} color={color} />
      </div>
    </div>
  )
}

function StatRow({
  icon,
  iconClass,
  label,
  value,
  valueClass = 'text-ink-900',
}: {
  icon: IconName
  iconClass: string
  label: string
  value: string
  valueClass?: string
}) {
  return (
    <div className="flex items-center gap-3 py-3">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${iconClass}`} aria-hidden>
        <Icon name={icon} className="h-[18px] w-[18px]" />
      </span>
      <dt className="min-w-0 flex-1 text-[13px] text-ink-500">{label}</dt>
      <dd className={`tnum text-right text-sm font-semibold ${valueClass}`}>{value}</dd>
    </div>
  )
}

export function DashboardPage() {
  const { t, locale } = useI18n()
  const [filter, setFilter] = useState<DateFilterValue>(ALL_TIME_FILTER)
  const [metric, setMetric] = useState<TrendMetric>('income')

  const range = filter.range
  const query = useAsyncData(async () => {
    const [transactions, logs] = await Promise.all([
      listLedgerTransactions(range),
      listVehicleLogs(range),
    ])
    return { transactions, logs }
  }, [range.from, range.to])

  const transactions = query.data?.transactions ?? EMPTY_TXNS
  const logs = query.data?.logs ?? EMPTY_LOGS

  const ledger = useMemo(() => summarizeLedger(transactions), [transactions])
  const fleet = useMemo(() => vehicleTotals(logs), [logs])
  const series = useMemo(
    () => dailySeries(logs, transactions, range),
    // range is recreated each render; its fields are the real inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [logs, transactions, range.from, range.to],
  )
  const categories = useMemo(() => expenseByCategory(transactions), [transactions])

  const trendData = useMemo(
    () =>
      series.map((point) => ({
        date: point.date,
        value:
          metric === 'income'
            ? point.income
            : metric === 'distance'
              ? point.distanceKm
              : point.petrolLiters,
      })),
    [series, metric],
  )

  const formatTrend = (value: number) =>
    metric === 'income'
      ? formatLkr(value)
      : metric === 'distance'
        ? formatKm(value)
        : formatLiters(value)

  const formatTrendTick = (value: number) =>
    metric === 'income'
      ? formatLkrCompact(value)
      : metric === 'distance'
        ? formatNumber(value, 0)
        : formatNumber(value, 1)

  const shortDate = (value: string) =>
    formatBusinessDate(value, locale, { day: '2-digit', month: 'short' })

  const hasAnyData = transactions.length > 0 || logs.length > 0

  const metricButton = (key: TrendMetric, label: string) => (
    <button
      key={key}
      type="button"
      aria-pressed={metric === key}
      onClick={() => setMetric(key)}
      className={`min-h-9 rounded-lg px-3 text-[13px] font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 ${
        metric === key ? 'bg-white text-ink-900 shadow-sm' : 'text-ink-500 hover:text-ink-900'
      }`}
    >
      {label}
    </button>
  )

  return (
    <div className="space-y-5">
      <PageHeader title={t('dashboard.title')} subtitle={t('dashboard.subtitle')} />

      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <DateRangeFilter
          value={filter}
          onChange={setFilter}
          idPrefix="dash-range"
          className="min-w-0 max-w-full"
        />
        <p className="text-xs text-ink-500 sm:pt-4">{t('dashboard.preLedgerNote')}</p>
      </div>

      {query.loading && !query.data ? (
        <LoadingState />
      ) : query.error && !query.data ? (
        <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
      ) : !hasAnyData ? (
        <EmptyState title={t('common.noData')} hint={t('dashboard.preLedgerNote')} />
      ) : (
        <div
          className={`space-y-5 transition-opacity ${query.loading ? 'opacity-60' : ''}`}
          aria-busy={query.loading}
        >
          {query.error && (
            <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
          )}

          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-[1.25fr_1fr_1fr]">
            <section className="relative min-w-0 overflow-hidden rounded-2xl bg-linear-to-br from-[#0B1220] via-[#0C2B33] to-[#0F5E58] p-6 text-white shadow-[0_16px_32px_-16px_rgb(11_18_32/0.55)] md:col-span-2 xl:col-span-1">
              <span aria-hidden className="absolute -right-16 -top-16 h-48 w-48 rounded-full border border-white/10" />
              <span aria-hidden className="absolute -right-6 -top-24 h-48 w-48 rounded-full border border-white/10" />
              <div className="relative flex h-full flex-col">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[13px] font-medium text-white/70">{t('dashboard.netBalance')}</p>
                  <span className="rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium text-white/85">
                    KE0595
                  </span>
                </div>
                <p
                  className={`tnum mt-4 break-words text-[32px] font-semibold leading-tight ${
                    ledger.net < 0 ? 'text-[#FDA29B]' : 'text-white'
                  }`}
                >
                  {formatLkr(ledger.net)}
                </p>
                <div className="mt-auto pt-6">
                  <div className="flex h-2 overflow-hidden rounded-full bg-white/10" aria-hidden>
                    {ledger.income + ledger.expenses > 0 && (
                      <>
                        <span
                          className="bg-[#2DD4BF]"
                          style={{ width: `${(ledger.income / (ledger.income + ledger.expenses)) * 100}%` }}
                        />
                        <span className="flex-1 bg-[#F97066]" />
                      </>
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-white/70">
                    <span className="flex items-center gap-3">
                      <span className="flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-[#2DD4BF]" aria-hidden />
                        {t('common.income')}
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-[#F97066]" aria-hidden />
                        {t('common.expenses')}
                      </span>
                    </span>
                    <span>
                      {formatNumber(ledger.count, 0)} {t('ledger.transactions')}
                    </span>
                  </div>
                </div>
              </div>
            </section>

            <MoneyCard
              label={t('dashboard.totalIncome')}
              value={ledger.income}
              icon="wallet"
              color={COLORS.income}
              iconClass="bg-success-soft text-success"
              values={series.map((point) => point.income)}
            />
            <MoneyCard
              label={t('dashboard.totalExpenses')}
              value={ledger.expenses}
              icon="receipt"
              color={COLORS.expense}
              iconClass="bg-danger-soft text-danger"
              values={series.map((point) => point.expenses)}
            />
          </div>

          <div className="grid gap-5 xl:grid-cols-3">
            <ChartPanel
              className="xl:col-span-2"
              title={t('dashboard.trend')}
              subtitle={t('dashboard.trendSubtitle')}
              isEmpty={trendData.length === 0}
              actions={
                <div className="flex flex-wrap gap-0.5 rounded-xl bg-subtle p-1 ring-1 ring-line" role="group" aria-label={t('dashboard.trend')}>
                  {metricButton('income', t('dashboard.trendIncome'))}
                  {metricButton('distance', t('dashboard.trendDistance'))}
                  {metricButton('petrol', t('dashboard.trendPetrol'))}
                </div>
              }
            >
              <div
                className="h-64 w-full sm:h-80"
                role="img"
                aria-label={`${t('dashboard.trend')}: ${formatTrend(Number(trendData[trendData.length - 1]?.value ?? 0))}`}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trendData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="dash-trend-fill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={TREND_COLORS[metric]} stopOpacity={0.22} />
                        <stop offset="100%" stopColor={TREND_COLORS[metric]} stopOpacity={0} />
                      </linearGradient>
                    </defs>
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
                      tickFormatter={(value) => formatTrendTick(Number(value))}
                      tick={{ fontSize: 11, fill: COLORS.axis }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip
                      formatter={(value) => formatTrend(Number(value))}
                      labelFormatter={(label) => formatBusinessDate(String(label), locale)}
                      contentStyle={TOOLTIP_STYLE}
                    />
                    <Area
                      type="monotone"
                      dataKey="value"
                      name={t(
                        metric === 'income'
                          ? 'dashboard.trendIncome'
                          : metric === 'distance'
                            ? 'dashboard.trendDistance'
                            : 'dashboard.trendPetrol',
                      )}
                      stroke={TREND_COLORS[metric]}
                      strokeWidth={2.5}
                      fill="url(#dash-trend-fill)"
                      activeDot={{ r: 5 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>

            <ChartPanel
              title={t('dashboard.expenseBreakdown')}
              subtitle={t('dashboard.expenseSubtitle')}
              isEmpty={categories.length === 0}
            >
              <div className="relative h-48" role="img" aria-label={t('dashboard.expenseBreakdown')}>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={categories}
                      dataKey="amount"
                      nameKey="category"
                      innerRadius="68%"
                      outerRadius="100%"
                      paddingAngle={categories.length > 1 ? 2 : 0}
                      stroke="none"
                    >
                      {categories.map((entry, index) => (
                        <Cell key={entry.category} fill={CATEGORY_COLORS[index % CATEGORY_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(value) => formatLkr(Number(value))} contentStyle={TOOLTIP_STYLE} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-xs text-ink-500">{t('ledger.total')}</span>
                  <span className="tnum text-base font-semibold text-ink-900">
                    {formatLkrCompact(ledger.expenses)}
                  </span>
                </div>
              </div>
              <ul className="mt-5 space-y-3">
                {categories.map((row, index) => (
                  <li key={row.category} className="flex items-center gap-2.5 text-[13px]">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: CATEGORY_COLORS[index % CATEGORY_COLORS.length] }}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 truncate text-ink-700" title={row.category}>
                      {row.category}
                    </span>
                    <span className="tnum font-medium text-ink-900">{formatLkr(row.amount)}</span>
                    <span className="tnum w-12 text-right text-ink-500">
                      {ledger.expenses > 0
                        ? `${formatNumber((row.amount / ledger.expenses) * 100, 1)}%`
                        : '—'}
                    </span>
                  </li>
                ))}
              </ul>
            </ChartPanel>
          </div>

          <div className="grid gap-5 xl:grid-cols-3">
            <ChartPanel
              className="xl:col-span-2"
              title={t('dashboard.dailyEconomics')}
              subtitle={t('dashboard.economicsSubtitle')}
              isEmpty={series.length === 0}
            >
              <div
                className="h-64 w-full sm:h-80"
                role="img"
                aria-label={t('dashboard.dailyEconomics')}
              >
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
                      width={56}
                      tickFormatter={(value) => formatLkrCompact(Number(value)).replace('LKR ', '')}
                      tick={{ fontSize: 11, fill: COLORS.axis }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip
                      formatter={(value) => formatLkr(Number(value))}
                      labelFormatter={(label) => formatBusinessDate(String(label), locale)}
                      contentStyle={TOOLTIP_STYLE}
                      cursor={{ fill: '#F5F7FA' }}
                    />
                    <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, paddingTop: 8 }} />
                    <Bar dataKey="driverIncome" name={t('common.driverIncome')} fill={COLORS.income} radius={[5, 5, 0, 0]} maxBarSize={18} />
                    <Bar dataKey="fuelCost" name={t('common.fuelCost')} fill={COLORS.fuel} radius={[5, 5, 0, 0]} maxBarSize={18} />
                    <Bar dataKey="driverRemain" name={t('common.driverRemain')} fill={COLORS.remain} radius={[5, 5, 0, 0]} maxBarSize={18} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>

            <section className={PANEL}>
              <h2 className="text-base font-semibold text-ink-900">
                {t('common.vehicle')} · {t('common.driver')}
              </h2>
              <p className="mt-0.5 text-[13px] text-ink-500">
                {formatNumber(fleet.daysRecorded, 0)} {t('common.days')}
              </p>
              <dl className="mt-3 divide-y divide-line">
                <StatRow icon="route" iconClass="bg-info-soft text-info" label={t('dashboard.totalDistance')} value={formatKm(fleet.distanceKm)} />
                <StatRow icon="truck" iconClass="bg-brand-50 text-brand-600" label={t('dashboard.totalRent')} value={formatLkr(fleet.vehicleRent)} />
                <StatRow icon="fuel" iconClass="bg-warning-soft text-warning" label={t('dashboard.totalPetrol')} value={formatLiters(fleet.petrolLiters)} />
                <StatRow icon="fuel" iconClass="bg-warning-soft text-warning" label={t('dashboard.totalFuelCost')} value={formatLkr(fleet.fuelCost)} />
                <StatRow icon="driver" iconClass="bg-[#F4F3FF] text-[#6941C6]" label={t('dashboard.totalDriverIncome')} value={formatLkr(fleet.driverIncome)} />
                <StatRow
                  icon="coins"
                  iconClass={fleet.driverRemain < 0 ? 'bg-danger-soft text-danger' : 'bg-success-soft text-success'}
                  label={t('dashboard.totalRemain')}
                  value={formatLkr(fleet.driverRemain)}
                  valueClass={fleet.driverRemain < 0 ? 'text-danger' : 'text-success'}
                />
              </dl>
            </section>
          </div>
        </div>
      )}
    </div>
  )
}
