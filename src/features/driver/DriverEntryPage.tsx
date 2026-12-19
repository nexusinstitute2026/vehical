import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useProfile } from '@/app/authContext'
import { Icon } from '@/components/icons'
import { Notice } from '@/components/Notice'
import { ProofInput } from '@/components/ProofInput'
import { EMPTY_PROOF, type ProofValue } from '@/components/proof'
import { EmptyState, ErrorState, InlineError, LoadingState } from '@/components/ui'
import { errorMessageKey } from '@/components/errorMessage'
import { DEFAULT_DAILY_RENT_LKR, resolveDayKm } from '@/domain/calc'
import { listUnpaidRentDays, suggestExtraRentAllocation, type UnpaidRentDay } from '@/domain/driverAccount'
import { parseNumberInput, vehicleLogInputSchema } from '@/domain/schemas'
import { InstallGuide } from '@/features/driver/InstallGuide'
import { useAsyncData } from '@/hooks/useAsync'
import { useConnectionStatus } from '@/hooks/useConnectionStatus'
import { addDays, formatBusinessDate, todayBusinessDate } from '@/lib/dates'
import { toAppError } from '@/lib/errors'
import { formatKm, formatLkr, formatNumber } from '@/lib/format'
import { useI18n } from '@/lib/i18n'
import { listVehicles } from '@/services/catalog'
import { getRates } from '@/services/settings'
import { findLogForDate, getPreviousOdometer, getVehicleLog, listLogsForVehicle, saveVehicleLog } from '@/services/vehicleLogs'
import type { Vehicle, VehicleLog } from '@/types/models'

const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000

/** Same rule as the full form and firestore.rules: own app entry, under 12 hours old. */
function canDriverEdit(log: VehicleLog, uid: string): boolean {
  if (log.createdBy !== uid || log.source !== 'app') return false
  if (!log.createdAt || typeof log.createdAt.toMillis !== 'function') return true
  return Date.now() - log.createdAt.toMillis() < TWELVE_HOURS_MS
}

interface SavedDay {
  businessDate: string
  amountLkr: number
  offline: boolean
}

/**
 * Phase 11: the driver's whole job on one phone screen, Sinhala by default
 * (see App.tsx). Amount, odometer, photo of proof, one big Save. This is
 * only a simpler presentation: saving goes through the same saveVehicleLog
 * as the admin form, so the log + linked rent transaction stay atomic,
 * odometer validation, one-log-per-day and the rate snapshot are unchanged.
 * Today and yesterday both show whether they are already sent.
 */
