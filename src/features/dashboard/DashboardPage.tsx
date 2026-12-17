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
  income: '#0f766e',
  fuel: '#d97706',
  remain: '#dc2626',
  grid: '#e4e4e7',
  axis: '#71717a',
}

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
    <section className="card p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-zinc-900">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-zinc-500">{subtitle}</p>}
        </div>
        {actions}
      </div>
      {isEmpty ? (
        <p className="flex h-52 items-center justify-center rounded-xl border border-dashed border-zinc-200 px-4 text-center text-sm text-zinc-500">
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
      className={`min-h-9 rounded-full px-3 text-xs font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600/40 ${
        metric === key
          ? 'bg-brand-700 text-white'
          : 'border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50'
      }`}
    >
      {label}
    </button>
  )

  return (
    <div className="space-y-5">
      <PageHeader title={t('dashboard.title')} subtitle={t('dashboard.subtitle')} />

      <div className="card space-y-1 p-3 sm:p-4">
        <DateRangeFilter value={filter} onChange={setFilter} idPrefix="dash-range" />
        <p className="px-1 text-xs text-zinc-500">{t('dashboard.preLedgerNote')}</p>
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

          <section
            aria-label={t('dashboard.title')}
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5"
          >
            <KpiCard label={t('dashboard.totalIncome')} value={formatLkr(ledger.income)} tone="positive" />
            <KpiCard label={t('dashboard.totalExpenses')} value={formatLkr(ledger.expenses)} />
            <KpiCard
              label={t('dashboard.netBalance')}
              value={formatLkr(ledger.net)}
              tone={ledger.net < 0 ? 'negative' : 'default'}
              hint={`${formatNumber(ledger.count, 0)} ${t('ledger.transactions')}`}
            />
            <KpiCard
              label={t('dashboard.totalDistance')}
              value={formatKm(fleet.distanceKm)}
              hint={`${formatNumber(fleet.daysRecorded, 0)} ${t('common.days')}`}
            />
            <KpiCard label={t('dashboard.totalPetrol')} value={formatLiters(fleet.petrolLiters)} />
            <KpiCard label={t('dashboard.totalDriverIncome')} value={formatLkr(fleet.driverIncome)} />
            <KpiCard label={t('dashboard.totalFuelCost')} value={formatLkr(fleet.fuelCost)} />
            <KpiCard
              label={t('dashboard.totalRemain')}
              value={formatLkr(fleet.driverRemain)}
              tone={fleet.driverRemain < 0 ? 'negative' : 'default'}
            />
            <KpiCard label={t('dashboard.totalRent')} value={formatLkr(fleet.vehicleRent)} />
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
                    contentStyle={{ borderRadius: 12, borderColor: COLORS.grid, fontSize: 12 }}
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
                      contentStyle={{ borderRadius: 12, borderColor: COLORS.grid, fontSize: 12 }}
                      cursor={{ fill: 'rgba(15, 118, 110, 0.06)' }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="driverIncome" name={t('common.driverIncome')} fill={COLORS.income} radius={[4, 4, 0, 0]} />
                    <Bar dataKey="fuelCost" name={t('common.fuelCost')} fill={COLORS.fuel} radius={[4, 4, 0, 0]} />
                    <Bar dataKey="driverRemain" name={t('common.driverRemain')} fill={COLORS.remain} radius={[4, 4, 0, 0]} />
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
                      tick={{ fontSize: 11, fill: '#3f3f46' }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(value) => {
                        const text = String(value)
                        return text.length > 15 ? `${text.slice(0, 14)}…` : text
                      }}
                    />
                    <Tooltip
                      formatter={(value) => formatLkr(Number(value))}
                      contentStyle={{ borderRadius: 12, borderColor: COLORS.grid, fontSize: 12 }}
                      cursor={{ fill: 'rgba(15, 118, 110, 0.06)' }}
                    />
                    <Bar dataKey="amount" name={t('common.expenses')} radius={[0, 6, 6, 0]} barSize={22}>
                      {categories.map((entry, index) => (
                        <Cell
                          key={entry.category}
                          fill={index === 0 ? COLORS.income : '#5eead4'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>
          </div>

          <section className="card overflow-hidden">
            <div className="border-b border-zinc-100 px-4 py-3">
              <h2 className="text-sm font-semibold text-zinc-900">{t('dashboard.expenseBreakdown')}</h2>
              <p className="mt-0.5 text-xs text-zinc-500">{t('dashboard.preLedgerNote')}</p>
            </div>
            {categories.length === 0 ? (
              <p className="p-4 text-sm text-zinc-500">{t('dashboard.chartEmpty')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px]">
                  <thead className="border-b border-zinc-100">
                    <tr>
                      <th className="th">{t('common.category')}</th>
                      <th className="th text-right">{t('common.amount')}</th>
                      <th className="th text-right">{t('common.share')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {categories.map((row) => (
                      <tr key={row.category} className="border-b border-zinc-50 last:border-0">
                        <td className="td font-medium text-zinc-900">{row.category}</td>
                        <td className="td tnum text-right">{formatLkr(row.amount)}</td>
                        <td className="td tnum text-right text-zinc-500">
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
