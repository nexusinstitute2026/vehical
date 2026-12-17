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
  income: '#0F766E',
  fuel: '#475467',
  remain: '#2E90FA',
  grid: '#EAECF0',
  axis: '#667085',
}

const CATEGORY_COLORS = ['#0F766E', '#475467', '#2E90FA', '#98A2B3', '#B54708']

const TOOLTIP_STYLE = {
  borderRadius: 8,
  border: '1px solid #E4E7EC',
  boxShadow: '0 4px 12px rgb(16 24 40 / 0.08)',
  fontSize: 12,
  color: '#101828',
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
    <section className="card overflow-hidden p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-semibold  text-ink-900"><span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full   " />{title}</h2>
          {subtitle && <p className="mt-0.5 text-sm text-ink-500">{subtitle}</p>}
        </div>
        {actions}
      </div>
      {isEmpty ? (
        <p className="flex h-52 items-center justify-center rounded-lg border border-dashed border-line-strong bg-subtle px-4 text-center text-sm text-ink-500">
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
      className={`min-h-9 rounded-md px-3 text-[13px] font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 ${
        metric === key ? 'bg-white text-ink-900 shadow-sm' : 'text-ink-500 hover:text-ink-900'
      }`}
    >
      {label}
    </button>
  )

  return (
    <div className="space-y-5">
      <PageHeader title={t('dashboard.title')} subtitle={t('dashboard.subtitle')} icon="dashboard" />

      <div className="card space-y-2 p-4 sm:p-5">
        <DateRangeFilter value={filter} onChange={setFilter} idPrefix="dash-range" />
        <p className="text-xs text-ink-500">{t('dashboard.preLedgerNote')}</p>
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

          <section className="card p-4 sm:p-6">
            <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-[1.5fr_1fr_1fr_1fr] xl:gap-0">
              <div className="xl:pr-6">
                <p className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-ink-500">
                  {t('dashboard.netBalance')}
                  <span className="rounded-md border border-line bg-subtle px-2 py-0.5 text-xs font-medium text-ink-700">
                    KE0595
                  </span>
                </p>
                <p
                  className={`tnum mt-1.5 break-words text-[32px] font-semibold leading-snug ${
                    ledger.net < 0 ? 'text-danger' : 'text-success'
                  }`}
                >
                  {formatLkr(ledger.net)}
                </p>
                <p className="mt-1 text-sm text-ink-500">
                  {formatNumber(ledger.count, 0)} {t('ledger.transactions')} ·{' '}
                  {formatNumber(fleet.daysRecorded, 0)} {t('common.days')}
                </p>
              </div>
              <div className="border-t border-line pt-4 sm:border-t-0 sm:pt-0 xl:border-l xl:px-6">
                <p className="flex items-center gap-1.5 text-[13px] font-medium text-ink-500">
                  <Icon name="wallet" className="h-4 w-4 text-ink-400" />
                  {t('common.income')}
                </p>
                <p className="tnum mt-1.5 break-words text-2xl font-semibold leading-snug text-success">
                  {formatLkr(ledger.income)}
                </p>
              </div>
              <div className="border-t border-line pt-4 sm:border-t-0 sm:pt-0 xl:border-l xl:px-6">
                <p className="flex items-center gap-1.5 text-[13px] font-medium text-ink-500">
                  <Icon name="receipt" className="h-4 w-4 text-ink-400" />
                  {t('common.expenses')}
                </p>
                <p className="tnum mt-1.5 break-words text-2xl font-semibold leading-snug text-danger">
                  {formatLkr(ledger.expenses)}
                </p>
              </div>
              <div className="border-t border-line pt-4 sm:border-t-0 sm:pt-0 xl:border-l xl:pl-6">
                <p className="flex items-center gap-1.5 text-[13px] font-medium text-ink-500">
                  <Icon name="route" className="h-4 w-4 text-ink-400" />
                  {t('dashboard.totalDistance')}
                </p>
                <p className="tnum mt-1.5 break-words text-2xl font-semibold leading-snug text-ink-900">
                  {formatKm(fleet.distanceKm)}
                </p>
              </div>
            </div>
          </section>

          <section
            aria-label={t('dashboard.title')}
            className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5"
          >
            <KpiCard label={t('dashboard.totalIncome')} value={formatLkr(ledger.income)} icon="wallet" />
            <KpiCard label={t('dashboard.totalExpenses')} value={formatLkr(ledger.expenses)} icon="receipt" />
            <KpiCard
              label={t('dashboard.netBalance')}
              value={formatLkr(ledger.net)}
              tone={ledger.net < 0 ? 'negative' : 'positive'}
              icon="scale"
              hint={`${formatNumber(ledger.count, 0)} ${t('ledger.transactions')}`}
            />
            <KpiCard
              label={t('dashboard.totalDistance')}
              value={formatKm(fleet.distanceKm)}
             
              icon="route"
              hint={`${formatNumber(fleet.daysRecorded, 0)} ${t('common.days')}`}
            />
            <KpiCard label={t('dashboard.totalPetrol')} value={formatLiters(fleet.petrolLiters)} icon="fuel" />
            <KpiCard label={t('dashboard.totalDriverIncome')} value={formatLkr(fleet.driverIncome)} icon="driver" />
            <KpiCard label={t('dashboard.totalFuelCost')} value={formatLkr(fleet.fuelCost)} icon="fuel" />
            <KpiCard
              label={t('dashboard.totalRemain')}
              value={formatLkr(fleet.driverRemain)}
              tone={fleet.driverRemain < 0 ? 'negative' : 'positive'}
              icon="coins"
            />
            <KpiCard label={t('dashboard.totalRent')} value={formatLkr(fleet.vehicleRent)} icon="truck" />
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
              <div className="flex flex-wrap gap-0.5 rounded-lg bg-subtle p-0.5 ring-1 ring-line" role="group" aria-label={t('dashboard.trend')}>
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
                    contentStyle={TOOLTIP_STYLE}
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
                    strokeWidth={2}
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
                      contentStyle={TOOLTIP_STYLE}
                      cursor={{ fill: '#F9FAFB' }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="driverIncome" name={t('common.driverIncome')} fill={COLORS.income} radius={[3, 3, 0, 0]} />
                    <Bar dataKey="fuelCost" name={t('common.fuelCost')} fill={COLORS.fuel} radius={[3, 3, 0, 0]} />
                    <Bar dataKey="driverRemain" name={t('common.driverRemain')} fill={COLORS.remain} radius={[3, 3, 0, 0]} />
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
                      tick={{ fontSize: 11, fill: '#475467' }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(value) => {
                        const text = String(value)
                        return text.length > 15 ? `${text.slice(0, 14)}…` : text
                      }}
                    />
                    <Tooltip
                      formatter={(value) => formatLkr(Number(value))}
                      contentStyle={TOOLTIP_STYLE}
                      cursor={{ fill: '#F9FAFB' }}
                    />
                    <Bar dataKey="amount" name={t('common.expenses')} radius={[0, 3, 3, 0]} barSize={22}>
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
            <div className="border-b border-line   via-white  px-5 py-4">
              <h2 className="text-base font-semibold  text-ink-900">{t('dashboard.expenseBreakdown')}</h2>
              <p className="mt-0.5 text-xs text-ink-500">{t('dashboard.preLedgerNote')}</p>
            </div>
            {categories.length === 0 ? (
              <p className="p-4 text-sm text-ink-500">{t('dashboard.chartEmpty')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px]">
                  <thead>
                    <tr>
                      <th className="th">{t('common.category')}</th>
                      <th className="th text-right">{t('common.amount')}</th>
                      <th className="th text-right">{t('common.share')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {categories.map((row) => (
                      <tr key={row.category}>
                        <td className="td font-medium text-ink-900">{row.category}</td>
                        <td className="td tnum text-right">{formatLkr(row.amount)}</td>
                        <td className="td tnum text-right text-ink-500">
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
