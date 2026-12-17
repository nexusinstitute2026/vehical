import { useMemo, useState, type ReactNode } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { EmptyState, ErrorState, KpiCard, LoadingState, PageHeader } from '@/components/ui'
import { Icon } from '@/components/icons'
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
  income: '#059669',
  fuel: '#f59e0b',
  remain: '#0284c7',
  grid: '#ccfbf1',
  axis: '#5b7a72',
}

const CATEGORY_COLORS = ['#0d9488', '#f59e0b', '#0ea5e9', '#f43f5e', '#8b5cf6', '#84cc16', '#fb923c']

function ChartPanel({
  title,
  subtitle,
  actions,
  isEmpty,
  children,
}: {
  title: string
  subtitle?: string
  actions?: ReactNode
  isEmpty: boolean
  children: ReactNode
}) {
  const { t } = useI18n()
  return (
    <section className="card animate-pop overflow-hidden p-5 sm:p-6">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-extrabold tracking-tight text-teal-950"><span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full bg-gradient-to-br from-amber-400 to-rose-400" />{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
        </div>
        {actions}
      </div>
      {isEmpty ? (
        <p className="flex h-52 items-center justify-center rounded-3xl border-[3px] border-dashed border-teal-500/30 bg-teal-50/60 px-4 text-center text-sm font-bold text-teal-900/60">
          {t('dashboard.chartEmpty')}
        </p>
      ) : (
        children
      )}
    </section>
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
      className={`min-h-11 rounded-full px-4 text-xs font-extrabold transition focus:outline-none focus-visible:ring-4 focus-visible:ring-amber-300/70 active:scale-[0.97] ${
        metric === key
          ? 'bg-gradient-to-r from-teal-600 to-emerald-500 text-white shadow-lg shadow-emerald-600/30'
          : 'border-2 border-teal-600/15 bg-white text-teal-950/70 hover:border-teal-500/40 hover:bg-teal-50'
      }`}
    >
      {label}
    </button>
  )

  return (
    <div className="space-y-5">
      <PageHeader title={t('dashboard.title')} subtitle={t('dashboard.subtitle')} icon="dashboard" />

      <div className="card animate-pop space-y-1.5 p-4 sm:p-5">
        <DateRangeFilter value={filter} onChange={setFilter} idPrefix="dash-range" />
        <p className="px-1 text-xs text-slate-500">{t('dashboard.preLedgerNote')}</p>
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

          <section className="animate-pop relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-teal-700 via-emerald-600 to-sky-600 p-6 text-white shadow-2xl shadow-emerald-900/30 sm:p-8">
            <span aria-hidden className="absolute -right-14 -top-20 h-60 w-60 rounded-full bg-amber-300/35 blur-3xl" />
            <span aria-hidden className="absolute -bottom-24 left-1/3 h-56 w-56 rounded-full bg-sky-300/30 blur-3xl" />
            <div className="relative flex flex-wrap items-end justify-between gap-5">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.18em] text-teal-100">
                  <Icon name="scale" className="h-4 w-4" />
                  {t('dashboard.netBalance')}
                  <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] tracking-wide ring-1 ring-white/30">
                    KE0595
                  </span>
                </p>
                <p className="tnum mt-2 break-words text-4xl font-black leading-none tracking-tight sm:text-5xl">
                  {formatLkr(ledger.net)}
                </p>
                <p className="mt-2.5 text-sm font-bold text-teal-50/90">
                  {formatNumber(ledger.count, 0)} {t('ledger.transactions')} ·{' '}
                  {formatNumber(fleet.daysRecorded, 0)} {t('common.days')}
                </p>
              </div>
              <div className="flex flex-wrap gap-2.5">
                <span className="inline-flex items-center gap-2 rounded-full bg-emerald-400/90 px-4 py-2.5 text-sm font-black text-emerald-950 shadow-lg shadow-emerald-950/20">
                  <Icon name="wallet" className="h-4.5 w-4.5" />
                  {t('common.income')} · <span className="tnum">{formatLkr(ledger.income)}</span>
                </span>
                <span className="inline-flex items-center gap-2 rounded-full bg-rose-400/95 px-4 py-2.5 text-sm font-black text-white shadow-lg shadow-rose-950/20">
                  <Icon name="receipt" className="h-4.5 w-4.5" />
                  {t('common.expenses')} · <span className="tnum">{formatLkr(ledger.expenses)}</span>
                </span>
                <span className="inline-flex items-center gap-2 rounded-full bg-amber-300 px-4 py-2.5 text-sm font-black text-amber-950 shadow-lg shadow-amber-950/20">
                  <Icon name="route" className="h-4.5 w-4.5" />
                  <span className="tnum">{formatKm(fleet.distanceKm)}</span>
                </span>
              </div>
            </div>
          </section>

          <section
            aria-label={t('dashboard.title')}
            className="grid grid-cols-1 gap-3.5 min-[480px]:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5"
          >
            <KpiCard label={t('dashboard.totalIncome')} value={formatLkr(ledger.income)} tone="positive" icon="wallet" />
            <KpiCard label={t('dashboard.totalExpenses')} value={formatLkr(ledger.expenses)} tone="rose" icon="receipt" />
            <KpiCard
              label={t('dashboard.netBalance')}
              value={formatLkr(ledger.net)}
              tone={ledger.net < 0 ? 'negative' : 'teal'}
              icon="scale"
              hint={`${formatNumber(ledger.count, 0)} ${t('ledger.transactions')}`}
            />
            <KpiCard
              label={t('dashboard.totalDistance')}
              value={formatKm(fleet.distanceKm)}
              tone="sky"
              icon="route"
              hint={`${formatNumber(fleet.daysRecorded, 0)} ${t('common.days')}`}
            />
            <KpiCard label={t('dashboard.totalPetrol')} value={formatLiters(fleet.petrolLiters)} tone="amber" icon="fuel" />
            <KpiCard label={t('dashboard.totalDriverIncome')} value={formatLkr(fleet.driverIncome)} tone="violet" icon="driver" />
            <KpiCard label={t('dashboard.totalFuelCost')} value={formatLkr(fleet.fuelCost)} tone="amber" icon="fuel" />
            <KpiCard
              label={t('dashboard.totalRemain')}
              value={formatLkr(fleet.driverRemain)}
              tone={fleet.driverRemain < 0 ? 'negative' : 'positive'}
              icon="coins"
            />
            <KpiCard label={t('dashboard.totalRent')} value={formatLkr(fleet.vehicleRent)} tone="sky" icon="truck" />
          </section>

          <ChartPanel
            title={`${t('dashboard.trend')} — ${t(
              metric === 'income'
                ? 'dashboard.trendIncome'
                : metric === 'distance'
                  ? 'dashboard.trendDistance'
                  : 'dashboard.trendPetrol',
            )}`}
            subtitle={t('dashboard.trendSubtitle')}
            isEmpty={trendData.length === 0}
            actions={
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('dashboard.trend')}>
                {metricButton('income', t('dashboard.trendIncome'))}
                {metricButton('distance', t('dashboard.trendDistance'))}
                {metricButton('petrol', t('dashboard.trendPetrol'))}
              </div>
            }
          >
            <div
              className="h-60 w-full sm:h-72"
              role="img"
              aria-label={`${t('dashboard.trend')}: ${formatTrend(Number(trendData[trendData.length - 1]?.value ?? 0))}`}
            >
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={trendData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={COLORS.grid} vertical={false} />
                  <XAxis
                    dataKey="date"
                    tickFormatter={(value) => shortDate(String(value))}
                    tick={{ fontSize: 11, fill: COLORS.axis }}
                    tickLine={false}
                    axisLine={{ stroke: COLORS.grid }}
                    minTickGap={28}
                  />
                  <YAxis
                    width={52}
                    tickFormatter={(value) => formatTrendTick(Number(value))}
                    tick={{ fontSize: 11, fill: COLORS.axis }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    formatter={(value) => formatTrend(Number(value))}
                    labelFormatter={(label) => formatBusinessDate(String(label), locale)}
                    contentStyle={{ borderRadius: 16, border: '2px solid #ccfbf1', boxShadow: '0 16px 36px -16px rgba(4,80,64,.4)', fontSize: 12, fontWeight: 700 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="value"
                    name={t(
                      metric === 'income'
                        ? 'dashboard.trendIncome'
                        : metric === 'distance'
                          ? 'dashboard.trendDistance'
                          : 'dashboard.trendPetrol',
                    )}
                    stroke={COLORS.income}
                    strokeWidth={2.5}
                    dot={{ r: 3, fill: COLORS.income, strokeWidth: 0 }}
                    activeDot={{ r: 5 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </ChartPanel>

          <div className="grid gap-5 xl:grid-cols-2">
            <ChartPanel
              title={t('dashboard.dailyEconomics')}
              subtitle={t('dashboard.economicsSubtitle')}
              isEmpty={series.length === 0}
            >
              <div
                className="h-60 w-full sm:h-72"
                role="img"
                aria-label={t('dashboard.dailyEconomics')}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={series} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={COLORS.grid} vertical={false} />
                    <XAxis
                      dataKey="date"
                      tickFormatter={(value) => shortDate(String(value))}
                      tick={{ fontSize: 11, fill: COLORS.axis }}
                      tickLine={false}
                      axisLine={{ stroke: COLORS.grid }}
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
                      contentStyle={{ borderRadius: 16, border: '2px solid #ccfbf1', boxShadow: '0 16px 36px -16px rgba(4,80,64,.4)', fontSize: 12, fontWeight: 700 }}
                      cursor={{ fill: 'rgba(245, 158, 11, 0.12)' }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="driverIncome" name={t('common.driverIncome')} fill={COLORS.income} radius={[7, 7, 0, 0]} />
                    <Bar dataKey="fuelCost" name={t('common.fuelCost')} fill={COLORS.fuel} radius={[7, 7, 0, 0]} />
                    <Bar dataKey="driverRemain" name={t('common.driverRemain')} fill={COLORS.remain} radius={[7, 7, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>

            <ChartPanel
              title={t('dashboard.expenseBreakdown')}
              subtitle={t('dashboard.expenseSubtitle')}
              isEmpty={categories.length === 0}
            >
              <div
                className="h-60 w-full sm:h-72"
                role="img"
                aria-label={t('dashboard.expenseBreakdown')}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={categories}
                    layout="vertical"
                    margin={{ top: 4, right: 24, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={COLORS.grid} horizontal={false} />
                    <XAxis
                      type="number"
                      tickFormatter={(value) => formatLkrCompact(Number(value)).replace('LKR ', '')}
                      tick={{ fontSize: 11, fill: COLORS.axis }}
                      tickLine={false}
                      axisLine={{ stroke: COLORS.grid }}
                    />
                    <YAxis
                      type="category"
                      dataKey="category"
                      width={104}
                      tick={{ fontSize: 11, fill: '#134e4a', fontWeight: 700 }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(value) => {
                        const text = String(value)
                        return text.length > 15 ? `${text.slice(0, 14)}…` : text
                      }}
                    />
                    <Tooltip
                      formatter={(value) => formatLkr(Number(value))}
                      contentStyle={{ borderRadius: 16, border: '2px solid #ccfbf1', boxShadow: '0 16px 36px -16px rgba(4,80,64,.4)', fontSize: 12, fontWeight: 700 }}
                      cursor={{ fill: 'rgba(245, 158, 11, 0.12)' }}
                    />
                    <Bar dataKey="amount" name={t('common.expenses')} radius={[0, 6, 6, 0]} barSize={22}>
                      {categories.map((entry, index) => (
                        <Cell
                          key={entry.category}
                          fill={CATEGORY_COLORS[index % CATEGORY_COLORS.length]}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>
          </div>

          <section className="card overflow-hidden">
            <div className="border-b border-teal-900/5 bg-gradient-to-r from-teal-50/90 via-white to-amber-50/90 px-5 py-4">
              <h2 className="text-base font-extrabold tracking-tight text-teal-950">{t('dashboard.expenseBreakdown')}</h2>
              <p className="mt-0.5 text-xs text-slate-500">{t('dashboard.preLedgerNote')}</p>
            </div>
            {categories.length === 0 ? (
              <p className="p-4 text-sm text-slate-500">{t('dashboard.chartEmpty')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px]">
                  <thead className="border-b border-teal-900/5">
                    <tr>
                      <th className="th">{t('common.category')}</th>
                      <th className="th text-right">{t('common.amount')}</th>
                      <th className="th text-right">{t('common.share')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {categories.map((row) => (
                      <tr key={row.category} className="border-b border-zinc-50 last:border-0">
                        <td className="td font-medium text-teal-950">{row.category}</td>
                        <td className="td tnum text-right">{formatLkr(row.amount)}</td>
                        <td className="td tnum text-right text-slate-500">
                          {ledger.expenses > 0
                            ? `${formatNumber((row.amount / ledger.expenses) * 100, 1)}%`
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
