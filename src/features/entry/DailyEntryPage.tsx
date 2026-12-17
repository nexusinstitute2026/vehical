import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useProfile } from '@/app/authContext'
import { EmptyState, ErrorState, InlineError, LoadingState, PageHeader } from '@/components/ui'
import { Icon } from '@/components/icons'
import { Notice } from '@/components/Notice'
import { ProofInput } from '@/components/ProofInput'
import { EMPTY_PROOF, type ProofValue } from '@/components/proof'
import { errorMessageKey } from '@/components/errorMessage'
import { useAsyncData } from '@/hooks/useAsync'
import { useConnectionStatus } from '@/hooks/useConnectionStatus'
import { calculateDriverEconomics, DEFAULT_RATES, resolveDayKm } from '@/domain/calc'
import { fieldErrors, parseNumberInput, vehicleLogInputSchema } from '@/domain/schemas'
import { addDays, formatBusinessDate, todayBusinessDate } from '@/lib/dates'
import { formatKm, formatLiters, formatLkr, formatNumber } from '@/lib/format'
import { toAppError } from '@/lib/errors'
import { useI18n } from '@/lib/i18n'
import { listVehicles } from '@/services/catalog'
import { getRates } from '@/services/settings'
import {
  findLogForDate,
  getPreviousOdometer,
  getVehicleLog,
  saveVehicleLog,
} from '@/services/vehicleLogs'
import {
  LOG_STATUSES,
  type LogStatus,
  type RateSnapshot,
  type Vehicle,
  type VehicleLog,
} from '@/types/models'

const EMPTY_VEHICLES: Vehicle[] = []
const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000

function FieldError({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p role="alert" className="mt-1 text-xs font-medium text-red-600">
      {message}
    </p>
  )
}

function isDriverEditLocked(log: VehicleLog | null, isDriver: boolean, uid: string): boolean {
  if (!isDriver || !log) return false
  if (log.createdBy !== uid) return true
  if (log.source !== 'app') return true
  if (!log.createdAt || typeof log.createdAt.toMillis !== 'function') return false
  return Date.now() - log.createdAt.toMillis() >= TWELVE_HOURS_MS
}