export function DriverEntryPage() {
  const { t, locale } = useI18n()
  const profile = useProfile()
  const [searchParams] = useSearchParams()
  const connectionStatus = useConnectionStatus()
  const isOffline = connectionStatus === 'offline'
  const today = todayBusinessDate()
  const yesterday = addDays(today, -1)
  const vehicleId = profile.vehicleId ?? ''

  const [selectedDate, setSelectedDate] = useState<string>(() =>
    searchParams.get('date') === yesterday ? yesterday : today,
  )
  const [editingId, setEditingId] = useState<string | null>(() => searchParams.get('edit'))
  const [saved, setSaved] = useState<SavedDay | null>(null)

  const query = useAsyncData(async () => {
    const [vehicles, rates] = await Promise.all([
      listVehicles(false),
      getRates().catch(() => null),
    ])
    const defaultDailyRent = rates?.defaultDailyRentLkr ?? DEFAULT_DAILY_RENT_LKR
    const vehicle = vehicles.find((v) => v.id === vehicleId) ?? null
    if (!vehicle) {
      return {
        vehicle: null as Vehicle | null,
        todayLog: null,
        yesterdayLog: null,
        defaultDailyRent,
      }
    }
    const [todayLog, yesterdayLog, allVehicleLogs] = await Promise.all([
      findLogForDate(vehicleId, today),
      findLogForDate(vehicleId, yesterday),
      listLogsForVehicle(vehicleId, { from: null, to: null }).catch(() => [] as VehicleLog[]),
    ])
    return { vehicle, todayLog, yesterdayLog, defaultDailyRent, allVehicleLogs }
  }, [vehicleId, today, yesterday])

  const vehicle = query.data?.vehicle ?? null
  const defaultDailyRent = query.data?.defaultDailyRent ?? DEFAULT_DAILY_RENT_LKR
  const allVehicleLogs = query.data?.allVehicleLogs ?? []
  const logFor = (date: string): VehicleLog | null =>
    date === today ? (query.data?.todayLog ?? null) : (query.data?.yesterdayLog ?? null)
  const selectedLog = logFor(selectedDate)

  // An ?edit= link can point at a log outside today/yesterday; fetch it then.
  const editQuery = useAsyncData(async () => {
    if (!editingId) return null
    if (selectedLog?.id === editingId) return selectedLog
    return getVehicleLog(editingId)
  }, [editingId, selectedLog?.id])
  const editingLog = editingId ? (editQuery.data ?? null) : null
  const formDate = editingLog ? editingLog.businessDate : selectedDate
  const formLog = editingLog ?? (editingId ? null : selectedLog)

  const prevQuery = useAsyncData(async () => {
    if (!vehicleId) return null
    try {
      return await getPreviousOdometer(vehicleId, formDate, editingLog?.id)
    } catch {
      return null
    }
  }, [vehicleId, formDate, editingLog?.id])

  if (query.loading && !query.data) return <LoadingState />
  if (query.error && !query.data) {
    return <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
  }
  if (!vehicle) {
    return <EmptyState title={t('entry.driverVehicleMissing')} />
  }

  const dayButton = (date: string, label: string) => {
    const log = logFor(date)
    const active = !saved && formDate === date
    return (
      <button
        key={date}
        type="button"
        aria-pressed={active}
        onClick={() => {
          setSaved(null)
          setEditingId(null)
          setSelectedDate(date)
        }}
        className={`flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl border px-3 py-2 text-base font-semibold transition-colors duration-150 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25 ${
          active
            ? 'border-primary bg-primary text-on-primary'
            : 'border-line-strong bg-surface text-ink-900 hover:bg-subtle'
        }`}
      >
        <span>
          {label} · {formatBusinessDate(date, locale, { day: '2-digit', month: 'short' })}
        </span>
        <span
          className={`flex items-center gap-1 text-xs font-medium ${
            active ? 'text-on-primary' : log ? 'text-success' : 'text-warning'
          }`}
        >
          {log && <Icon name="check" className="h-3.5 w-3.5" aria-hidden />}
          {log ? t('driver.sent') : t('driver.notSentYet')}
        </span>
      </button>
    )
  }

  const otherDate = saved ? (saved.businessDate === today ? yesterday : today) : null
  const otherMissing = otherDate !== null && !logFor(otherDate)

  return (
    <div className="mx-auto w-full max-w-md space-y-4">
      <div>
        <h1 className="font-display text-2xl font-medium text-ink-900">{t('driver.sendTitle')}</h1>
        <p className="mt-0.5 text-sm text-ink-500">
          {vehicle.plateNumber} · {t('driver.sendSubtitle')}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2" role="group" aria-label={t('entry.date')}>
        {dayButton(yesterday, t('driver.yesterday'))}
        {dayButton(today, t('common.today'))}
      </div>

      {isOffline && !saved && (
        <Notice tone="info">
          <p>{t('entry.offlineNotice')}</p>
        </Notice>
      )}

      {saved ? (
        <section className="card p-6 text-center" aria-live="polite">
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-success-soft text-success">
            <Icon name="check" className="h-9 w-9" aria-hidden />
          </span>
          <h2 className="mt-4 font-display text-2xl font-medium text-ink-900">
            {saved.offline ? t('driver.savedOfflineTitle') : t('driver.savedTitle')}
          </h2>
          <p className="tnum mt-2 text-base text-ink-700">
            {t(saved.offline ? 'driver.savedOfflineLine' : 'driver.savedLine', {
              date: formatBusinessDate(saved.businessDate, locale),
              amount: formatLkr(saved.amountLkr),
            })}
          </p>
          <div className="mt-5 space-y-2">
            {otherMissing && otherDate && (
              <button
                type="button"
                className="btn-primary min-h-14 w-full text-base"
                onClick={() => {
                  setSaved(null)
                  setEditingId(null)
                  setSelectedDate(otherDate)
                }}
              >
                {t('driver.sendOtherDay', {
                  day: otherDate === today ? t('common.today') : t('driver.yesterday'),
                })}
              </button>
            )}
            <button
              type="button"
              className={`${otherMissing ? 'btn-secondary' : 'btn-primary'} min-h-14 w-full text-base`}
              onClick={() => {
                setSaved(null)
                setEditingId(null)
                setSelectedDate(today)
              }}
            >
              {t('driver.done')}
            </button>
            <Link to="/driver-fuel" className="btn-ghost min-h-11 w-full">
              {t('nav.myEarnings')}
            </Link>
          </div>
        </section>
      ) : editingId && editQuery.loading && !editingLog ? (
        <LoadingState />
      ) : formLog && !editingId ? (
        <section className="card p-5 text-center" aria-live="polite">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-success-soft text-success">
            <Icon name="check" className="h-7 w-7" aria-hidden />
          </span>
          <h2 className="mt-3 text-lg font-semibold text-ink-900">{t('driver.alreadySent')}</h2>
          <p className="tnum mt-1 text-base text-ink-700">
            {t('driver.savedLine', {
              date: formatBusinessDate(formLog.businessDate, locale),
              amount: formatLkr(formLog.vehicleRentLkr),
            })}
          </p>
          {canDriverEdit(formLog, profile.uid) && (
            <button
              type="button"
              className="btn-secondary mt-4 min-h-12 w-full text-base"
              onClick={() => setEditingId(formLog.id)}
            >
              {t('driver.editSent')}
            </button>
          )}
        </section>
      ) : editingLog && !canDriverEdit(editingLog, profile.uid) ? (
        <Notice tone="warning">
          <p>{t('entry.driverEditLocked')}</p>
        </Notice>
      ) : (
        <DriverDayForm
          key={`${formDate}:${editingLog?.id ?? 'new'}:${defaultDailyRent}`}
          businessDate={formDate}
          vehicle={vehicle}
          editingLog={editingLog}
          defaultDailyRent={defaultDailyRent}
          unpaidDays={listUnpaidRentDays(allVehicleLogs, editingLog?.id)}
          previousOdometer={prevQuery.data}
          previousLoading={prevQuery.loading}
          onSaved={(day) => {
            setSaved(day)
            setEditingId(null)
            query.reload()
          }}
          onDuplicate={() => {
            setEditingId(null)
            query.reload()
          }}
        />
      )}

      <InstallGuide />
    </div>
  )
}

