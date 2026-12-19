import { useMemo, useState } from 'react'
import { useProfile } from '@/app/authContext'
import { EmptyState, ErrorState, KpiCard, LoadingState, PageHeader } from '@/components/ui'
import { MonthSelector } from '@/components/MonthSelector'
import { usePeriod } from '@/app/periodContext'
import { Icon } from '@/components/icons'
import { StatusBadge } from '@/components/StatusBadge'
import { errorMessageKey } from '@/components/errorMessage'
import { useAsyncData } from '@/hooks/useAsync'
import { vehicleTotals } from '@/domain/ledger'
import { formatBusinessDate, todayBusinessDate } from '@/lib/dates'
import { formatKm, formatLiters, formatLkr, formatNumber } from '@/lib/format'
import { useI18n } from '@/lib/i18n'
import { listVehicles } from '@/services/catalog'
import { listLogsForVehicle, listVehicleLogs } from '@/services/vehicleLogs'
import type { Vehicle, VehicleLog } from '@/types/models'
import './print.css'

const EMPTY_VEHICLES: Vehicle[] = []
const EMPTY_LOGS: VehicleLog[] = []

export function DriverReportPage() {
  const { t, locale } = useI18n()
  const profile = useProfile()
  const isDriver = profile.role === 'driver'
  const { range } = usePeriod()
  const [vehicleId, setVehicleId] = useState('all')

  const from = range.from
  const to = range.to

  const vehiclesQuery = useAsyncData(() => listVehicles(true), [])
  const vehicles = vehiclesQuery.data ?? EMPTY_VEHICLES

  const logsQuery = useAsyncData(async () => {
    if (isDriver) {
      if (!profile.vehicleId) return []
      return listLogsForVehicle(profile.vehicleId, { from, to })
    }
    if (vehicleId !== 'all') return listLogsForVehicle(vehicleId, { from, to })
    return listVehicleLogs({ from, to }, null)
  }, [from, to, vehicleId, isDriver, profile.vehicleId])

  const logs = logsQuery.data ?? EMPTY_LOGS
  const totals = useMemo(() => vehicleTotals(logs), [logs])

  const plateById = useMemo(() => {
    const map = new Map<string, string>()
    for (const vehicle of vehicles) map.set(vehicle.id, vehicle.plateNumber)
    return map
  }, [vehicles])

  const vehicleLabel = isDriver
    ? (profile.vehicleId ? plateById.get(profile.vehicleId) ?? profile.vehicleId : '—')
    : vehicleId === 'all'
      ? t('driver.allVehicles')
      : plateById.get(vehicleId) ?? vehicleId

  const periodLabel =
    from || to
      ? `${from ? formatBusinessDate(from, locale) : '…'} – ${to ? formatBusinessDate(to, locale) : '…'}`
      : t('common.allTime')

  if (isDriver && !profile.vehicleId) {
    return (
      <div>
        <PageHeader title={t('nav.myEarnings')} subtitle={t('driver.subtitle')} icon="driver" />
        <EmptyState title={t('driver.noVehicle')} />
      </div>
    )
  }

  const initialLoading = logsQuery.loading && !logsQuery.data
  const remainNegative = totals.driverRemain < 0

  return (
    <div className="space-y-5">
      <div className="print:hidden">
        <PageHeader
          title={isDriver ? t('nav.myEarnings') : t('nav.driverFuel')}
          subtitle={t('driver.subtitle')}
          icon="driver"
          actions={
            <button type="button" className="btn-primary" onClick={() => window.print()}>
              <Icon name="printer" className="h-4.5 w-4.5" />
              {t('common.print')}
            </button>
          }
        />
      </div>

      {/* Print-only report header */}
      <div className="hidden border-b border-ink-900 pb-4 print:block">
        <p className="text-xs font-semibold  text-ink-700">
          {t('app.company')}
        </p>
        <h1 className="mt-1 text-2xl font-semibold  text-ink-900">
          {t('driver.printTitle')}
        </h1>
        <div className="mt-2 grid grid-cols-2 gap-1 text-sm text-ink-700">
          <p>
            <span className="font-semibold">{t('driver.vehicleFilter')}: </span>
            {vehicleLabel}
          </p>
          <p>
            <span className="font-semibold">{t('driver.period')}: </span>
            {periodLabel}
          </p>
          <p>
            <span className="font-semibold">{t('driver.records', { count: logs.length })}</span>
          </p>
          <p>
            {t('driver.generated', { date: formatBusinessDate(todayBusinessDate(), locale) })}
          </p>
        </div>
      </div>

      {/* Controls */}
      <div className="card space-y-3 p-4 sm:p-5 print:hidden">
        <MonthSelector idPrefix="report-range" />
        {!isDriver && (
          <div className="sm:max-w-xs">
            <label className="label text-xs" htmlFor="report-vehicle">
              {t('driver.vehicleFilter')}
            </label>
            <select
              id="report-vehicle"
              className="input"
              value={vehicleId}
              onChange={(event) => setVehicleId(event.target.value)}
            >
              <option value="all">{t('driver.allVehicles')}</option>
              {vehicles.map((vehicle) => (
                <option key={vehicle.id} value={vehicle.id}>
                  {vehicle.plateNumber}
                  {vehicle.driverName ? ` — ${vehicle.driverName}` : ''}
                </option>
              ))}
            </select>
          </div>
        )}
        <p className="text-xs text-ink-500">
          {t('driver.printHint')} · {t('driver.vehicleFilter')}:{' '}
          <span className="font-medium text-ink-700">{vehicleLabel}</span> · {t('driver.period')}:{' '}
          <span className="font-medium text-ink-700">{periodLabel}</span>
        </p>
      </div>

      {initialLoading ? (
        <LoadingState />
      ) : logsQuery.error && !logsQuery.data ? (
        <ErrorState message={t(errorMessageKey(logsQuery.error))} onRetry={logsQuery.reload} />
      ) : (
        <div className={`space-y-5 transition-opacity ${logsQuery.loading ? 'opacity-60' : ''}`}>
          {logsQuery.error && (
            <ErrorState message={t(errorMessageKey(logsQuery.error))} onRetry={logsQuery.reload} />
          )}

          <section aria-label={t('driver.summary')}>
            <h2 className="mb-3 font-display text-xl font-medium text-ink-900 print:hidden">
              {t('driver.summary')}
            </h2>
            <div className="report-kpis grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              <KpiCard
               
                icon="calendar"
                label={t('driver.daysWorked')}
                value={formatNumber(totals.daysWorked, 0)}
                hint={`${t('driver.records', { count: totals.daysRecorded })}`}
              />
              <KpiCard label={t('driver.totalKm')} value={formatKm(totals.distanceKm)} icon="route" />
              <KpiCard
                label={t('driver.petrolLiters')}
                value={formatLiters(totals.petrolLiters)}
                icon="fuel"
              />
              <KpiCard label={t('driver.fuel')} value={formatLkr(totals.fuelCost)} icon="fuel" />
              <KpiCard label={t('driver.gross')} value={formatLkr(totals.driverIncome)} icon="driver" />
              <KpiCard label={t('driver.rent')} value={formatLkr(totals.vehicleRent)} icon="truck" />
              <KpiCard
                hero
                label={t('driver.remain')}
                value={formatLkr(totals.driverRemain)}
                tone={remainNegative ? 'negative' : 'positive'}
                icon="coins"
                hint={remainNegative ? t('entry.remainNegative') : undefined}
              />
            </div>
          </section>

          {logs.length === 0 ? (
            <EmptyState title={t('driver.noLogs')} hint={t('driver.noLogsHint')} />
          ) : (
            <section className="card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-4 sm:px-5">
                <h2 className="font-display text-xl font-medium text-ink-900">{t('driver.logs')}</h2>
                <span className="text-xs text-ink-500">{t('driver.records', { count: logs.length })}</span>
              </div>

              {/* Table (also used when printing) */}
              <div className="report-table hidden overflow-x-auto md:block">
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className="th">{t('common.date')}</th>
                      <th className="th">{t('common.vehicle')}</th>
                      <th className="th">{t('common.status')}</th>
                      <th className="th text-right">{t('logs.dayKm')}</th>
                      <th className="th text-right">{t('logs.petrol')}</th>
                      <th className="th text-right">{t('logs.gross')}</th>
                      <th className="th text-right">{t('logs.fuel')}</th>
                      <th className="th text-right">{t('logs.remain')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {logs.map((log) => (
                      <tr key={log.id}>
                        <td className="td font-medium text-ink-900 tnum">
                          {formatBusinessDate(log.businessDate, locale)}
                        </td>
                        <td className="td font-medium text-ink-900">
                          {plateById.get(log.vehicleId) ?? log.vehicleId}
                        </td>
                        <td className="td">
                          <StatusBadge status={log.status} />
                        </td>
                        <td className="td tnum text-right">
                          {log.dayKm !== null ? formatKm(log.dayKm) : '—'}
                        </td>
                        <td className="td tnum text-right">{formatLiters(log.petrolSpendLiters)}</td>
                        <td className="td tnum text-right">{formatLkr(log.driverGrossIncomeLkr)}</td>
                        <td className="td tnum text-right">{formatLkr(log.fuelCostLkr)}</td>
                        <td
                          className={`td tnum text-right font-semibold ${
                            log.driverNetRemainLkr !== null && log.driverNetRemainLkr < 0
                              ? 'text-danger'
                              : 'text-ink-900'
                          }`}
                        >
                          {formatLkr(log.driverNetRemainLkr)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t border-line bg-subtle font-semibold">
                    <tr>
                      <td className="td" colSpan={3}>
                        {t('ledger.total')}
                      </td>
                      <td className="td tnum text-right">{formatKm(totals.distanceKm)}</td>
                      <td className="td tnum text-right">{formatLiters(totals.petrolLiters)}</td>
                      <td className="td tnum text-right">{formatLkr(totals.driverIncome)}</td>
                      <td className="td tnum text-right">{formatLkr(totals.fuelCost)}</td>
                      <td
                        className={`td tnum text-right ${
                          remainNegative ? 'text-danger' : 'text-ink-900'
                        }`}
                      >
                        {formatLkr(totals.driverRemain)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Mobile cards */}
              <div className="report-cards divide-y divide-line md:hidden">
                {logs.map((log) => {
                  const negative = log.driverNetRemainLkr !== null && log.driverNetRemainLkr < 0
                  return (
                    <article key={log.id} className="p-4">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-ink-900 tnum">
                          {formatBusinessDate(log.businessDate, locale)}
                          <span className="ml-2 font-medium text-ink-500">
                            {plateById.get(log.vehicleId) ?? log.vehicleId}
                          </span>
                        </p>
                        <StatusBadge status={log.status} />
                      </div>
                      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                        <div className="flex justify-between gap-2">
                          <dt className="text-ink-500">{t('logs.dayKm')}</dt>
                          <dd className="font-medium text-ink-900 tnum">
                            {log.dayKm !== null ? formatKm(log.dayKm) : '—'}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-ink-500">{t('logs.petrol')}</dt>
                          <dd className="font-medium text-ink-900 tnum">
                            {formatLiters(log.petrolSpendLiters)}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-ink-500">{t('logs.gross')}</dt>
                          <dd className="font-medium text-ink-900 tnum">
                            {formatLkr(log.driverGrossIncomeLkr)}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-ink-500">{t('logs.fuel')}</dt>
                          <dd className="font-medium text-ink-900 tnum">
                            {formatLkr(log.fuelCostLkr)}
                          </dd>
                        </div>
                        <div className="col-span-2 flex justify-between gap-2 border-t border-line pt-2">
                          <dt className="font-medium text-ink-700">{t('logs.remain')}</dt>
                          <dd className={`font-semibold tnum ${negative ? 'text-danger' : 'text-ink-900'}`}>
                            {formatLkr(log.driverNetRemainLkr)}
                          </dd>
                        </div>
                      </dl>
                    </article>
                  )
                })}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  )
}
