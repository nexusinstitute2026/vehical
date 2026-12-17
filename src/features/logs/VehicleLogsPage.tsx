import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useProfile } from '@/app/authContext'
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  KpiCard,
  LoadingState,
  PageHeader,
} from '@/components/ui'
import { DateRangeFilter } from '@/components/DateRangeFilter'
import { ALL_TIME_FILTER, type DateFilterValue } from '@/components/dateFilter'
import { Icon } from '@/components/icons'
import { Notice } from '@/components/Notice'
import { ProofLink } from '@/components/ProofLink'
import { StatusBadge } from '@/components/StatusBadge'
import { errorMessageKey } from '@/components/errorMessage'
import { useAsyncData, useDebouncedValue } from '@/hooks/useAsync'
import { vehicleTotals } from '@/domain/ledger'
import { formatBusinessDate } from '@/lib/dates'
import { formatKm, formatLiters, formatLkr, formatNumber } from '@/lib/format'
import { useI18n } from '@/lib/i18n'
import { listVehicles } from '@/services/catalog'
import { listVehicleLogs, softDeleteVehicleLog } from '@/services/vehicleLogs'
import { LOG_STATUSES, type LogStatus, type Vehicle, type VehicleLog } from '@/types/models'

const EMPTY_LOGS: VehicleLog[] = []
const EMPTY_VEHICLES: Vehicle[] = []

type StatusFilter = 'all' | LogStatus
type Banner = { tone: 'success' | 'info' | 'error'; text: string }