function DailyEntryForm({
  editId,
  log,
  vehicles,
  rates,
  onReloadLog,
}: {
  editId: string | null
  log: VehicleLog | null
  vehicles: Vehicle[]
  rates: RateSnapshot
  onReloadLog: () => void
}) {
  const { t, lang, locale } = useI18n()
  const profile = useProfile()
  const navigate = useNavigate()
  const params = useParams<{ logId?: string }>()
  const connectionStatus = useConnectionStatus()
  const isOffline = connectionStatus === 'offline'
  const isEdit = Boolean(editId)
  const isDriver = profile.role === 'driver'
  const today = todayBusinessDate()
  const editLocked = isDriverEditLocked(log, isDriver, profile.uid)

  const [businessDate, setBusinessDate] = useState(() => log?.businessDate ?? today)
  const [vehicleId, setVehicleId] = useState(
    () => log?.vehicleId ?? (isDriver ? profile.vehicleId ?? '' : ''),
  )
  const [status, setStatus] = useState<LogStatus>(() => log?.status ?? 'received')
  const [rentInput, setRentInput] = useState(() => (log ? String(log.vehicleRentLkr) : ''))
  const [odometerInput, setOdometerInput] = useState(() =>
    log && log.odometerReading !== null ? String(log.odometerReading) : '',
  )
  const [manualEnabled, setManualEnabled] = useState(() => log?.dayKmSource === 'manual')
  const [manualKmInput, setManualKmInput] = useState(() =>
    log?.dayKmSource === 'manual' && log.dayKm !== null ? String(log.dayKm) : '',
  )
  const [notes, setNotes] = useState(() => log?.notes ?? '')
  const [proof, setProof] = useState<ProofValue>(() =>
    log ? { url: log.proofUrl ?? null, path: log.proofStoragePath ?? null } : EMPTY_PROOF,
  )
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saveError, setSaveError] = useState<string | null>(null)
  const [successLines, setSuccessLines] = useState<string[]>([])
  const [pendingImplausible, setPendingImplausible] = useState(false)
  const [saving, setSaving] = useState(false)
  const [lookupNonce, setLookupNonce] = useState(0)
  const [dupIdOverride, setDupIdOverride] = useState<string | null>(null)

  const effectiveVehicleId = isDriver ? (profile.vehicleId ?? '') : vehicleId

  const prevQuery = useAsyncData(async () => {
    if (!effectiveVehicleId || !businessDate) return null
    try {
      return await getPreviousOdometer(effectiveVehicleId, businessDate, editId ?? undefined)
    } catch {
      return null
    }
  }, [effectiveVehicleId, businessDate, editId, lookupNonce])

  const previousOdometer = prevQuery.data
  const prevLoading = Boolean(effectiveVehicleId && businessDate) && prevQuery.loading

  const dupQuery = useAsyncData(async () => {
    if (!effectiveVehicleId || !businessDate || isEdit) return null
    try {
      const existing = await findLogForDate(effectiveVehicleId, businessDate)
      return existing?.id ?? null
    } catch {
      return null
    }
  }, [effectiveVehicleId, businessDate, isEdit, lookupNonce])

  const duplicateId = isEdit ? null : (dupIdOverride ?? dupQuery.data)

  /* ---------- live calculations (domain only) ---------- */
  const odometer = parseNumberInput(odometerInput)
  const rentNumber = parseNumberInput(rentInput)
  const manualAllowed = !isDriver
  const manualKm =
    manualEnabled && manualAllowed ? parseNumberInput(manualKmInput) : null
  const resolution = resolveDayKm({
    odometerReading: odometer,
    previousOdometerReading: previousOdometer,
    manualDayKm: manualKm,
  })
  const effectiveRates: RateSnapshot = log?.rateSnapshot ?? rates
  const economics = calculateDriverEconomics(resolution.dayKm, rentNumber ?? 0, effectiveRates)

  const selectedVehicle = vehicles.find((vehicle) => vehicle.id === effectiveVehicleId)
  const accountId =
    selectedVehicle?.accountId ?? (log && log.vehicleId === effectiveVehicleId ? log.accountId : '')

  const resolutionMessage =
    resolution.error === 'odometer_lower'
      ? t('entry.odometerLower')
      : resolution.error === 'odometer_missing_previous'
        ? t('entry.odometerMissingPrev')
        : resolution.error === 'odometer_invalid'
          ? t('entry.odometerInvalid')
          : null
  const showResolutionError =
    resolution.error !== null &&
    (odometerInput.trim() !== '' || (manualEnabled && manualKmInput.trim() !== ''))

  /* ---------- save ---------- */
  function translateErrors(fields: Record<string, string>, manual: boolean): Record<string, string> {
    const map: Record<string, string> = {
      businessDate: t('entry.dateInvalid'),
      vehicleId: t('entry.vehicleRequired'),
      accountId: t('entry.vehicleRequired'),
      vehicleRentLkr: t('entry.requiredAmount'),
      odometerReading: t('entry.odometerInvalid'),
      manualDayKm: t('entry.dayKmInvalid'),
      notes: manual ? t('entry.manualReasonRequired') : t('error.invalid'),
      proofUrl: t('entry.proofUrlInvalid'),
    }
    const out: Record<string, string> = {}
    for (const key of Object.keys(fields)) out[key] = map[key] ?? t('error.invalid')
    return out
  }

  async function handleSave(confirmImplausible: boolean) {
    if (editLocked) return
    setSaveError(null)
    setSuccessLines([])
    const nextErrors: Record<string, string> = {}

    const rent = parseNumberInput(rentInput)
    if (rent === null) nextErrors.vehicleRentLkr = t('entry.requiredAmount')
    if (!effectiveVehicleId) nextErrors.vehicleId = t('entry.vehicleRequired')
    if (!businessDate) nextErrors.businessDate = t('entry.dateInvalid')
    if (manualEnabled && manualAllowed && parseNumberInput(manualKmInput) === null) {
      nextErrors.manualDayKm = t('entry.dayKmInvalid')
    }
    if (isDriver && businessDate !== today && businessDate !== addDays(today, -1)) {
      nextErrors.businessDate = t('entry.dateLocked')
    }

    const candidate = {
      businessDate,
      vehicleId: effectiveVehicleId,
      accountId,
      status,
      vehicleRentLkr: rent ?? Number.NaN,
      odometerReading: parseNumberInput(odometerInput),
      manualDayKm: manualEnabled && manualAllowed ? parseNumberInput(manualKmInput) : null,
      notes,
      proofUrl: proof.url,
      proofStoragePath: proof.path,
      includeInAccountsLedger: log?.includeInAccountsLedger ?? true,
    }
    const parsed = vehicleLogInputSchema.safeParse(candidate)
    if (!parsed.success) {
      Object.assign(nextErrors, translateErrors(fieldErrors(parsed.error), candidate.manualDayKm !== null))
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      setPendingImplausible(false)
      return
    }
    setErrors({})

    setSaving(true)
    try {
      const result = await saveVehicleLog(
        { ...parsed.data!, ...(editId ? { id: editId } : {}) },
        { uid: profile.uid, allowManual: manualAllowed },
        { confirmImplausible },
      )
      setPendingImplausible(false)
      setDupIdOverride(null)

      const lines = [result.queuedOffline ? t('entry.savedOffline') : t('entry.saved')]
      if (result.transactionId) lines.push(t('entry.savedLinked'))
      if (result.recalculated) {
        lines.push(
          t('entry.recalcNotice', {
            date: formatBusinessDate(result.recalculated.businessDate, locale),
          }),
        )
      }
      setSuccessLines(lines)
      setLookupNonce((nonce) => nonce + 1)

      if (isEdit) {
        if (params.logId) {
          navigate('/logs')
        } else {
          onReloadLog()
        }
      } else if (isDriver) {
        setRentInput('')
        setOdometerInput('')
        setManualEnabled(false)
        setManualKmInput('')
        setNotes('')
        setProof(EMPTY_PROOF)
        setStatus('received')
        setBusinessDate(today)
      } else {
        setRentInput('')
        setOdometerInput('')
        setManualEnabled(false)
        setManualKmInput('')
        setNotes('')
        setProof(EMPTY_PROOF)
        setStatus('received')
      }
    } catch (reason) {
      const appError = toAppError(reason)
      switch (appError.code) {
        case 'duplicate_log': {
          const existingId = appError.details?.existingId
          if (typeof existingId === 'string') setDupIdOverride(existingId)
          break
        }
        case 'odometer_lower':
          setSaveError(t('entry.odometerLower'))
          break
        case 'odometer_missing_previous':
          setSaveError(t('entry.odometerMissingPrev'))
          break
        case 'odometer_invalid':
          setSaveError(t('entry.odometerInvalid'))
          break
        case 'implausible_distance':
          setPendingImplausible(true)
          break
        case 'permission':
          setSaveError(t('error.permission'))
          break
        case 'network':
          setSaveError(t('error.network'))
          break
        case 'not_found':
          setSaveError(t('entry.notFound'))
          break
        case 'invalid':
          setSaveError(t('error.invalid'))
          break
        default:
          setSaveError(t('entry.errorSave'))
      }
    } finally {
      setSaving(false)
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    void handleSave(false)
  }

  const title = isEdit ? t('logs.editTitle') : t('entry.title')
  const subtitle =
    isEdit && log
      ? t('entry.editing', { date: formatBusinessDate(log.businessDate, locale) })
      : t('entry.subtitle')
  const remainNegative = economics.driverNetRemainLkr !== null && economics.driverNetRemainLkr < 0
  const formDisabled = saving || editLocked

  return (
    <div className="space-y-5">
      <PageHeader
        title={title}
        subtitle={subtitle}
        icon="entry"
        actions={
          <>
            {isEdit && (
              <Link to={params.logId ? '/logs' : '/entry'} className="btn-secondary print:hidden">
                {t('common.back')}
              </Link>
            )}
            {!isDriver && (
              <Link to="/logs" className="btn-ghost hidden print:hidden sm:inline-flex">
                {t('nav.logs')}
              </Link>
            )}
          </>
        }
      />

      {isOffline && (
        <Notice tone="info">
          <p>{t('entry.offlineNotice')}</p>
        </Notice>
      )}

      {editLocked && (
        <Notice tone="warning">
          <p>{t('entry.driverEditLocked')}</p>
        </Notice>
      )}

      {successLines.length > 0 && (
        <Notice tone="success" onDismiss={() => setSuccessLines([])}>
          {successLines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </Notice>
      )}

      {duplicateId && !isEdit && (
        <Notice
          tone="warning"
          action={
            isDriver ? (
              <button
                type="button"
                className="btn-secondary min-h-9 px-3 text-xs"
                onClick={() => navigate(`/entry?edit=${duplicateId}`)}
              >
                {t('entry.editExisting')}
              </button>
            ) : (
              <Link to={`/logs/${duplicateId}/edit`} className="btn-secondary min-h-9 px-3 text-xs">
                {t('entry.editExisting')}
              </Link>
            )
          }
        >
          <p>{t('entry.duplicate')}</p>
        </Notice>
      )}

      {pendingImplausible && (
        <Notice
          tone="warning"
          action={
            <button
              type="button"
              className="btn-primary min-h-9 px-3 text-xs"
              disabled={formDisabled}
              onClick={() => void handleSave(true)}
            >
              {t('entry.implausibleConfirm')}
            </button>
          }
          onDismiss={() => setPendingImplausible(false)}
        >
          <p>{t('entry.implausible')}</p>
        </Notice>
      )}

      {saveError && <InlineError message={saveError} />}

      <form onSubmit={onSubmit} noValidate className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="card animate-pop relative overflow-hidden p-5 sm:p-7">
          <span aria-hidden className="absolute inset-x-0 top-0 h-2 bg-gradient-to-r from-teal-500 via-emerald-400 to-amber-400" />
          <h2 className="mb-5 flex items-center gap-3 text-lg font-black tracking-tight text-teal-950">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-teal-500 to-emerald-500 text-sm font-black text-white shadow-md shadow-teal-600/30">1</span>
            {t('entry.stepDetails')}
          </h2>
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="entry-date">
                {t('entry.date')}
              </label>
              <input
                id="entry-date"
                type="date"
                className="input"
                value={businessDate}
                disabled={formDisabled}
                max={isDriver ? today : undefined}
                min={isDriver ? addDays(today, -1) : undefined}
                onChange={(event) => {
                  setBusinessDate(event.target.value)
                  setDupIdOverride(null)
                  setErrors((prev) => ({ ...prev, businessDate: '' }))
                }}
              />
              <FieldError message={errors.businessDate} />
            </div>

            <div>
              <label className="label" htmlFor="entry-vehicle">
                {t('entry.vehicle')}
              </label>
              <select
                id="entry-vehicle"
                className="input"
                value={effectiveVehicleId}
                disabled={isDriver || formDisabled}
                onChange={(event) => {
                  setVehicleId(event.target.value)
                  setDupIdOverride(null)
                  setErrors((prev) => ({ ...prev, vehicleId: '' }))
                }}
              >
                <option value="">{t('entry.vehicle')}…</option>
                {log && !vehicles.some((v) => v.id === log.vehicleId) && (
                  <option value={log.vehicleId}>{log.vehicleId}</option>
                )}
                {vehicles.map((vehicle) => (
                  <option key={vehicle.id} value={vehicle.id}>
                    {vehicle.plateNumber}
                  </option>
                ))}
              </select>
              <FieldError message={errors.vehicleId} />
            </div>

            <div>
              <label className="label" htmlFor="entry-status">
                {t('entry.status')}
              </label>
              <select
                id="entry-status"
                className="input"
                value={status}
                disabled={formDisabled}
                onChange={(event) => setStatus(event.target.value as LogStatus)}
              >
                {LOG_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {t(
                      value === 'received'
                        ? 'entry.status.received'
                        : value === 'pending'
                          ? 'entry.status.pending'
                          : value === 'repair_day'
                            ? 'entry.status.repair_day'
                            : 'entry.status.leave',
                    )}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="label" htmlFor="entry-rent">
                {t('entry.rent')}
                {lang === 'en' && (
                  <span className="ml-1.5 font-normal text-slate-500">(මුදල)</span>
                )}
              </label>
              <input
                id="entry-rent"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                className="input tnum border-amber-300/70 bg-amber-50/70 py-4 text-2xl font-black text-teal-950 focus:border-amber-400 focus:ring-amber-300/50"
                placeholder="0"
                value={rentInput}
                disabled={formDisabled}
                onChange={(event) => {
                  setRentInput(event.target.value)
                  setErrors((prev) => ({ ...prev, vehicleRentLkr: '' }))
                }}
              />
              <FieldError message={errors.vehicleRentLkr} />
            </div>

            <div>
              <label className="label" htmlFor="entry-odometer">
                {t('entry.odometer')}
                {lang === 'en' && (
                  <span className="ml-1.5 font-normal text-slate-500">(මනු කියැවීම)</span>
                )}
              </label>
              <input
                id="entry-odometer"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                className="input tnum border-sky-300/70 bg-sky-50/70 py-4 text-2xl font-black text-teal-950 focus:border-sky-400 focus:ring-sky-300/50"
                value={odometerInput}
                disabled={formDisabled}
                onChange={(event) => {
                  setOdometerInput(event.target.value)
                  setErrors((prev) => ({ ...prev, odometerReading: '' }))
                }}
              />
              <FieldError message={errors.odometerReading} />
              <p className="mt-1 text-xs text-slate-500">
                {t('entry.previousOdometer')}:{' '}
                <span className="font-medium text-slate-700 tnum">
                  {prevLoading
                    ? '…'
                    : previousOdometer !== null
                      ? formatNumber(previousOdometer, 0)
                      : t('entry.noPrevious')}
                </span>
              </p>
            </div>

            <div>
              <p className="label">{t('entry.dayKm')}</p>
              <div className="tnum flex min-h-[4.25rem] items-center rounded-2xl border-2 border-emerald-200 bg-gradient-to-r from-emerald-50 to-teal-50 px-4 text-2xl font-black text-emerald-800">
                {resolution.dayKm !== null ? formatKm(resolution.dayKm) : '—'}
                {resolution.source === 'manual' && (
                  <span className="ml-2.5 rounded-full bg-amber-300 px-2.5 py-1 text-[11px] font-black text-amber-950">
                    {t('logs.manual')}
                  </span>
                )}
              </div>
            </div>
          </div>

          {showResolutionError && resolutionMessage && (
            <p
              role="alert"
              className={`mt-3 rounded-2xl px-3 py-2 text-sm ${
                resolution.error === 'odometer_missing_previous' && manualAllowed
                  ? 'bg-amber-50 text-amber-900'
                  : 'bg-red-50 text-red-700'
              }`}
            >
              {resolutionMessage}
            </p>
          )}

          {manualAllowed && (
            <div className="mt-5 rounded-3xl border-2 border-dashed border-amber-300 bg-amber-50/70 p-4">
              <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm font-medium text-teal-950/85">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-teal-900/15 accent-teal-600"
                  checked={manualEnabled}
                  disabled={formDisabled}
                  onChange={(event) => {
                    setManualEnabled(event.target.checked)
                    if (!event.target.checked) setManualKmInput('')
                  }}
                />
                {t('entry.manualToggle')}
              </label>
              {manualEnabled && (
                <div className="mt-2">
                  <label className="label text-xs" htmlFor="entry-manual-km">
                    {t('entry.manualDayKm')}
                  </label>
                  <input
                    id="entry-manual-km"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    className="input tnum"
                    value={manualKmInput}
                    disabled={formDisabled}
                    onChange={(event) => {
                      setManualKmInput(event.target.value)
                      setErrors((prev) => ({ ...prev, manualDayKm: '' }))
                    }}
                  />
                  <FieldError message={errors.manualDayKm} />
                  <p className="mt-1 text-xs text-slate-500">{t('entry.manualHelp')}</p>
                </div>
              )}
            </div>
          )}

          <h2 className="mb-4 mt-8 flex items-center gap-3 text-lg font-black tracking-tight text-teal-950">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 text-sm font-black text-white shadow-md shadow-orange-500/30">2</span>
            {t('entry.stepProof')}
          </h2>
          <div>
            <label className="label" htmlFor="entry-notes">
              {t('entry.notes')}
            </label>
            <textarea
              id="entry-notes"
              rows={3}
              className="input min-h-20 resize-y"
              value={notes}
              disabled={formDisabled}
              placeholder={manualEnabled ? t('entry.manualReason') : undefined}
              onChange={(event) => {
                setNotes(event.target.value)
                setErrors((prev) => ({ ...prev, notes: '' }))
              }}
            />
            <FieldError message={errors.notes} />
          </div>

          <div className="mt-4">
            <p className="label">
              {t('entry.proof')}
              {lang === 'en' && (
                <span className="ml-1.5 font-normal text-slate-500">(සනාත කිරීම)</span>
              )}
            </p>
            <ProofInput
              value={proof}
              onChange={(next) => {
                setProof(next)
                setErrors((prev) => ({ ...prev, proofUrl: '' }))
              }}
              uid={profile.uid}
              disabled={formDisabled}
              idPrefix="entry-proof"
            />
            <FieldError message={errors.proofUrl} />
          </div>

          <div className="sticky bottom-24 z-10 -mx-2 mt-6 rounded-[1.6rem] bg-white/90 p-2 shadow-[0_18px_40px_-18px_rgba(4,80,64,0.5)] ring-1 ring-teal-900/10 backdrop-blur lg:static lg:mx-0 lg:bg-transparent lg:p-0 lg:shadow-none lg:ring-0 lg:backdrop-blur-none">
            <button type="submit" className="btn-primary min-h-14 w-full text-base lg:w-auto lg:min-w-48" disabled={formDisabled}>
              <Icon name="check" className="h-5 w-5" />
              {saving ? t('common.saving') : t('common.save')}
            </button>
          </div>
        </section>

        <aside className="card animate-pop overflow-hidden lg:sticky lg:top-28">
          <div className="relative overflow-hidden bg-gradient-to-r from-teal-600 via-emerald-500 to-sky-500 px-5 py-4">
            <h2 className="flex items-center gap-2 text-base font-black tracking-tight text-white"><Icon name="coins" className="h-5 w-5" />{t('entry.calc')}</h2>
          </div>
          <dl className="divide-y divide-teal-900/5">
            <div className="flex items-center justify-between gap-3 px-5 py-3.5">
              <dt className="text-sm font-bold text-slate-500">{t('entry.dayKm')}</dt>
              <dd className="tnum text-base font-extrabold text-teal-950">
                {resolution.dayKm !== null ? formatKm(resolution.dayKm) : '—'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 px-5 py-3.5">
              <dt className="text-sm font-bold text-slate-500">{t('entry.petrol')}</dt>
              <dd className="tnum text-base font-extrabold text-teal-950">
                {formatLiters(economics.petrolSpendLiters)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 px-5 py-3.5">
              <dt className="text-sm font-bold text-slate-500">{t('entry.driverGross')}</dt>
              <dd className="tnum text-base font-extrabold text-teal-950">
                {formatLkr(economics.driverGrossIncomeLkr)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 px-5 py-3.5">
              <dt className="text-sm font-bold text-slate-500">{t('entry.fuelCost')}</dt>
              <dd className="tnum text-base font-extrabold text-teal-950">
                {formatLkr(economics.fuelCostLkr)}
              </dd>
            </div>
            <div className="bg-gradient-to-r from-emerald-50 via-teal-50 to-amber-50 px-5 py-4">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-sm font-extrabold text-teal-950">{t('entry.remain')}</dt>
                <dd
                  className={`tnum text-2xl font-black tracking-tight ${
                    remainNegative ? 'text-rose-600' : 'text-emerald-700'
                  }`}
                >
                  {formatLkr(economics.driverNetRemainLkr)}
                </dd>
              </div>
              {remainNegative && (
                <p className="mt-1.5 rounded-xl bg-red-50 px-2.5 py-1.5 text-xs text-red-700">
                  {t('entry.remainNegative')}
                </p>
              )}
            </div>
          </dl>
          <div className="border-t border-teal-900/5 px-5 py-4">
            <p className="text-xs text-slate-500">
              {t('entry.rateSnapshot', {
                eff: effectiveRates.fuelEfficiencyKmPerLiter,
                rate: effectiveRates.driverRatePerKmLkr,
                fuel: effectiveRates.fuelPricePerLiterLkr,
              })}
            </p>
            {isEdit && log && (
              <p className="mt-1 text-xs text-slate-500">
                {t('logs.ledger')}: {log.includeInAccountsLedger ? t('logs.ledgerYes') : t('logs.ledgerNo')}
              </p>
            )}
          </div>
        </aside>
      </form>
    </div>
  )
}

export function DailyEntryPage() {
  const { t } = useI18n()
  const profile = useProfile()
  const params = useParams<{ logId?: string }>()
  const [searchParams] = useSearchParams()
  const editId = params.logId ?? searchParams.get('edit') ?? null
  const isEdit = Boolean(editId)
  const isDriver = profile.role === 'driver'

  const logQuery = useAsyncData(
    async () => (editId ? getVehicleLog(editId) : null),
    [editId],
  )
  const vehiclesQuery = useAsyncData(() => listVehicles(false), [])
  const ratesQuery = useAsyncData(async () => {
    try {
      return await getRates()
    } catch {
      return null
    }
  }, [])

  const log = logQuery.data ?? null
  const vehicles = vehiclesQuery.data ?? EMPTY_VEHICLES
  const rates: RateSnapshot = ratesQuery.data ?? DEFAULT_RATES

  if (isEdit && logQuery.loading && !logQuery.data) {
    return (
      <div>
        <PageHeader title={t('logs.editTitle')} subtitle={t('entry.subtitle')} icon="entry" />
        <LoadingState />
      </div>
    )
  }
  if (isEdit && logQuery.error) {
    return (
      <div>
        <PageHeader title={t('logs.editTitle')} subtitle={t('entry.subtitle')} icon="entry" />
        <ErrorState message={t('entry.loadError')} onRetry={logQuery.reload} />
      </div>
    )
  }
  if (isEdit && !logQuery.loading && !logQuery.data) {
    return (
      <div>
        <PageHeader title={t('logs.editTitle')} subtitle={t('entry.subtitle')} icon="entry" />
        <EmptyState title={t('entry.notFound')} />
      </div>
    )
  }
  if (vehiclesQuery.error && vehicles.length === 0) {
    return (
      <div>
        <PageHeader title={t('entry.title')} subtitle={t('entry.subtitle')} icon="entry" />
        <ErrorState message={t(errorMessageKey(vehiclesQuery.error))} onRetry={vehiclesQuery.reload} />
      </div>
    )
  }
  if (!isEdit && vehiclesQuery.loading && !vehiclesQuery.data) {
    return (
      <div>
        <PageHeader title={t('entry.title')} subtitle={t('entry.subtitle')} icon="entry" />
        <LoadingState />
      </div>
    )
  }
  const driverMissingVehicle =
    isDriver &&
    (!profile.vehicleId ||
      (vehiclesQuery.data !== null && !vehicles.some((v) => v.id === profile.vehicleId)))
  if (!isEdit && vehiclesQuery.data !== null && (vehicles.length === 0 || driverMissingVehicle)) {
    return (
      <div>
        <PageHeader title={t('entry.title')} subtitle={t('entry.subtitle')} icon="entry" />
        <EmptyState
          title={driverMissingVehicle ? t('entry.driverVehicleMissing') : t('entry.noVehicles')}
        />
      </div>
    )
  }

  return (
    <DailyEntryForm
      key={`${editId ?? 'new'}:${log?.id ?? ''}`}
      editId={editId}
      log={log}
      vehicles={vehicles}
      rates={rates}
      onReloadLog={logQuery.reload}
    />
  )
}
