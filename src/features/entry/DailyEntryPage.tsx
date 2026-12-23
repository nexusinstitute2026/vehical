import { useEffect, useRef, useState, type FormEvent } from 'react'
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
import {
  calculateDriverEconomics,
  DEFAULT_DAILY_RENT_LKR,
  DEFAULT_RATES,
  ratesForDate,
  resolveDayKm,
} from '@/domain/calc'
import { listUnpaidRentDays, suggestExtraRentAllocation } from '@/domain/driverAccount'
import { fieldErrors, parseNumberInput, vehicleLogInputSchema } from '@/domain/schemas'
import { addDays, formatBusinessDate, isBusinessDate, todayBusinessDate } from '@/lib/dates'
import { formatKm, formatLiters, formatLkr, formatNumber } from '@/lib/format'
import { toAppError } from '@/lib/errors'
import { useI18n } from '@/lib/i18n'
import { listVehicles } from '@/services/catalog'
import { listDrivers } from '@/services/drivers'
import { driverStatus, pickerDrivers } from '@/domain/entityStatus'
import { DriverEntryPage } from '@/features/driver/DriverEntryPage'
import { getRates, listRateHistory } from '@/services/settings'
import {
  applyExtraRentPayments,
  findLogForDate,
  getPreviousOdometer,
  getVehicleLog,
  listLogsForVehicle,
  saveVehicleLog,
} from '@/services/vehicleLogs'
import {
  LOG_STATUSES,
  type DriverProfile,
  type LogStatus,
  type RateSnapshot,
  type Vehicle,
  type VehicleLog,
} from '@/types/models'

const EMPTY_VEHICLES: Vehicle[] = []
const EMPTY_DRIVERS: DriverProfile[] = []
const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000