function DriverDayForm({
  businessDate,
  vehicle,
  editingLog,
  defaultDailyRent,
  unpaidDays,
  previousOdometer,
  previousLoading,
  onSaved,
  onDuplicate,
}: {
  businessDate: string
  vehicle: Vehicle
  editingLog: VehicleLog | null
  defaultDailyRent: number
  unpaidDays: UnpaidRentDay[]
  previousOdometer: number | null
  previousLoading: boolean
  onSaved: (day: SavedDay) => void
  onDuplicate: () => void
}) {
  const { t, locale } = useI18n()
  const profile = useProfile()
  const connectionStatus = useConnectionStatus()
  const [amountInput, setAmountInput] = useState(() =>
    editingLog ? String(editingLog.vehicleRentLkr) : String(defaultDailyRent),
  )
  const [cashPaidInput, setCashPaidInput] = useState(() =>
    editingLog && editingLog.rentCashReceivedLkr != null
      ? String(editingLog.rentCashReceivedLkr)
      : '',
  )
  const [selectedExtraDays, setSelectedExtraDays] = useState<string[] | null>(null)
  const [odometerInput, setOdometerInput] = useState(() =>
    editingLog && editingLog.odometerReading !== null
      ? String(editingLog.odometerReading)
      : '',
  )
  const [proof, setProof] = useState<ProofValue>(() =>
    editingLog
      ? { url: editingLog.proofUrl ?? null, path: editingLog.proofStoragePath ?? null }
      : EMPTY_PROOF,
  )
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saveError, setSaveError] = useState<string | null>(null)
  const [pendingImplausible, setPendingImplausible] = useState(false)
  const [saving, setSaving] = useState(false)

  const odometer = parseNumberInput(odometerInput)
  const parsedRent = parseNumberInput(amountInput)
  const existingOffset = editingLog?.rentOffsetLkr ?? 0
  const maxCashAllowed =
    parsedRent !== null ? Math.max(0, parsedRent - existingOffset) : null
  const parsedCashPaid =
    cashPaidInput.trim() === '' ? maxCashAllowed : parseNumberInput(cashPaidInput)
  const balanceOwed =
    parsedRent !== null && parsedCashPaid !== null
      ? Math.max(0, parsedRent - parsedCashPaid - existingOffset)
      : 0
  const extraAmount =
    maxCashAllowed !== null && parsedCashPaid !== null && parsedCashPaid > maxCashAllowed + 0.01
      ? Math.max(0, parsedCashPaid - maxCashAllowed)
      : 0
  const suggestedExtra = extraAmount > 0 ? suggestExtraRentAllocation(unpaidDays, extraAmount) : {}
  const activeExtraDayIds = selectedExtraDays ?? Object.keys(suggestedExtra)
  const resolution = resolveDayKm({
    odometerReading: odometer,
    previousOdometerReading: previousOdometer,
    manualDayKm: null,
  })
  const resolutionMessage =
    odometerInput.trim() === ''
      ? null
      : resolution.error === 'odometer_lower'
        ? t('entry.odometerLower')
        : resolution.error === 'odometer_missing_previous'
          ? t('driver.noPreviousAsk')
          : resolution.error === 'odometer_invalid'
            ? t('entry.odometerInvalid')
            : null

  async function handleSave(confirmImplausible: boolean) {
    setSaveError(null)
    const nextErrors: Record<string, string> = {}
    const amount = parseNumberInput(amountInput)
    if (amount === null || amount < 0) nextErrors.amount = t('entry.requiredAmount')
    const maxCash = amount !== null ? Math.max(0, amount - existingOffset) : 0
    const cashPaid =
      cashPaidInput.trim() === '' ? maxCash : parseNumberInput(cashPaidInput)
    if (
      amount !== null &&
      cashPaidInput.trim() !== '' &&
      (cashPaid === null || cashPaid < 0)
    ) {
      nextErrors.cashPaid = t('driver.cashPaidInvalid')
    }
    if (odometer === null) nextErrors.odometer = t('driver.odometerRequired')
    else if (resolutionMessage) nextErrors.odometer = resolutionMessage
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      setPendingImplausible(false)
      return
    }
    setErrors({})

    const cappedCash =
      amount !== null && cashPaid !== null ? Math.min(cashPaid, maxCash) : maxCash
    const extraPaid =
      amount !== null && cashPaid !== null && cashPaid > maxCash + 0.01 ? cashPaid - maxCash : 0
    let notesOut = editingLog?.notes ?? ''
    if (extraPaid > 0.01) {
      const daysLabel = unpaidDays
        .filter((d) => activeExtraDayIds.includes(d.logId))
        .map((d) => d.businessDate)
        .join(', ')
      const extraNote = t('entry.extraDriverNote', {
        amount: formatLkr(extraPaid),
        days: daysLabel || '—',
      })
      notesOut = notesOut ? `${notesOut}\n${extraNote}` : extraNote
    }

    // Same input shape and validation as the admin form; status, notes, offset
    // and the ledger flag are preserved when editing a day the owner set up.
    const candidate = {
      businessDate,
      vehicleId: vehicle.id,
      driverId: editingLog ? (editingLog.driverId ?? null) : (vehicle.currentDriverId ?? null),
      accountId: editingLog?.accountId ?? vehicle.accountId,
      status: editingLog?.status ?? ('received' as const),
      vehicleRentLkr: amount ?? Number.NaN,
      rentCashReceivedLkr: cappedCash,
      ...(editingLog ? {} : { rentOffsetLkr: 0 }),
      odometerReading: odometer,
      manualDayKm: null,
      notes: notesOut,
      proofUrl: proof.url,
      proofStoragePath: proof.path,
      includeInAccountsLedger: editingLog?.includeInAccountsLedger ?? true,
    }
    const parsed = vehicleLogInputSchema.safeParse(candidate)
    if (!parsed.success) {
      setSaveError(t('error.invalid'))
      return
    }

    setSaving(true)
    try {
      const result = await saveVehicleLog(
        { ...parsed.data, ...(editingLog ? { id: editingLog.id } : {}) },
        { uid: profile.uid, allowManual: false },
        { confirmImplausible },
      )
      onSaved({
        businessDate,
        amountLkr: amount ?? 0,
        offline: result.queuedOffline === true || connectionStatus === 'offline',
      })
    } catch (reason) {
      const appError = toAppError(reason)
      switch (appError.code) {
        case 'duplicate_log':
          onDuplicate()
          break
        case 'odometer_lower':
          setSaveError(t('entry.odometerLower'))
          break
        case 'odometer_missing_previous':
          setSaveError(t('driver.noPreviousAsk'))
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

  return (
    <form onSubmit={onSubmit} noValidate className="card space-y-4 p-4">
      <div>
        <label className="label text-base" htmlFor="driver-amount">
          {t('entry.rent')} (LKR)
        </label>
        <input
          id="driver-amount"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          className="input tnum min-h-14 text-2xl font-semibold"
          placeholder="0"
          value={amountInput}
          disabled={saving}
          aria-invalid={Boolean(errors.amount)}
          onChange={(event) => {
            setAmountInput(event.target.value)
            setErrors((prev) => ({ ...prev, amount: '' }))
          }}
        />
        {errors.amount && (
          <p role="alert" className="mt-1 text-sm font-medium text-danger">
            {errors.amount}
          </p>
        )}
      </div>

      <div>
        <label className="label text-base" htmlFor="driver-cash-paid">
          {t('driver.cashPaidLabel')}
        </label>
        <input
          id="driver-cash-paid"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          className="input tnum min-h-14 text-2xl font-semibold"
          placeholder={maxCashAllowed !== null ? String(maxCashAllowed) : String(defaultDailyRent)}
          value={cashPaidInput}
          disabled={saving}
          aria-invalid={Boolean(errors.cashPaid)}
          onChange={(event) => {
            setCashPaidInput(event.target.value)
            setErrors((prev) => ({ ...prev, cashPaid: '' }))
          }}
        />
        <p className="mt-1 text-xs text-ink-500">{t('driver.cashPaidHelp')}</p>
        {balanceOwed > 0 && !errors.cashPaid && (
          <p className="tnum mt-1 text-sm font-medium text-warning">
            {t('driver.balanceOwed', { amount: formatLkr(balanceOwed) })}
          </p>
        )}
        {extraAmount > 0 && !errors.cashPaid && (
          <div className="mt-2 space-y-2 rounded-xl border border-brand-200 bg-brand-50 p-3">
            <p className="text-sm font-semibold text-ink-900">
              {t('entry.extraReceivedTitle', { amount: formatLkr(extraAmount) })}
            </p>
            <p className="text-xs text-ink-700">{t('entry.extraReceivedHelp')}</p>
            {unpaidDays.length === 0 ? (
              <p className="text-xs text-ink-500">{t('entry.extraReceivedNone')}</p>
            ) : (
              <ul className="space-y-1.5">
                {unpaidDays.map((day) => {
                  const checked = activeExtraDayIds.includes(day.logId)
                  return (
                    <li key={day.logId}>
                      <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-xs">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-primary"
                          checked={checked}
                          onChange={(event) => {
                            const next = event.target.checked
                              ? [...activeExtraDayIds, day.logId]
                              : activeExtraDayIds.filter((id) => id !== day.logId)
                            setSelectedExtraDays(next)
                          }}
                        />
                        <span className="font-medium text-ink-900">
                          {formatBusinessDate(day.businessDate, locale)} ·{' '}
                          <span className="tnum text-warning">
                            {t('entry.extraReceivedOwed', { amount: formatLkr(day.owedLkr) })}
                          </span>
                        </span>
                      </label>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )}
        {errors.cashPaid && (
          <p role="alert" className="mt-1 text-sm font-medium text-danger">
            {errors.cashPaid}
          </p>
        )}
      </div>

      <div>
        <label className="label text-base" htmlFor="driver-odometer">
          {t('entry.odometer')}
        </label>
        <input
          id="driver-odometer"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          className="input tnum min-h-14 text-2xl font-semibold"
          placeholder="0"
          value={odometerInput}
          disabled={saving}
          aria-invalid={Boolean(errors.odometer)}
          onChange={(event) => {
            setOdometerInput(event.target.value)
            setErrors((prev) => ({ ...prev, odometer: '' }))
          }}
        />
        <p className="tnum mt-1 text-sm text-ink-500">
          {t('entry.previousOdometer')}:{' '}
          {previousLoading
            ? '…'
            : previousOdometer !== null
              ? formatNumber(previousOdometer, 0)
              : t('entry.noPrevious')}
          {resolution.dayKm !== null && (
            <>
              {' · '}
              {t('entry.dayKm')}: {formatKm(resolution.dayKm)}
            </>
          )}
        </p>
        {(errors.odometer || resolutionMessage) && (
          <p role="alert" className="mt-1 text-sm font-medium text-danger">
            {errors.odometer || resolutionMessage}
          </p>
        )}
      </div>

      <div>
        <p className="label text-base">{t('driver.photoLabel')}</p>
        <ProofInput
          value={proof}
          onChange={setProof}
          uid={profile.uid}
          disabled={saving}
          idPrefix="driver-proof"
          variant="photo"
        />
      </div>

      {pendingImplausible && (
        <Notice
          tone="warning"
          action={
            <button
              type="button"
              className="btn-primary min-h-11 px-3"
              disabled={saving}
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

      <button
        type="submit"
        className="btn-primary min-h-14 w-full text-lg"
        disabled={saving}
      >
        <Icon name="check" className="h-6 w-6" aria-hidden />
        {saving ? t('common.saving') : t('common.save')}
      </button>
    </form>
  )
}
