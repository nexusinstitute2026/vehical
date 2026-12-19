import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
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
import { MonthSelector } from '@/components/MonthSelector'
import { usePeriod } from '@/app/periodContext'
import { Icon } from '@/components/icons'
import { Notice } from '@/components/Notice'
import { ProofLink } from '@/components/ProofLink'
import { StatusBadge } from '@/components/StatusBadge'
import { errorMessageKey } from '@/components/errorMessage'
import { useAsyncData, useDebouncedValue } from '@/hooks/useAsync'
import {
  buildDailyRows,
  dailySummary,
  rowMatchesStatus,
  type DailyRow,
  type DailyStatusFilter,
} from '@/domain/dailyIncome'
import { rentCashReceived, rentOffset, rentReceivable } from '@/domain/driverAccount'
import { formatBusinessDate, todayBusinessDate } from '@/lib/dates'
import { formatKm, formatLiters, formatLkr, formatNumber } from '@/lib/format'
import { useI18n } from '@/lib/i18n'
import { isVehicleActive } from '@/domain/entityStatus'
import { listVehicles } from '@/services/catalog'
import { listVehicleLogs, softDeleteVehicleLog } from '@/services/vehicleLogs'
import { LOG_STATUSES, type LogStatus, type Vehicle, type VehicleLog } from '@/types/models'

const EMPTY_LOGS: VehicleLog[] = []
const EMPTY_VEHICLES: Vehicle[] = []

type Banner = { tone: 'success' | 'info' | 'error'; text: string }