function FieldError({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p role="alert" className="mt-1 text-xs font-medium text-danger">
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
  drivers,
  rates,
  rateHistory,
  onReloadLog,
  initialDate,
  initialVehicleId,
  initialStatus,
  focusAmount,
}: {
  editId: string | null
  log: VehicleLog | null
  vehicles: Vehicle[]
  drivers: DriverProfile[]
  rates: RateSnapshot & { defaultDailyRentLkr?: number; effectiveFrom?: string; updatedAt?: unknown }
  rateHistory: (RateSnapshot & { effectiveFrom: string; changedAt?: unknown })[]
  onReloadLog: () => void
  /** Prefilled date from a Daily Income "Not entered" row (Phase 3). */
  initialDate?: string | null
  initialVehicleId?: string | null
  /** e.g. Mark as received opens the edit form with status already received. */
  initialStatus?: LogStatus | null
  focusAmount?: boolean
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

  const [businessDate, setBusinessDate] = useState(() => {
    if (log) return log.businessDate
    // Drivers may only enter today/yesterday; ignore a prefill outside that.
    if (
      initialDate &&
      (!isDriver || initialDate === today || initialDate === addDays(today, -1))
    ) {
      return initialDate
    }
    return today
  })
  const [vehicleId, setVehicleId] = useState(
    () =>
      log?.vehicleId ??
      (isDriver
        ? profile.vehicleId ?? ''
        : initialVehicleId && vehicles.some((v) => v.id === initialVehicleId)
          ? initialVehicleId
          : ''),
  )
  const [status, setStatus] = useState<LogStatus>(() => initialStatus ?? log?.status ?? 'received')
  const [driverChoice, setDriverChoice] = useState<string | null>(null)
  const rentRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (focusAmount) {
      rentRef.current?.focus()
      rentRef.current?.select()
    }
  }, [focusAmount])
  const defaultDailyRent = rates.defaultDailyRentLkr ?? DEFAULT_DAILY_RENT_LKR
  const [rentInput, setRentInput] = useState(() =>
    log ? String(log.vehicleRentLkr) : String(defaultDailyRent),
  )
  const [odometerInput, setOdometerInput] = useState(() =>
    log && log.odometerReading !== null ? String(log.odometerReading) : '',
  )
  const [manualEnabled, setManualEnabled] = useState(() => log?.dayKmSource === 'manual')
  const [manualKmInput, setManualKmInput] = useState(() =>
    log?.dayKmSource === 'manual' && log.dayKm !== null ? String(log.dayKm) : '',
  )
  const [settlementMode, setSettlementMode] = useState<
    'cash' | 'deduct' | 'not_paid' | 'split'
  >(() => {
    if (initialStatus === 'received') return 'cash'
    if (!log) return 'cash'
    const offset = log.rentOffsetLkr ?? 0
    const cash = log.rentCashReceivedLkr ?? (log.status === 'received' ? log.vehicleRentLkr : 0)
    if (offset > 0 && cash > 0) return 'split'
    if (offset > 0 && offset >= log.vehicleRentLkr) return 'deduct'
    if (offset > 0) return 'split'
    if (cash > 0 && cash < log.vehicleRentLkr) return 'split'
    if (cash === 0 && log.vehicleRentLkr > 0) return 'not_paid'
    return 'cash'
  })
  const [settlementCashInput, setSettlementCashInput] = useState(() =>
    log?.rentCashReceivedLkr != null ? String(log.rentCashReceivedLkr) : '',
  )
  const [settlementDeductInput, setSettlementDeductInput] = useState(() =>
    log?.rentOffsetLkr != null ? String(log.rentOffsetLkr) : '',
  )
  // Extra cash received above today's daily rent (e.g. driver paying yesterday's shortfall today).
  const [extraAllocEdits, setExtraAllocEdits] = useState<Record<string, string> | null>(null)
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

  const unpaidQuery = useAsyncData(async () => {
    if (isDriver || !effectiveVehicleId) return []
    try {
      const logs = await listLogsForVehicle(effectiveVehicleId, { from: null, to: null })
      return listUnpaidRentDays(logs, editId)
    } catch {
      return []
    }
  }, [isDriver, effectiveVehicleId, editId, lookupNonce])
  const unpaidDays = unpaidQuery.data ?? []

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
  const effectiveRates: RateSnapshot = log?.rateSnapshot
    ? log.rateSnapshot
    : rates.effectiveFrom
      ? ratesForDate(rateHistory, { ...rates, effectiveFrom: rates.effectiveFrom }, businessDate).rates
      : rates
  const economics = calculateDriverEconomics(resolution.dayKm, rentNumber ?? 0, effectiveRates)

  const selectedVehicle = vehicles.find((vehicle) => vehicle.id === effectiveVehicleId)
  const effectiveDriverId =
    driverChoice !== null
      ? driverChoice || null
      : (log?.driverId ?? selectedVehicle?.currentDriverId ?? null)
  const accountId =
    selectedVehicle?.accountId ?? (log && log.vehicleId === effectiveVehicleId ? log.accountId : '')

  // Extra cash received above today's rent when Admin/Manager enters cash in Cash or Split mode.
  const cashEnteredForExtra =
    !isDriver &&
    (status === 'received' || status === 'pending') &&
    (settlementMode === 'cash' || settlementMode === 'split') &&
    settlementCashInput.trim() !== ''
      ? parseNumberInput(settlementCashInput)
      : null
  const deductEnteredForExtra =
    !isDriver && settlementMode === 'split' ? (parseNumberInput(settlementDeductInput) ?? 0) : 0
  const extraReceivedLkr =
    rentNumber !== null &&
    cashEnteredForExtra !== null &&
    cashEnteredForExtra + deductEnteredForExtra > rentNumber + 0.01
      ? Math.max(0, cashEnteredForExtra + deductEnteredForExtra - rentNumber)
      : 0
  const suggestedAlloc =
    extraReceivedLkr > 0 ? suggestExtraRentAllocation(unpaidDays, extraReceivedLkr) : {}
  const effectiveExtraAlloc: Record<string, string> =
    extraAllocEdits ??
    Object.fromEntries(Object.entries(suggestedAlloc).map(([k, v]) => [k, String(v)]))
  const totalExtraAllocated = unpaidDays.reduce((sum, day) => {
    const val = parseNumberInput(effectiveExtraAlloc[day.logId] ?? '')
    return sum + (val && val > 0 ? Math.min(val, day.owedLkr) : 0)
  }, 0)
  const extraUnassignedLkr = Math.max(0, extraReceivedLkr - totalExtraAllocated)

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
      rentOffsetLkr: t('entry.settlementInvalid'),
      rentCashReceivedLkr: t('entry.settlementInvalid'),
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

    const settlementAmounts = (() => {
      if (isDriver || rent === null || status === 'repair_day' || status === 'leave') {
        return { rentCashReceivedLkr: undefined, rentOffsetLkr: undefined }
      }
      switch (settlementMode) {
        case 'cash': {
          if (settlementCashInput.trim() === '') {
            return { rentCashReceivedLkr: rent, rentOffsetLkr: 0 }
          }
          const rawCash = parseNumberInput(settlementCashInput) ?? 0
          return {
            rentCashReceivedLkr: rawCash > rent + 0.01 ? rent : rawCash,
            rentOffsetLkr: 0,
          }
        }
        case 'deduct':
          return { rentCashReceivedLkr: 0, rentOffsetLkr: rent }
        case 'not_paid':
          return { rentCashReceivedLkr: 0, rentOffsetLkr: 0 }
        case 'split': {
          const rawCash = parseNumberInput(settlementCashInput) ?? 0
          const rawDeduct = parseNumberInput(settlementDeductInput) ?? 0
          // When cash exceeds today's rent, cap today's log at rent − deduct;
          // the excess is applied to selected earlier unpaid days below.
          const cappedCash =
            rawCash + rawDeduct > rent + 0.01 && rawDeduct <= rent + 0.01
              ? Math.max(0, rent - rawDeduct)
              : rawCash
          return {
            rentCashReceivedLkr: cappedCash,
            rentOffsetLkr: rawDeduct,
          }
        }
      }
    })()
    const extraToApply =
      !isDriver &&
      rent !== null &&
      (settlementMode === 'cash' || settlementMode === 'split') &&
      settlementCashInput.trim() !== '' &&
      (parseNumberInput(settlementCashInput) ?? 0) +
        (settlementMode === 'split' ? (parseNumberInput(settlementDeductInput) ?? 0) : 0) >
        rent + 0.01
        ? unpaidDays
            .map((day) => {
              const val = parseNumberInput(effectiveExtraAlloc[day.logId] ?? '')
              return { logId: day.logId, amountLkr: val && val > 0 ? Math.min(val, day.owedLkr) : 0 }
            })
            .filter((item) => item.amountLkr > 0.009)
        : []
    if (
      settlementAmounts.rentCashReceivedLkr !== undefined &&
      settlementAmounts.rentOffsetLkr !== undefined &&
      rent !== null &&
      settlementAmounts.rentCashReceivedLkr + settlementAmounts.rentOffsetLkr > rent + 0.01
    ) {
      nextErrors.rentOffsetLkr = t('entry.settlementInvalid')
    }

    const candidate = {
      ...settlementAmounts,
      businessDate,
      vehicleId: effectiveVehicleId,
      driverId: effectiveDriverId,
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
      let extraAppliedTotal = 0
      if (extraToApply.length > 0) {
        extraAppliedTotal = await applyExtraRentPayments(extraToApply, profile.uid, businessDate)
      }
      setPendingImplausible(false)
      setDupIdOverride(null)

      const lines = [result.queuedOffline ? t('entry.savedOffline') : t('entry.saved')]
      if (result.transactionId) lines.push(t('entry.savedLinked'))
      if (extraAppliedTotal > 0) {
        lines.push(t('entry.extraAppliedDone', { amount: formatLkr(extraAppliedTotal) }))
      }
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
          navigate('/daily')
        } else {
          onReloadLog()
        }
      } else if (isDriver) {
        setRentInput(String(defaultDailyRent))
        setOdometerInput('')
        setManualEnabled(false)
        setManualKmInput('')
        setNotes('')
        setProof(EMPTY_PROOF)
        setStatus('received')
        setBusinessDate(today)
      } else {
        setRentInput(String(defaultDailyRent))
        setOdometerInput('')
        setManualEnabled(false)
        setManualKmInput('')
        setNotes('')
        setProof(EMPTY_PROOF)
        setStatus('received')
        setSettlementMode('cash')
        setSettlementCashInput('')
        setSettlementDeductInput('')
        setExtraAllocEdits(null)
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
        case 'offset_exceeds_owed': {
          const owed = appError.details?.owedLkr
          setSaveError(
            t('entry.offsetExceedsOwed', {
              amount: formatLkr(typeof owed === 'number' ? owed : null),
            }),
          )
          break
        }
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
              <Link to={params.logId ? '/daily' : '/daily/add'} className="btn-secondary print:hidden">
                {t('common.back')}
              </Link>
            )}
            {!isDriver && (
              <Link to="/daily" className="btn-ghost hidden print:hidden sm:inline-flex">
                {t('nav.dailyIncome')}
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
                onClick={() => navigate(`/daily/add?edit=${duplicateId}`)}
              >
                {t('entry.editExisting')}
              </button>
            ) : (
              <Link to={`/daily/${duplicateId}/edit`} className="btn-secondary min-h-9 px-3 text-xs">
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
        <section className="card animate-fade-up stagger-1 p-4 sm:p-6">
          <h2 className="mb-5 flex items-center gap-3 font-display text-xl font-medium text-ink-900">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-subtle text-[13px] font-semibold text-ink-700 ring-1 ring-line">1</span>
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

            {!isDriver && (
              <div>
                <label className="label" htmlFor="entry-driver">
                  {t('entry.driver')}
                </label>
                <select
                  id="entry-driver"
                  className="input"
                  value={effectiveDriverId ?? ''}
                  disabled={formDisabled}
                  onChange={(event) => setDriverChoice(event.target.value)}
                >
                  <option value="">{t('entry.noDriver')}</option>
                  {pickerDrivers(drivers, effectiveDriverId).map((driver) => (
                    <option key={driver.id} value={driver.id}>
                      {driver.name}
                      {driverStatus(driver) !== 'active'
                        ? ` (${t(`entity.status.${driverStatus(driver)}`)})`
                        : ''}
                    </option>
                  ))}
                  {effectiveDriverId &&
                    !drivers.some((driver) => driver.id === effectiveDriverId) && (
                      <option value={effectiveDriverId}>{effectiveDriverId}</option>
                    )}
                </select>
                <p className="mt-1 text-xs text-ink-500">{t('entry.driverHelp')}</p>
              </div>
            )}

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
                  <span className="ml-1.5 font-normal text-ink-500">(මුදල)</span>
                )}
              </label>
              <input
                ref={rentRef}
                id="entry-rent"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                className="input tnum min-h-14 text-xl font-semibold"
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

            {!isDriver && (status === 'received' || status === 'pending') && (
              <div className="sm:col-span-2">
                <p className="label">{t('entry.settlement')}</p>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('entry.settlement')}>
                  {(
                    [
                      ['cash', 'entry.settlementCash'],
                      ['deduct', 'entry.settlementDeduct'],
                      ['not_paid', 'entry.settlementNotPaid'],
                      ['split', 'entry.settlementSplit'],
                    ] as const
                  ).map(([mode, labelKey]) => (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={settlementMode === mode}
                      disabled={formDisabled}
                      onClick={() => setSettlementMode(mode)}
                      className={
                        settlementMode === mode
                          ? 'btn-primary min-h-9 px-3 text-xs'
                          : 'btn-secondary min-h-9 px-3 text-xs'
                      }
                    >
                      {t(labelKey)}
                    </button>
                  ))}
                </div>
                {settlementMode === 'cash' && (
                  <div className="mt-3 max-w-xs">
                    <label className="label text-xs" htmlFor="entry-cash-today">
                      {t('driver.cashPaidLabel')}
                    </label>
                    <input
                      id="entry-cash-today"
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      className="input tnum"
                      placeholder={rentNumber !== null ? String(rentNumber) : String(defaultDailyRent)}
                      value={settlementCashInput}
                      disabled={formDisabled}
                      onChange={(event) => {
                        setSettlementCashInput(event.target.value)
                        setExtraAllocEdits(null)
                      }}
                    />
                    <p className="mt-1 text-xs text-ink-500">{t('driver.cashPaidHelp')}</p>
                  </div>
                )}
                {settlementMode === 'split' && (
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="label text-xs" htmlFor="entry-settlement-cash">
                        {t('entry.settlementCashAmount')}
                      </label>
                      <input
                        id="entry-settlement-cash"
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        className="input tnum"
                        placeholder="0"
                        value={settlementCashInput}
                        disabled={formDisabled}
                        onChange={(event) => {
                          setSettlementCashInput(event.target.value)
                          setExtraAllocEdits(null)
                        }}
                      />
                    </div>
                    <div>
                      <label className="label text-xs" htmlFor="entry-settlement-deduct">
                        {t('entry.settlementDeductAmount')}
                      </label>
                      <input
                        id="entry-settlement-deduct"
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        className="input tnum"
                        placeholder="0"
                        value={settlementDeductInput}
                        disabled={formDisabled}
                        onChange={(event) => setSettlementDeductInput(event.target.value)}
                      />
                    </div>
                  </div>
                )}
                <p className="mt-1.5 text-xs text-ink-500">{t('entry.settlementHelp')}</p>
                {rentNumber !== null &&
                  rentNumber > 0 &&
                  (() => {
                    const cashPart =
                      settlementMode === 'cash'
                        ? settlementCashInput.trim() === ''
                          ? rentNumber
                          : Math.min(rentNumber, parseNumberInput(settlementCashInput) ?? 0)
                        : settlementMode === 'split'
                          ? (parseNumberInput(settlementCashInput) ?? 0)
                          : 0
                    const deductPart =
                      settlementMode === 'deduct'
                        ? rentNumber
                        : settlementMode === 'split'
                          ? (parseNumberInput(settlementDeductInput) ?? 0)
                          : 0
                    const stillOwed = Math.max(0, rentNumber - cashPart - deductPart)
                    return stillOwed > 0 ? (
                      <p className="mt-1 text-xs font-medium text-warning">
                        {t('entry.settlementStillOwed', { amount: formatLkr(stillOwed) })}
                      </p>
                    ) : null
                  })()}
                {extraReceivedLkr > 0 && (
                  <div className="mt-3 space-y-2 rounded-xl border border-brand-200 bg-brand-50 p-3">
                    <p className="text-sm font-semibold text-ink-900">
                      {t('entry.extraReceivedTitle', { amount: formatLkr(extraReceivedLkr) })}
                    </p>
                    <p className="text-xs text-ink-700">{t('entry.extraReceivedHelp')}</p>
                    {unpaidDays.length === 0 ? (
                      <p className="text-xs text-ink-500">{t('entry.extraReceivedNone')}</p>
                    ) : (
                      <ul className="space-y-2">
                        {unpaidDays.map((day) => {
                          const valStr = effectiveExtraAlloc[day.logId] ?? ''
                          const checked = (parseNumberInput(valStr) ?? 0) > 0
                          return (
                            <li
                              key={day.logId}
                              className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2"
                            >
                              <input
                                type="checkbox"
                                className="h-4 w-4 accent-primary"
                                checked={checked}
                                onChange={(event) => {
                                  const next = { ...effectiveExtraAlloc }
                                  next[day.logId] = event.target.checked
                                    ? String(Math.min(day.owedLkr, extraUnassignedLkr + (parseNumberInput(valStr) ?? 0)))
                                    : ''
                                  setExtraAllocEdits(next)
                                }}
                              />
                              <span className="min-w-0 flex-1 text-xs font-medium text-ink-900">
                                {formatBusinessDate(day.businessDate, locale)} ·{' '}
                                <span className="tnum text-warning">
                                  {t('entry.extraReceivedOwed', { amount: formatLkr(day.owedLkr) })}
                                </span>
                              </span>
                              <input
                                type="text"
                                inputMode="decimal"
                                className="input tnum min-h-9 w-28 text-sm"
                                placeholder="0"
                                value={valStr}
                                onChange={(event) =>
                                  setExtraAllocEdits({
                                    ...effectiveExtraAlloc,
                                    [day.logId]: event.target.value,
                                  })
                                }
                              />
                            </li>
                          )
                        })}
                      </ul>
                    )}
                    {extraUnassignedLkr > 0.01 && (
                      <p className="tnum text-xs font-medium text-warning">
                        {t('entry.extraReceivedRemaining', { amount: formatLkr(extraUnassignedLkr) })}
                      </p>
                    )}
                  </div>
                )}
                <FieldError message={errors.rentOffsetLkr} />
              </div>
            )}

            <div>
              <label className="label" htmlFor="entry-odometer">
                {t('entry.odometer')}
                {lang === 'en' && (
                  <span className="ml-1.5 font-normal text-ink-500">(මනු කියැවීම)</span>
                )}
              </label>
              <input
                id="entry-odometer"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                className="input tnum min-h-14 text-xl font-semibold"
                value={odometerInput}
                disabled={formDisabled}
                onChange={(event) => {
                  setOdometerInput(event.target.value)
                  setErrors((prev) => ({ ...prev, odometerReading: '' }))
                }}
              />
              <FieldError message={errors.odometerReading} />
              <p className="mt-1 text-xs text-ink-500">
                {t('entry.previousOdometer')}:{' '}
                <span className="font-medium text-ink-700 tnum">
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
              <div className="tnum flex min-h-14 items-center rounded-lg border border-line bg-subtle px-3 text-xl font-semibold text-ink-900">
                {resolution.dayKm !== null ? formatKm(resolution.dayKm) : '—'}
                {resolution.source === 'manual' && (
                  <span className="ml-2.5 rounded-md bg-warning-soft px-2 py-0.5 text-xs font-medium text-warning">
                    {t('logs.manual')}
                  </span>
                )}
              </div>
            </div>
          </div>

          {showResolutionError && resolutionMessage && (
            <p
              role="alert"
              className={`mt-3 rounded-lg px-3 py-2.5 text-sm ${
                resolution.error === 'odometer_missing_previous' && manualAllowed
                  ? 'border border-warning/25 bg-warning-soft text-warning'
                  : 'border border-danger/25 bg-danger-soft text-danger'
              }`}
            >
              {resolutionMessage}
            </p>
          )}

          {manualAllowed && (
            <div className="mt-5 rounded-xl border border-dashed border-warning/40 bg-warning-soft p-4">
              <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm font-medium text-ink-900">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-line accent-primary-container"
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
                  <p className="mt-1 text-xs text-ink-500">{t('entry.manualHelp')}</p>
                </div>
              )}
            </div>
          )}

          <h2 className="mb-4 mt-8 flex items-center gap-3 font-display text-xl font-medium text-ink-900">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-subtle text-[13px] font-semibold text-ink-700 ring-1 ring-line">2</span>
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
                <span className="ml-1.5 font-normal text-ink-500">(සනාත කිරීම)</span>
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

          <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 mt-6 rounded-2xl border border-line bg-surface p-2 shadow-lg lg:static lg:border-0 lg:p-0 lg:shadow-none">
            <button type="submit" className="btn-primary min-h-12 w-full lg:w-auto lg:min-w-44" disabled={formDisabled}>
              <Icon name="check" className="h-5 w-5" />
              {saving ? t('common.saving') : t('common.save')}
            </button>
          </div>
        </section>

        <aside className="card animate-fade-up stagger-2 overflow-hidden lg:sticky lg:top-20">
          <div className="relative overflow-hidden bg-primary px-5 py-4">
            <h2 className="flex items-center gap-2 font-display text-lg font-medium text-on-primary"><Icon name="coins" className="h-5 w-5" />{t('entry.calc')}</h2>
          </div>
          <dl className="divide-y divide-line">
            <div className="flex items-center justify-between gap-3 px-5 py-3.5">
              <dt className="text-sm text-ink-500">{t('entry.dayKm')}</dt>
              <dd className="tnum text-sm font-medium text-ink-900">
                {resolution.dayKm !== null ? formatKm(resolution.dayKm) : '—'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 px-5 py-3.5">
              <dt className="text-sm text-ink-500">{t('entry.petrol')}</dt>
              <dd className="tnum text-sm font-medium text-ink-900">
                {formatLiters(economics.petrolSpendLiters)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 px-5 py-3.5">
              <dt className="text-sm text-ink-500">{t('entry.driverGross')}</dt>
              <dd className="tnum text-sm font-medium text-ink-900">
                {formatLkr(economics.driverGrossIncomeLkr)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 px-5 py-3.5">
              <dt className="text-sm text-ink-500">{t('entry.fuelCost')}</dt>
              <dd className="tnum text-sm font-medium text-ink-900">
                {formatLkr(economics.fuelCostLkr)}
              </dd>
            </div>
            <div className="bg-primary-soft px-5 py-4">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-sm font-semibold text-ink-900">{t('entry.remain')}</dt>
                <dd
                  className={`tnum font-display text-2xl font-medium ${
                    remainNegative ? 'text-danger' : 'text-success'
                  }`}
                >
                  {formatLkr(economics.driverNetRemainLkr)}
                </dd>
              </div>
              {remainNegative && (
                <p className="mt-1.5 rounded-xl bg-danger-soft px-2.5 py-1.5 text-xs text-danger">
                  {t('entry.remainNegative')}
                </p>
              )}
            </div>
          </dl>
          <div className="border-t border-line px-5 py-4">
            <p className="text-xs text-ink-500">
              {t('entry.rateSnapshot', {
                eff: effectiveRates.fuelEfficiencyKmPerLiter,
                rate: effectiveRates.driverRatePerKmLkr,
                fuel: effectiveRates.fuelPricePerLiterLkr,
              })}
            </p>
            {isEdit && log && (
              <p className="mt-1 text-xs text-ink-500">
                {t('logs.ledger')}: {log.includeInAccountsLedger ? t('logs.ledgerYes') : t('logs.ledgerNo')}
              </p>
            )}
          </div>
        </aside>
      </form>
    </div>
  )
}

/**
 * /daily/add and /daily/:logId/edit. A driver always gets the simple
 * Phase 11 screen (Sinhala-first, one phone screen); admin/manager get
 * the full form below. Both save through saveVehicleLog.
 */
export function DailyEntryPage() {
  const profile = useProfile()
  if (profile.role === 'driver') return <DriverEntryPage />
  return <AdminDailyEntryPage />
}

function AdminDailyEntryPage() {
  const { t } = useI18n()
  const profile = useProfile()
  const params = useParams<{ logId?: string }>()
  const [searchParams] = useSearchParams()
  const editId = params.logId ?? searchParams.get('edit') ?? null
  const isEdit = Boolean(editId)
  const dateParam = searchParams.get('date')
  const initialDate = isBusinessDate(dateParam) ? dateParam : null
  const initialVehicleId = searchParams.get('vehicleId')
  const statusParam = searchParams.get('status')
  const initialStatus = LOG_STATUSES.includes(statusParam as LogStatus)
    ? (statusParam as LogStatus)
    : null
  const focusAmount = searchParams.get('focus') === 'amount'
  const isDriver = profile.role === 'driver'

  const logQuery = useAsyncData(
    async () => (editId ? getVehicleLog(editId) : null),
    [editId],
  )
  const vehiclesQuery = useAsyncData(() => listVehicles(false), [])
  const driversQuery = useAsyncData(async () => {
    try {
      return await listDrivers(true)
    } catch {
      return EMPTY_DRIVERS
    }
  }, [])
  const ratesQuery = useAsyncData(async () => {
    try {
      const [current, history] = await Promise.all([
        getRates(),
        listRateHistory(500).catch(() => []),
      ])
      return { current, history }
    } catch {
      return null
    }
  }, [])

  const log = logQuery.data ?? null
  const vehicles = vehiclesQuery.data ?? EMPTY_VEHICLES
  const rates = ratesQuery.data?.current ?? DEFAULT_RATES
  const rateHistory = ratesQuery.data?.history ?? []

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
      key={`${editId ?? 'new'}:${log?.id ?? ''}:${initialDate ?? ''}:${initialStatus ?? ''}`}
      editId={editId}
      log={log}
      vehicles={vehicles}
      drivers={driversQuery.data ?? EMPTY_DRIVERS}
      rates={rates}
      rateHistory={rateHistory}
      onReloadLog={logQuery.reload}
      initialDate={initialDate}
      initialVehicleId={initialVehicleId}
      initialStatus={initialStatus}
      focusAmount={focusAmount}
    />
  )
}