function csvCell(value: string | number | null | undefined): string {
  const text = value === null || value === undefined ? '' : String(value)
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/**
 * Vehicle logs: the operational record (rent, distance, fuel, driver
 * economics). Money totals live in the ledger; this screen edits/deletes a
 * log together with its linked transaction through the service layer.
 */
export function VehicleLogsPage() {
  const { t, locale } = useI18n()
  const profile = useProfile()
  const [filter, setFilter] = useState<DateFilterValue>(ALL_TIME_FILTER)
  const [vehicleId, setVehicleId] = useState('all')
  const [status, setStatus] = useState<StatusFilter>('all')
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search)
  const [banner, setBanner] = useState<Banner | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [deleteTarget, setDeleteTarget] = useState<VehicleLog | null>(null)
  const [deleting, setDeleting] = useState(false)

  const { from, to } = filter.range

  const query = useAsyncData(async () => {
    const [logs, vehicles] = await Promise.all([
      listVehicleLogs({ from, to }),
      listVehicles(true),
    ])
    return { logs, vehicles }
  }, [from, to, refreshKey])

  const logs = query.data?.logs ?? EMPTY_LOGS
  const vehicles = query.data?.vehicles ?? EMPTY_VEHICLES

  const visible = useMemo(() => {
    const term = debouncedSearch.trim().toLowerCase()
    return logs.filter((log) => {
      if (vehicleId !== 'all' && log.vehicleId !== vehicleId) return false
      if (status !== 'all' && log.status !== status) return false
      if (
        term &&
        !log.notes.toLowerCase().includes(term) &&
        !log.status.toLowerCase().includes(term) &&
        !log.vehicleId.toLowerCase().includes(term)
      ) {
        return false
      }
      return true
    })
  }, [logs, vehicleId, status, debouncedSearch])

  const totals = useMemo(() => vehicleTotals(visible), [visible])

  async function confirmDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    setBanner(null)
    try {
      await softDeleteVehicleLog(deleteTarget.id, profile.uid)
      setDeleteTarget(null)
      setBanner({ tone: 'success', text: t('logs.deletedDone') })
      setRefreshKey((key) => key + 1)
    } catch (reason) {
      setDeleteTarget(null)
      setBanner({ tone: 'error', text: t(errorMessageKey(reason, 'common.error')) })
    } finally {
      setDeleting(false)
    }
  }

  function handleExport() {
    if (visible.length === 0) {
      setBanner({ tone: 'info', text: t('logs.exportEmpty') })
      return
    }
    const header = [
      'Date',
      'Vehicle',
      'Status',
      'RentLkr',
      'Odometer',
      'DayKm',
      'PetrolLiters',
      'DriverGrossLkr',
      'FuelCostLkr',
      'DriverRemainLkr',
      'InLedger',
      'Notes',
      'Proof',
      'ID',
    ]
    const lines = visible.map((log) =>
      [
        log.businessDate,
        log.vehicleId,
        log.status,
        log.vehicleRentLkr,
        log.odometerReading,
        log.dayKm,
        log.petrolSpendLiters,
        log.driverGrossIncomeLkr,
        log.fuelCostLkr,
        log.driverNetRemainLkr,
        log.includeInAccountsLedger ? 'yes' : 'no',
        log.notes,
        log.proofUrl ?? '',
        log.id,
      ]
        .map(csvCell)
        .join(','),
    )
    const blob = new Blob([[header.join(','), ...lines].join('\n')], {
      type: 'text/csv;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `vehicle-logs-${from ?? 'all'}-${to ?? 'all'}.csv`
    anchor.click()
    URL.revokeObjectURL(url)
    setBanner({ tone: 'success', text: t('logs.exported') })
  }

  const statusLabel = (value: LogStatus) =>
    t(
      value === 'received'
        ? 'entry.status.received'
        : value === 'pending'
          ? 'entry.status.pending'
          : value === 'repair_day'
            ? 'entry.status.repair_day'
            : 'entry.status.leave',
    )

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('logs.title')}
        subtitle={t('logs.subtitle')}
        icon="truck"
        actions={
          <>
            <button type="button" className="btn-secondary" onClick={handleExport}>
              <Icon name="download" className="h-4.5 w-4.5" />
              {t('common.export')}
            </button>
            <Link to="/entry" className="btn-primary">
              <Icon name="plus" className="h-4.5 w-4.5" />
              {t('logs.newTitle')}
            </Link>
          </>
        }
      />

      {banner && (
        <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
          <p>{banner.text}</p>
        </Notice>
      )}

      <div className="card space-y-4 p-4 sm:p-5">
        <DateRangeFilter value={filter} onChange={setFilter} idPrefix="logs-range" />
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="label text-xs" htmlFor="logs-vehicle">
              {t('logs.vehicle')}
            </label>
            <select
              id="logs-vehicle"
              className="input"
              value={vehicleId}
              onChange={(event) => setVehicleId(event.target.value)}
            >
              <option value="all">{t('common.all')}</option>
              {vehicles.map((vehicle) => (
                <option key={vehicle.id} value={vehicle.id}>
                  {vehicle.plateNumber}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label text-xs" htmlFor="logs-status">
              {t('common.status')}
            </label>
            <select
              id="logs-status"
              className="input"
              value={status}
              onChange={(event) => setStatus(event.target.value as StatusFilter)}
            >
              <option value="all">{t('logs.allStatuses')}</option>
              {LOG_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {statusLabel(value)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label text-xs" htmlFor="logs-search">
              {t('common.search')}
            </label>
            <div className="relative">
              <Icon
                name="search"
                className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-400"
              />
              <input
                id="logs-search"
                type="search"
                className="input pl-11"
                placeholder={t('logs.searchPlaceholder')}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
          </div>
        </div>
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

          <section className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 xl:grid-cols-4">
            <KpiCard
              label={t('logs.count', { count: totals.daysRecorded })}
              value={formatKm(totals.distanceKm)}
             
              icon="route"
              hint={`${formatNumber(totals.daysWorked, 0)} ${t('common.days')}`}
            />
            <KpiCard
              label={t('dashboard.totalRent')}
              value={formatLkr(totals.vehicleRent)}
              tone="positive"
              icon="wallet"
            />
            <KpiCard
              label={t('dashboard.totalPetrol')}
              value={formatLiters(totals.petrolLiters)}
             
              icon="fuel"
            />
            <KpiCard
              label={t('dashboard.totalRemain')}
              value={formatLkr(totals.driverRemain)}
              tone={totals.driverRemain < 0 ? 'negative' : 'positive'}
              icon="coins"
            />
          </section>

          {visible.length === 0 ? (
            <EmptyState title={t('logs.empty')} hint={t('logs.subtitle')} />
          ) : (
            <section className="card overflow-hidden">
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[980px]">
                  <thead>
                    <tr>
                      <th className="th">{t('logs.date')}</th>
                      <th className="th">{t('logs.vehicle')}</th>
                      <th className="th">{t('common.status')}</th>
                      <th className="th text-right">{t('logs.rent')}</th>
                      <th className="th text-right">{t('logs.odometer')}</th>
                      <th className="th text-right">{t('logs.dayKm')}</th>
                      <th className="th text-right">{t('logs.petrol')}</th>
                      <th className="th text-right">{t('logs.gross')}</th>
                      <th className="th text-right">{t('logs.fuel')}</th>
                      <th className="th text-right">{t('logs.remain')}</th>
                      <th className="th">{t('logs.ledger')}</th>
                      <th className="th">{t('logs.proof')}</th>
                      <th className="th text-right">{t('common.actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((log) => (
                      <tr key={log.id}>
                        <td className="td font-semibold text-ink-900">
                          {formatBusinessDate(log.businessDate, locale)}
                          {log.notes && (
                            <span className="block max-w-44 truncate text-xs font-medium text-ink-500">
                              {log.notes}
                            </span>
                          )}
                        </td>
                        <td className="td">
                          <Badge>{log.vehicleId}</Badge>
                        </td>
                        <td className="td">
                          <StatusBadge status={log.status} />
                        </td>
                        <td className="td tnum text-right font-medium text-ink-900">
                          {formatLkr(log.vehicleRentLkr)}
                        </td>
                        <td className="td tnum text-right">
                          {log.odometerReading !== null
                            ? formatNumber(log.odometerReading, 0)
                            : '—'}
                        </td>
                        <td className="td tnum text-right font-semibold text-ink-900">
                          {log.dayKm !== null ? formatKm(log.dayKm) : '—'}
                          {log.dayKmSource === 'manual' && (
                            <span className="ml-1.5 rounded-md bg-warning-soft px-2 py-0.5 text-xs font-medium text-warning">
                              {t('logs.manual')}
                            </span>
                          )}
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
                        <td className="td">
                          <Badge tone={log.includeInAccountsLedger ? 'emerald' : 'amber'}>
                            {log.includeInAccountsLedger ? t('logs.ledgerYes') : t('logs.ledgerNo')}
                          </Badge>
                        </td>
                        <td className="td">
                          <ProofLink url={log.proofUrl} />
                        </td>
                        <td className="td">
                          <div className="flex justify-end gap-1.5">
                            <Link
                              to={`/logs/${log.id}/edit`}
                              className="btn-secondary min-h-10 px-3 text-xs"
                            >
                              <Icon name="entry" className="h-4 w-4" />
                              {t('common.edit')}
                            </Link>
                            <button
                              type="button"
                              className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium text-danger transition-colors duration-150 hover:bg-danger-soft focus:outline-none focus-visible:ring-4 focus-visible:ring-danger/20"
                              onClick={() => setDeleteTarget(log)}
                            >
                              <Icon name="x" className="h-4 w-4" />
                              {t('common.delete')}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="divide-y divide-line md:hidden">
                {visible.map((log) => (
                  <article key={log.id} className="p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-ink-900">
                        {formatBusinessDate(log.businessDate, locale)}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        <Badge tone="neutral">{log.vehicleId}</Badge>
                        <StatusBadge status={log.status} />
                      </div>
                    </div>
                    {log.notes && <p className="mt-1 text-sm text-ink-500">{log.notes}</p>}
                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                      <div className="flex items-baseline justify-between gap-2">
                        <dt className="text-ink-500">{t('logs.rent')}</dt>
                        <dd className="tnum font-medium text-ink-900">{formatLkr(log.vehicleRentLkr)}</dd>
                      </div>
                      <div className="flex items-baseline justify-between gap-2">
                        <dt className="text-ink-500">{t('logs.dayKm')}</dt>
                        <dd className="tnum font-medium text-ink-900">
                          {log.dayKm !== null ? formatKm(log.dayKm) : '—'}
                          {log.dayKmSource === 'manual' && (
                            <span className="ml-1.5 rounded-md bg-warning-soft px-1.5 py-0.5 text-xs font-medium text-warning">
                              {t('logs.manual')}
                            </span>
                          )}
                        </dd>
                      </div>
                      <div className="flex items-baseline justify-between gap-2">
                        <dt className="text-ink-500">{t('logs.odometer')}</dt>
                        <dd className="tnum text-ink-700">
                          {log.odometerReading !== null ? formatNumber(log.odometerReading, 0) : '—'}
                        </dd>
                      </div>
                      <div className="flex items-baseline justify-between gap-2">
                        <dt className="text-ink-500">{t('logs.petrol')}</dt>
                        <dd className="tnum text-ink-700">{formatLiters(log.petrolSpendLiters)}</dd>
                      </div>
                      <div className="flex items-baseline justify-between gap-2">
                        <dt className="text-ink-500">{t('logs.gross')}</dt>
                        <dd className="tnum text-ink-700">{formatLkr(log.driverGrossIncomeLkr)}</dd>
                      </div>
                      <div className="flex items-baseline justify-between gap-2">
                        <dt className="text-ink-500">{t('logs.fuel')}</dt>
                        <dd className="tnum text-ink-700">{formatLkr(log.fuelCostLkr)}</dd>
                      </div>
                      <div className="flex items-baseline justify-between gap-2">
                        <dt className="text-ink-500">{t('logs.remain')}</dt>
                        <dd
                          className={`tnum font-semibold ${
                            log.driverNetRemainLkr !== null && log.driverNetRemainLkr < 0
                              ? 'text-danger'
                              : 'text-success'
                          }`}
                        >
                          {formatLkr(log.driverNetRemainLkr)}
                        </dd>
                      </div>
                      <div className="flex items-baseline justify-between gap-2">
                        <dt className="text-ink-500">{t('logs.ledger')}</dt>
                        <dd>
                          <Badge tone={log.includeInAccountsLedger ? 'emerald' : 'amber'}>
                            {log.includeInAccountsLedger ? t('logs.ledgerYes') : t('logs.ledgerNo')}
                          </Badge>
                        </dd>
                      </div>
                    </dl>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                      <ProofLink url={log.proofUrl} />
                      <div className="flex gap-1.5">
                        <Link to={`/logs/${log.id}/edit`} className="btn-secondary min-h-10 px-3 text-xs">
                          <Icon name="entry" className="h-4 w-4" />
                          {t('common.edit')}
                        </Link>
                        <button
                          type="button"
                          className="btn-ghost min-h-10 px-3 text-xs text-danger hover:bg-danger-soft hover:text-danger"
                          onClick={() => setDeleteTarget(log)}
                        >
                          <Icon name="x" className="h-4 w-4" />
                          {t('common.delete')}
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title={t('logs.deleteConfirm')}
        body={t('logs.deleteConfirmBody')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  )
}