function csvCell(value: string | number | null | undefined): string {
  const text = value === null || value === undefined ? '' : String(value)
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/**
 * Daily Income (Phase 3): one row per day in the selected period — entered
 * days from vehicle logs, plus "Not entered" rows for days up to today with
 * no log. Tapping a day opens its details; the main list stays compact
 * (date, status, rent, km, driver remain) on phone and desktop alike.
 */
export function VehicleLogsPage() {
  const { t, locale } = useI18n()
  const profile = useProfile()
  const { range } = usePeriod()
  const today = todayBusinessDate()
  const [searchParams] = useSearchParams()
  const [vehicleId, setVehicleId] = useState('all')
  // Home's Needs attention lines deep-link here: ?status=missing|pending,
  // ?proof=missing. They only seed the filters; the chips stay in control.
  const [status, setStatus] = useState<DailyStatusFilter>(() => {
    const param = searchParams.get('status')
    return param === 'missing' || LOG_STATUSES.includes(param as LogStatus)
      ? (param as DailyStatusFilter)
      : 'all'
  })
  const [proofOnly, setProofOnly] = useState(() => searchParams.get('proof') === 'missing')
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search)
  const [banner, setBanner] = useState<Banner | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [detailLog, setDetailLog] = useState<VehicleLog | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<VehicleLog | null>(null)
  const [deleting, setDeleting] = useState(false)

  const { from, to } = range

  const query = useAsyncData(async () => {
    const [logs, vehicles] = await Promise.all([
      listVehicleLogs({ from, to }),
      listVehicles(true),
    ])
    return { logs, vehicles }
  }, [from, to, refreshKey])

  const logs = query.data?.logs ?? EMPTY_LOGS
  const vehicles = query.data?.vehicles ?? EMPTY_VEHICLES

  const periodLogs = useMemo(
    () => logs.filter((log) => vehicleId === 'all' || log.vehicleId === vehicleId),
    [logs, vehicleId],
  )
  // Missing days are derived per active vehicle (spec 6.3), honouring the filter.
  const activeVehicleIds = useMemo(
    () =>
      vehicles
        .filter((v) => isVehicleActive(v) && (vehicleId === 'all' || v.id === vehicleId))
        .map((v) => v.id),
    [vehicles, vehicleId],
  )

  const summary = useMemo(
    () => dailySummary({ range, today, logs: periodLogs, activeVehicleIds }),
    [range, today, periodLogs, activeVehicleIds],
  )

  const rows = useMemo(() => {
    const all = buildDailyRows({ range, today, logs: periodLogs, activeVehicleIds })
    const term = debouncedSearch.trim().toLowerCase()
    return all.filter((row) => {
      if (!rowMatchesStatus(row, status)) return false
      if (proofOnly && (row.kind === 'missing' || row.log.proofUrl)) return false
      if (!term) return true
      if (row.kind === 'missing') {
        return row.vehicleId.toLowerCase().includes(term) || row.businessDate.includes(term)
      }
      const log = row.log
      return (
        log.notes.toLowerCase().includes(term) ||
        log.status.toLowerCase().includes(term) ||
        log.vehicleId.toLowerCase().includes(term) ||
        log.businessDate.includes(term)
      )
    })
  }, [range, today, periodLogs, activeVehicleIds, status, proofOnly, debouncedSearch])

  const visibleLogs = useMemo(
    () => rows.flatMap((row) => (row.kind === 'log' ? [row.log] : [])),
    [rows],
  )

  async function confirmDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    setBanner(null)
    try {
      await softDeleteVehicleLog(deleteTarget.id, profile.uid)
      setDeleteTarget(null)
      setDetailLog(null)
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
    if (visibleLogs.length === 0) {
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
      'RentCashReceivedLkr',
      'RentOffsetLkr',
      'RentReceivableLkr',
    ]
    const lines = visibleLogs.map((log) =>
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
        rentCashReceived(log),
        rentOffset(log),
        rentReceivable(log),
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
    anchor.download = `daily-income-${from ?? 'all'}-${to ?? 'all'}.csv`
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

  const chips: { value: DailyStatusFilter; label: string }[] = [
    { value: 'all', label: t('common.all') },
    ...LOG_STATUSES.map((value) => ({ value: value as DailyStatusFilter, label: statusLabel(value) })),
    { value: 'missing', label: t('daily.notEntered') },
  ]

  const addDayLink = (row: Extract<DailyRow, { kind: 'missing' }>) =>
    `/daily/add?date=${row.businessDate}&vehicleId=${encodeURIComponent(row.vehicleId)}`
  const markReceivedLink = (log: VehicleLog) =>
    `/daily/${log.id}/edit?status=received&focus=amount`

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('nav.dailyIncome')}
        subtitle={t('daily.subtitle')}
        icon="truck"
        actions={
          <>
            <button type="button" className="btn-secondary" onClick={handleExport}>
              <Icon name="download" className="h-4.5 w-4.5" />
              {t('common.export')}
            </button>
            <Link to="/daily/add" className="btn-accent">
              <Icon name="plus" className="h-4.5 w-4.5" />
              {t('add.addDayRent')}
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
        <MonthSelector idPrefix="daily-range" />
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label text-xs" htmlFor="daily-vehicle">
              {t('logs.vehicle')}
            </label>
            <select
              id="daily-vehicle"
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
            <label className="label text-xs" htmlFor="daily-search">
              {t('common.search')}
            </label>
            <div className="relative">
              <Icon
                name="search"
                className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-400"
              />
              <input
                id="daily-search"
                type="search"
                className="input pl-11"
                placeholder={t('logs.searchPlaceholder')}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('common.status')}>
          {chips.map((chip) => (
            <button
              key={chip.value}
              type="button"
              aria-pressed={status === chip.value}
              onClick={() => setStatus(chip.value)}
              className={`min-h-10 rounded-full px-3.5 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-600/25 ${
                status === chip.value
                  ? 'bg-primary text-on-primary'
                  : 'bg-subtle text-ink-700 ring-1 ring-line hover:bg-line/60'
              }`}
            >
              {chip.label}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={proofOnly}
            onClick={() => setProofOnly((value) => !value)}
            className={`min-h-10 rounded-full px-3.5 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25 ${
              proofOnly
                ? 'bg-danger text-on-primary'
                : 'bg-subtle text-ink-700 ring-1 ring-line hover:bg-line/60'
            }`}
          >
            {t('logs.noProof')}
          </button>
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
              hero
              label={t('daily.rentReceived')}
              value={formatLkr(summary.rentReceived)}
              tone="positive"
              icon="wallet"
              hint={t('daily.daysEntered', { count: summary.daysEntered })}
            />
            <KpiCard
              label={t('daily.pendingRent')}
              value={formatLkr(summary.pendingAmount)}
              icon="calendar"
              hint={t('daily.pendingDays', { count: summary.pendingCount })}
            />
            <KpiCard
              label={t('daily.notEntered')}
              value={summary.missingKnown ? formatNumber(summary.daysMissing, 0) : '—'}
              icon="alert"
              hint={summary.missingKnown ? undefined : t('daily.selectMonthHint')}
            />
            <KpiCard
              label={t('dashboard.totalDistance')}
              value={formatKm(summary.distanceKm)}
              icon="route"
            />
          </section>

          {rows.length === 0 ? (
            <EmptyState title={t('daily.empty')} hint={t('daily.subtitle')} />
          ) : (
            <section className="card overflow-hidden">
              {/* Desktop: compact table — date, status, rent, km, remain. */}
              <div className="hidden md:block">
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className="th">{t('logs.date')}</th>
                      <th className="th">{t('logs.vehicle')}</th>
                      <th className="th">{t('common.status')}</th>
                      <th className="th text-right">{t('logs.rent')}</th>
                      <th className="th text-right">{t('logs.dayKm')}</th>
                      <th className="th text-right">{t('logs.remain')}</th>
                      <th className="th text-right">{t('common.actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) =>
                      row.kind === 'missing' ? (
                        <tr key={`missing-${row.vehicleId}-${row.businessDate}`} className="bg-subtle/60">
                          <td className="td font-medium text-ink-700">
                            {formatBusinessDate(row.businessDate, locale)}
                          </td>
                          <td className="td">
                            <Badge>{row.vehicleId}</Badge>
                          </td>
                          <td className="td">
                            <Badge tone="amber">{t('daily.notEntered')}</Badge>
                          </td>
                          <td className="td tnum text-right text-ink-400">—</td>
                          <td className="td tnum text-right text-ink-400">—</td>
                          <td className="td tnum text-right text-ink-400">—</td>
                          <td className="td">
                            <div className="flex justify-end">
                              <Link to={addDayLink(row)} className="btn-secondary min-h-10 px-3 text-xs">
                                <Icon name="plus" className="h-4 w-4" />
                                {t('common.add')}
                              </Link>
                            </div>
                          </td>
                        </tr>
                      ) : (
                        <tr
                          key={row.log.id}
                          className="cursor-pointer"
                          onClick={() => setDetailLog(row.log)}
                        >
                          <td className="td font-semibold text-ink-900">
                            {formatBusinessDate(row.log.businessDate, locale)}
                            {row.log.notes && (
                              <span className="block max-w-44 truncate text-xs font-medium text-ink-500">
                                {row.log.notes}
                              </span>
                            )}
                          </td>
                          <td className="td">
                            <Badge>{row.log.vehicleId}</Badge>
                          </td>
                          <td className="td">
                            <StatusBadge status={row.log.status} />
                          </td>
                          <td className="td tnum text-right font-medium text-ink-900">
                            {formatLkr(rentCashReceived(row.log))}
                          </td>
                          <td className="td tnum text-right">
                            {row.log.dayKm !== null ? formatKm(row.log.dayKm) : '—'}
                          </td>
                          <td
                            className={`td tnum text-right font-semibold ${
                              row.log.driverNetRemainLkr !== null && row.log.driverNetRemainLkr < 0
                                ? 'text-danger'
                                : 'text-ink-900'
                            }`}
                          >
                            {formatLkr(row.log.driverNetRemainLkr)}
                          </td>
                          <td className="td">
                            <div
                              className="flex justify-end gap-1.5"
                              onClick={(event) => event.stopPropagation()}
                            >
                              {row.log.status === 'pending' && (
                                <Link
                                  to={markReceivedLink(row.log)}
                                  className="btn-primary min-h-10 px-3 text-xs"
                                >
                                  <Icon name="check" className="h-4 w-4" />
                                  {t('daily.markReceived')}
                                </Link>
                              )}
                              <button
                                type="button"
                                className="btn-secondary min-h-10 px-3 text-xs"
                                onClick={() => setDetailLog(row.log)}
                              >
                                {t('daily.details')}
                              </button>
                              <Link
                                to={`/daily/${row.log.id}/edit`}
                                className="btn-secondary min-h-10 px-3 text-xs"
                              >
                                {t('common.edit')}
                              </Link>
                              <button
                                type="button"
                                className="btn-ghost min-h-10 px-3 text-xs text-danger hover:bg-danger-soft hover:text-danger"
                                onClick={() => setDeleteTarget(row.log)}
                              >
                                {t('common.delete')}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>

              {/* Mobile: one compact card per day, no sideways scrolling. */}
              <div className="divide-y divide-line md:hidden">
                {rows.map((row) =>
                  row.kind === 'missing' ? (
                    <article
                      key={`missing-${row.vehicleId}-${row.businessDate}`}
                      className="flex items-center justify-between gap-3 bg-subtle/60 p-4"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-ink-900">
                          {formatBusinessDate(row.businessDate, locale)}
                        </p>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          <Badge tone="neutral">{row.vehicleId}</Badge>
                          <Badge tone="amber">{t('daily.notEntered')}</Badge>
                        </div>
                      </div>
                      <Link to={addDayLink(row)} className="btn-secondary min-h-11 shrink-0 px-3.5">
                        <Icon name="plus" className="h-4 w-4" />
                        {t('common.add')}
                      </Link>
                    </article>
                  ) : (
                    <article key={row.log.id} className="p-4">
                      <button
                        type="button"
                        className="block w-full text-left focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-600/25"
                        onClick={() => setDetailLog(row.log)}
                        aria-label={`${t('daily.details')} ${formatBusinessDate(row.log.businessDate, locale)}`}
                      >
                        <span className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-ink-900">
                            {formatBusinessDate(row.log.businessDate, locale)}
                          </span>
                          <span className="flex flex-wrap gap-1.5">
                            <Badge tone="neutral">{row.log.vehicleId}</Badge>
                            <StatusBadge status={row.log.status} />
                          </span>
                        </span>
                        <span className="mt-3 grid grid-cols-3 gap-3 text-sm">
                          <span>
                            <span className="block text-xs text-ink-500">{t('logs.rent')}</span>
                            <span className="tnum font-semibold text-ink-900">
                              {formatLkr(rentCashReceived(row.log))}
                            </span>
                          </span>
                          <span>
                            <span className="block text-xs text-ink-500">{t('logs.dayKm')}</span>
                            <span className="tnum font-medium text-ink-900">
                              {row.log.dayKm !== null ? formatKm(row.log.dayKm) : '—'}
                            </span>
                          </span>
                          <span>
                            <span className="block text-xs text-ink-500">{t('logs.remain')}</span>
                            <span
                              className={`tnum font-semibold ${
                                row.log.driverNetRemainLkr !== null && row.log.driverNetRemainLkr < 0
                                  ? 'text-danger'
                                  : 'text-success'
                              }`}
                            >
                              {formatLkr(row.log.driverNetRemainLkr)}
                            </span>
                          </span>
                        </span>
                      </button>
                      {row.log.status === 'pending' && (
                        <Link
                          to={markReceivedLink(row.log)}
                          className="btn-primary mt-3 min-h-11 w-full"
                        >
                          <Icon name="check" className="h-4.5 w-4.5" />
                          {t('daily.markReceived')}
                        </Link>
                      )}
                      <div className="mt-2 flex gap-2">
                        <Link
                          to={`/daily/${row.log.id}/edit`}
                          className="btn-secondary min-h-11 flex-1"
                        >
                          {t('common.edit')}
                        </Link>
                        <button
                          type="button"
                          className="btn-ghost min-h-11 flex-1 text-danger hover:bg-danger-soft hover:text-danger"
                          onClick={() => setDeleteTarget(row.log)}
                        >
                          {t('common.delete')}
                        </button>
                      </div>
                    </article>
                  ),
                )}
              </div>
            </section>
          )}
        </div>
      )}

      {detailLog && (
        <DayDetailsDialog
          log={detailLog}
          onClose={() => setDetailLog(null)}
          onDelete={() => setDeleteTarget(detailLog)}
          markReceivedLink={markReceivedLink(detailLog)}
        />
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

function DayDetailsDialog({
  log,
  onClose,
  onDelete,
  markReceivedLink,
}: {
  log: VehicleLog
  onClose: () => void
  onDelete: () => void
  markReceivedLink: string
}) {
  const { t, locale } = useI18n()

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const fields: { label: string; value: string; danger?: boolean }[] = [
    { label: t('logs.rent'), value: formatLkr(log.vehicleRentLkr) },
    { label: t('entry.settlementCashAmount'), value: formatLkr(rentCashReceived(log)) },
    { label: t('entry.settlementDeductAmount'), value: formatLkr(rentOffset(log)) },
    {
      label: t('entry.settlementReceivable'),
      value: formatLkr(rentReceivable(log)),
      danger: rentReceivable(log) > 0,
    },
    {
      label: t('logs.odometer'),
      value: log.odometerReading !== null ? formatNumber(log.odometerReading, 0) : '—',
    },
    {
      label: t('logs.dayKm'),
      value:
        (log.dayKm !== null ? formatKm(log.dayKm) : '—') +
        (log.dayKmSource === 'manual' ? ` (${t('logs.manual')})` : ''),
    },
    { label: t('logs.petrol'), value: formatLiters(log.petrolSpendLiters) },
    { label: t('logs.gross'), value: formatLkr(log.driverGrossIncomeLkr) },
    { label: t('logs.fuel'), value: formatLkr(log.fuelCostLkr) },
    {
      label: t('logs.remain'),
      value: formatLkr(log.driverNetRemainLkr),
      danger: log.driverNetRemainLkr !== null && log.driverNetRemainLkr < 0,
    },
    {
      label: t('logs.ledger'),
      value: log.includeInAccountsLedger ? t('logs.ledgerYes') : t('logs.ledgerNo'),
    },
  ]

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink-950/50 p-4 sm:items-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${t('daily.details')} ${formatBusinessDate(log.businessDate, locale)}`}
        className="card max-h-[90vh] w-full max-w-md overflow-y-auto p-5 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-display text-xl font-medium text-ink-900">
              {formatBusinessDate(log.businessDate, locale)}
            </h2>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <Badge tone="neutral">{log.vehicleId}</Badge>
              <StatusBadge status={log.status} />
            </div>
          </div>
          <button
            type="button"
            className="btn-ghost min-h-10 px-2.5"
            onClick={onClose}
            aria-label={t('common.cancel')}
            autoFocus
          >
            <Icon name="x" className="h-5 w-5" />
          </button>
        </div>

        <dl className="mt-4 divide-y divide-line">
          {fields.map((field) => (
            <div key={field.label} className="flex items-baseline justify-between gap-4 py-2.5">
              <dt className="text-sm text-ink-500">{field.label}</dt>
              <dd
                className={`tnum text-sm font-semibold ${field.danger ? 'text-danger' : 'text-ink-900'}`}
              >
                {field.value}
              </dd>
            </div>
          ))}
          <div className="flex items-baseline justify-between gap-4 py-2.5">
            <dt className="text-sm text-ink-500">{t('logs.proof')}</dt>
            <dd>
              <ProofLink url={log.proofUrl} />
            </dd>
          </div>
        </dl>
        {log.notes && <p className="mt-3 text-sm text-ink-600">{log.notes}</p>}

        <div className="mt-5 flex flex-col gap-2">
          {log.status === 'pending' && (
            <Link to={markReceivedLink} className="btn-primary min-h-11 w-full">
              <Icon name="check" className="h-4.5 w-4.5" />
              {t('daily.markReceived')}
            </Link>
          )}
          <div className="flex gap-2">
            <Link to={`/daily/${log.id}/edit`} className="btn-secondary min-h-11 flex-1">
              <Icon name="entry" className="h-4 w-4" />
              {t('common.edit')}
            </Link>
            <button
              type="button"
              className="btn-ghost min-h-11 flex-1 text-danger hover:bg-danger-soft hover:text-danger"
              onClick={onDelete}
            >
              <Icon name="x" className="h-4 w-4" />
              {t('common.delete')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
