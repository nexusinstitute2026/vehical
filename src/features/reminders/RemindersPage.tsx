import { useMemo, useState, type FormEvent } from 'react'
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
import { Icon } from '@/components/icons'
import { Notice, type NoticeTone } from '@/components/Notice'
import { errorMessageKey } from '@/components/errorMessage'
import { useAsyncData } from '@/hooks/useAsync'
import {
  autoReminders,
  buildReminderIcs,
  evaluateReminders,
  latestOdometerByVehicle,
  matchesReminderSearch,
  reminderSection,
  type ReminderSectionFilter,
  type AutoReminder,
  type EvaluatedReminder,
} from '@/domain/reminders'
import { fieldErrors, parseNumberInput, reminderInputSchema } from '@/domain/schemas'
import { formatBusinessDate, todayBusinessDate } from '@/lib/dates'
import { formatLkr, formatNumber } from '@/lib/format'
import { useI18n, type MessageKey } from '@/lib/i18n'
import { isVehicleActive, pickerVehicles, vehicleStatus } from '@/domain/entityStatus'
import { listVehicles } from '@/services/catalog'
import { listDriverEntries } from '@/services/driverAccount'
import { listDrivers } from '@/services/drivers'
import { listLoans } from '@/services/loans'
import {
  completeReminder,
  createReminder,
  listReminders,
  reopenReminder,
  snoozeReminder,
  softDeleteReminder,
  unsnoozeReminder,
  updateReminder,
} from '@/services/reminders'
import { listTransactionsInRange } from '@/services/transactions'
import { listVehicleLogs } from '@/services/vehicleLogs'
import type {
  Loan,
  Reminder,
  ReminderRepeatUnit,
  ReminderType,
  Transaction,
  Vehicle,
  DriverProfile, VehicleLog,
  DriverAccountEntry,
} from '@/types/models'

type Banner = { tone: NoticeTone; text: string }

const EMPTY_REMINDERS: Reminder[] = []
const EMPTY_VEHICLES: Vehicle[] = []
const EMPTY_LOANS: Loan[] = []
const EMPTY_TXNS: Transaction[] = []
const EMPTY_LOGS: VehicleLog[] = []
const EMPTY_ENTRIES: DriverAccountEntry[] = []
const EMPTY_DRIVERS: DriverProfile[] = []

const REMINDER_TYPES: ReminderType[] = [
  'insurance',
  'revenue_license',
  'emission_test',
  'service',
  'custom',
]
const REPEAT_UNITS: ReminderRepeatUnit[] = ['days', 'months', 'years', 'km']

function typeLabelKey(type: ReminderType): MessageKey {
  return `reminders.type.${type}` as MessageKey
}

function unitLabelKey(unit: ReminderRepeatUnit): MessageKey {
  return `reminders.unit.${unit}` as MessageKey
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p role="alert" className="mt-1 text-xs font-medium text-danger">
      {message}
    </p>
  )
}

/** Downloads a generated .ics so the phone calendar can alert while the app is closed. */
function downloadIcs(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

function icsFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return `${slug || 'reminder'}.ics`
}

/* ------------------------------------------------------------------ form */

function ReminderForm({
  reminder,
  vehicles,
  onSaved,
  onCancel,
  onError,
}: {
  reminder: Reminder | null
  vehicles: Vehicle[]
  onSaved: () => void
  onCancel: () => void
  onError: (message: string) => void
}) {
  const { t } = useI18n()
  const profile = useProfile()
  const [type, setType] = useState<ReminderType>(() => reminder?.type ?? 'insurance')
  const [title, setTitle] = useState(() => reminder?.title ?? '')
  const [vehicleId, setVehicleId] = useState(
    () => reminder?.vehicleId ?? vehicles.find((v) => isVehicleActive(v))?.id ?? '',
  )
  const [dueDate, setDueDate] = useState(() => reminder?.dueDate ?? '')
  const [dueOdometer, setDueOdometer] = useState(() =>
    reminder?.dueOdometerKm != null ? String(reminder.dueOdometerKm) : '',
  )
  const [repeatEvery, setRepeatEvery] = useState(() =>
    reminder?.repeatEvery != null ? String(reminder.repeatEvery) : '',
  )
  const [repeatUnit, setRepeatUnit] = useState<string>(() => reminder?.repeatUnit ?? '')
  const [remindDays, setRemindDays] = useState(() =>
    String(reminder?.remindDaysBefore ?? 7),
  )
  const [remindKm, setRemindKm] = useState(() => String(reminder?.remindKmBefore ?? 500))
  const [notes, setNotes] = useState(() => reminder?.notes ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  const clearError = (key: string) =>
    setErrors((prev) => (prev[key] ? { ...prev, [key]: '' } : prev))

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    const candidate = {
      type,
      title,
      vehicleId: vehicleId || null,
      dueDate: dueDate || null,
      dueOdometerKm: dueOdometer.trim() === '' ? null : parseNumberInput(dueOdometer),
      repeatEvery: repeatUnit === '' ? null : parseNumberInput(repeatEvery),
      repeatUnit: repeatUnit === '' ? null : repeatUnit,
      remindDaysBefore: parseNumberInput(remindDays) ?? Number.NaN,
      remindKmBefore: parseNumberInput(remindKm) ?? Number.NaN,
      notes,
    }
    const parsed = reminderInputSchema.safeParse(candidate)
    if (!parsed.success) {
      const raw = fieldErrors(parsed.error)
      const map: Record<string, string> = {
        title: t('reminders.titleRequired'),
        dueDate: t('reminders.dueRequired'),
        dueOdometerKm: t('reminders.dueRequired'),
        vehicleId: t('reminders.vehicleRequiredForKm'),
        repeatEvery: t('reminders.repeatInvalid'),
        repeatUnit: t('reminders.repeatInvalid'),
        remindDaysBefore: t('reminders.remindInvalid'),
        remindKmBefore: t('reminders.remindInvalid'),
      }
      const next: Record<string, string> = {}
      for (const key of Object.keys(raw)) next[key] = map[key] ?? t('error.invalid')
      setErrors(next)
      return
    }
    setErrors({})
    setSaving(true)
    try {
      if (reminder) await updateReminder(reminder.id, parsed.data, profile.uid)
      else await createReminder(parsed.data, profile.uid)
      onSaved()
    } catch (reason) {
      onError(t(errorMessageKey(reason, 'reminders.saveError')))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="card space-y-4 p-4 sm:p-6">
      <h2 className="font-display text-xl font-medium text-ink-900">
        {reminder ? t('reminders.edit') : t('reminders.add')}
      </h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="reminder-type">
            {t('reminders.type')}
          </label>
          <select
            id="reminder-type"
            className="input"
            value={type}
            onChange={(event) => {
              const next = event.target.value as ReminderType
              setType(next)
              if (!title.trim()) setTitle(t(typeLabelKey(next)))
            }}
          >
            {REMINDER_TYPES.map((option) => (
              <option key={option} value={option}>
                {t(typeLabelKey(option))}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="reminder-title">
            {t('reminders.title')}
          </label>
          <input
            id="reminder-title"
            type="text"
            className="input"
            maxLength={120}
            placeholder={t('reminders.titlePlaceholder')}
            value={title}
            onChange={(event) => {
              setTitle(event.target.value)
              clearError('title')
            }}
          />
          <FieldError message={errors.title} />
        </div>
        <div>
          <label className="label" htmlFor="reminder-vehicle">
            {t('common.vehicle')}
          </label>
          <select
            id="reminder-vehicle"
            className="input"
            value={vehicleId}
            onChange={(event) => {
              setVehicleId(event.target.value)
              clearError('vehicleId')
            }}
          >
            <option value="">{t('reminders.vehicleNone')}</option>
            {pickerVehicles(vehicles, vehicleId).map((vehicle) => (
              <option key={vehicle.id} value={vehicle.id}>
                {vehicle.plateNumber}
                {vehicleStatus(vehicle) !== 'active'
                  ? ` (${t(`entity.status.${vehicleStatus(vehicle)}`)})`
                  : ''}
              </option>
            ))}
          </select>
          <FieldError message={errors.vehicleId} />
        </div>
        <div>
          <label className="label" htmlFor="reminder-due-date">
            {t('reminders.dueDate')}
          </label>
          <input
            id="reminder-due-date"
            type="date"
            className="input"
            value={dueDate}
            onChange={(event) => {
              setDueDate(event.target.value)
              clearError('dueDate')
            }}
          />
          <FieldError message={errors.dueDate} />
        </div>
        <div>
          <label className="label" htmlFor="reminder-due-odo">
            {t('reminders.dueOdometer')}
          </label>
          <input
            id="reminder-due-odo"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            className="input tnum"
            value={dueOdometer}
            aria-describedby="reminder-due-odo-help"
            onChange={(event) => {
              setDueOdometer(event.target.value)
              clearError('dueOdometerKm')
              clearError('dueDate')
            }}
          />
          <p id="reminder-due-odo-help" className="mt-1 text-xs text-ink-500">
            {t('reminders.dueOdometerHelp')}
          </p>
          <FieldError message={errors.dueOdometerKm} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="reminder-repeat-every">
              {t('reminders.repeatEvery')}
            </label>
            <input
              id="reminder-repeat-every"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              className="input tnum"
              value={repeatEvery}
              disabled={repeatUnit === ''}
              onChange={(event) => {
                setRepeatEvery(event.target.value)
                clearError('repeatEvery')
              }}
            />
          </div>
          <div>
            <label className="label" htmlFor="reminder-repeat-unit">
              {t('reminders.repeatUnit')}
            </label>
            <select
              id="reminder-repeat-unit"
              className="input"
              value={repeatUnit}
              onChange={(event) => {
                setRepeatUnit(event.target.value)
                clearError('repeatUnit')
                clearError('repeatEvery')
              }}
            >
              <option value="">{t('reminders.repeatNone')}</option>
              {REPEAT_UNITS.map((unit) => (
                <option key={unit} value={unit}>
                  {t(unitLabelKey(unit))}
                </option>
              ))}
            </select>
          </div>
          <div className="col-span-2">
            <FieldError message={errors.repeatEvery || errors.repeatUnit} />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="reminder-remind-days">
            {t('reminders.remindDaysBefore')}
          </label>
          <input
            id="reminder-remind-days"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            className="input tnum"
            value={remindDays}
            onChange={(event) => {
              setRemindDays(event.target.value)
              clearError('remindDaysBefore')
            }}
          />
          <FieldError message={errors.remindDaysBefore} />
        </div>
        <div>
          <label className="label" htmlFor="reminder-remind-km">
            {t('reminders.remindKmBefore')}
          </label>
          <input
            id="reminder-remind-km"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            className="input tnum"
            value={remindKm}
            onChange={(event) => {
              setRemindKm(event.target.value)
              clearError('remindKmBefore')
            }}
          />
          <FieldError message={errors.remindKmBefore} />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="reminder-notes">
          {t('common.notes')}
        </label>
        <textarea
          id="reminder-notes"
          rows={2}
          className="input min-h-16 resize-y"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
      </div>
      <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
        <button type="button" className="btn-secondary" onClick={onCancel} disabled={saving}>
          {t('common.cancel')}
        </button>
        <button type="submit" className="btn-primary sm:min-w-36" disabled={saving}>
          {saving ? t('common.saving') : t('common.save')}
        </button>
      </div>
    </form>
  )
}

/* ------------------------------------------------------------------ cards */

function StoredCard({
  item,
  plate,
  busy,
  onDone,
  onSnooze,
  onUnsnooze,
  onReopen,
  onEdit,
  onDelete,
}: {
  item: EvaluatedReminder<Reminder>
  plate: string | null
  busy: boolean
  onDone: () => void
  onSnooze: (days: number) => void
  onUnsnooze: () => void
  onReopen: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const { t, locale } = useI18n()
  const [snoozeOpen, setSnoozeOpen] = useState(false)
  const { reminder, evaluation } = item
  const severity = evaluation.severity

  const when =
    evaluation.daysUntil === null
      ? null
      : evaluation.daysUntil < 0
        ? t('reminders.overdueByDays', { count: -evaluation.daysUntil })
        : evaluation.daysUntil === 0
          ? t('reminders.dueToday')
          : t('reminders.dueInDays', { count: evaluation.daysUntil })

  const badgeLabel =
    severity === 'overdue'
      ? t('reminders.overdue')
      : severity === 'upcoming'
        ? t('reminders.dueSoon')
        : severity === 'done'
          ? t('reminders.sectionDone')
          : null

  return (
    <article className="card-interactive animate-fade-up space-y-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="break-words font-display text-lg font-medium text-ink-900">
            {reminder.title}
          </h3>
          <p className="mt-0.5 text-sm text-ink-500">
            {[t(typeLabelKey(reminder.type)), plate].filter(Boolean).join(' · ')}
          </p>
        </div>
        {badgeLabel && (
          <Badge
            tone={severity === 'overdue' ? 'danger' : severity === 'upcoming' ? 'warning' : 'emerald'}
          >
            {badgeLabel}
          </Badge>
        )}
      </div>

      <ul className="space-y-1 text-sm text-ink-700">
        {reminder.dueDate && (
          <li className="tnum">
            {t('reminders.dueOn', { date: formatBusinessDate(reminder.dueDate, locale) })}
            {when && severity !== 'done' ? ` · ${when}` : ''}
          </li>
        )}
        {reminder.dueOdometerKm !== null && (
          <li className="tnum">
            {t('reminders.dueAtKm', { km: formatNumber(reminder.dueOdometerKm, 0) })}
            {evaluation.kmRemaining !== null && severity !== 'done'
              ? ` · ${
                  evaluation.kmRemaining <= 0
                    ? t('reminders.kmOverdue', {
                        km: formatNumber(-evaluation.kmRemaining, 0),
                      })
                    : t('reminders.kmLeft', { km: formatNumber(evaluation.kmRemaining, 0) })
                }`
              : ''}
            {' · '}
            {evaluation.latestOdometerKm !== null
              ? t('reminders.odometerNow', {
                  km: formatNumber(evaluation.latestOdometerKm, 0),
                })
              : t('reminders.noOdometerYet')}
          </li>
        )}
        {reminder.repeatEvery !== null && reminder.repeatUnit && (
          <li>
            {t('reminders.repeatsEvery', { count: reminder.repeatEvery })}{' '}
            {t(unitLabelKey(reminder.repeatUnit))}
          </li>
        )}
        {severity === 'snoozed' && reminder.snoozedUntil && (
          <li className="tnum">
            {t('reminders.snoozedUntil', {
              date: formatBusinessDate(reminder.snoozedUntil, locale),
            })}
          </li>
        )}
        {reminder.lastCompletedDate && (
          <li className="tnum">
            {t('reminders.lastDone', {
              date: formatBusinessDate(reminder.lastCompletedDate, locale),
            })}
          </li>
        )}
        {reminder.notes && <li className="break-words">{reminder.notes}</li>}
      </ul>

      <div className="flex flex-wrap gap-2">
        {severity !== 'done' && severity !== 'snoozed' && (
          <>
            <button type="button" className="btn-primary" disabled={busy} onClick={onDone}>
              <Icon name="check" className="h-4.5 w-4.5" />
              {t('reminders.markDone')}
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              aria-expanded={snoozeOpen}
              onClick={() => setSnoozeOpen((open) => !open)}
            >
              {t('reminders.snooze')}
            </button>
          </>
        )}
        {severity === 'snoozed' && (
          <button type="button" className="btn-secondary" disabled={busy} onClick={onUnsnooze}>
            {t('reminders.unsnooze')}
          </button>
        )}
        {severity === 'done' && (
          <button type="button" className="btn-secondary" disabled={busy} onClick={onReopen}>
            {t('reminders.reopen')}
          </button>
        )}
        {severity !== 'done' &&
          (reminder.dueDate ? (
            <button
              type="button"
              className="btn-secondary"
              onClick={() =>
                downloadIcs(
                  icsFilename(reminder.title),
                  buildReminderIcs({
                    uid: reminder.id,
                    title: reminder.title,
                    description: reminder.notes || undefined,
                    dueDate: reminder.dueDate as string,
                    remindDaysBefore: reminder.remindDaysBefore,
                  }),
                )
              }
            >
              <Icon name="calendar" className="h-4.5 w-4.5" />
              {t('reminders.calendar')}
            </button>
          ) : (
            <span className="self-center text-xs text-ink-500">
              {t('reminders.calendarNeedsDate')}
            </span>
          ))}
        <button type="button" className="btn-secondary" disabled={busy} onClick={onEdit}>
          {t('common.edit')}
        </button>
        <button
          type="button"
          className="btn-ghost text-danger hover:bg-danger-soft hover:text-danger"
          disabled={busy}
          onClick={onDelete}
        >
          {t('common.delete')}
        </button>
      </div>

      {snoozeOpen && severity !== 'done' && severity !== 'snoozed' && (
        <div className="flex flex-wrap gap-2 rounded-xl border border-line bg-subtle p-3">
          {(
            [
              [1, 'reminders.snoozeTomorrow'],
              [3, 'reminders.snooze3Days'],
              [7, 'reminders.snoozeWeek'],
            ] as const
          ).map(([days, label]) => (
            <button
              key={days}
              type="button"
              className="btn-secondary min-h-10"
              disabled={busy}
              onClick={() => {
                setSnoozeOpen(false)
                onSnooze(days)
              }}
            >
              {t(label)}
            </button>
          ))}
        </div>
      )}
    </article>
  )
}

function AutoCard({ item, plate }: { item: AutoReminder; plate: string | null }) {
  const { t, locale } = useI18n()

  let title = ''
  let detail = ''
  let action: { to: string; label: string } | null = null
  if (item.kind === 'loan') {
    title = t('reminders.autoLoan', {
      name: item.loanName,
      amount: formatLkr(item.installmentLkr),
    })
    const when =
      item.daysUntil < 0
        ? t('reminders.overdueByDays', { count: -item.daysUntil })
        : item.daysUntil === 0
          ? t('reminders.dueToday')
          : t('reminders.dueInDays', { count: item.daysUntil })
    detail = `${t('reminders.dueOn', { date: formatBusinessDate(item.dueDate, locale) })} · ${when}`
    action = { to: '/loans', label: t('reminders.openLoan') }
  } else if (item.kind === 'pending-rent') {
    title = t('reminders.autoPending', {
      date: formatBusinessDate(item.businessDate, locale),
      count: item.daysPending,
    })
    detail = [plate, formatLkr(item.rentLkr)].filter(Boolean).join(' · ')
    action = { to: `/daily/${item.logId}/edit`, label: t('reminders.openDay') }
  } else if (item.kind === 'deposit-below-target') {
    title = t('reminders.autoDeposit', {
      held: formatLkr(item.heldLkr),
      target: formatLkr(item.targetLkr),
    })
    detail = [plate, item.driverName].filter(Boolean).join(' · ')
    action = { to: '/driver-account', label: t('reminders.openDriverAccount') }
  } else if (item.kind === 'driver-owes-old') {
    title = t('reminders.autoDriverOwes', {
      amount: formatLkr(item.amountLkr),
      days: item.daysOld,
    })
    detail = [plate, item.driverName].filter(Boolean).join(' · ')
    action = { to: '/driver-account', label: t('reminders.openDriverAccount') }
  } else if (item.kind === 'flexible-loan-quiet') {
    title = t('reminders.autoFlexibleQuiet', {
      name: item.loanName,
      amount: formatLkr(item.remainingLkr),
      days: item.daysQuiet,
    })
    detail = t('reminders.dueOn', { date: formatBusinessDate(item.businessDate, locale) })
    action = { to: '/loans', label: t('reminders.openLoan') }
  } else {
    title = t('reminders.autoMissing', {
      date: formatBusinessDate(item.businessDate, locale),
    })
    detail = plate ?? ''
    action = {
      to: `/daily/add?date=${item.businessDate}&vehicleId=${encodeURIComponent(item.vehicleId)}`,
      label: t('reminders.addEntry'),
    }
  }

  return (
    <article className="card-interactive animate-fade-up space-y-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="break-words font-display text-lg font-medium text-ink-900">{title}</h3>
          {detail && <p className="tnum mt-0.5 text-sm text-ink-500">{detail}</p>}
        </div>
        <div className="flex shrink-0 flex-wrap gap-1.5">
          <Badge tone="neutral">{t('reminders.autoBadge')}</Badge>
          <Badge tone={item.severity === 'overdue' ? 'danger' : 'warning'}>
            {item.severity === 'overdue' ? t('reminders.overdue') : t('reminders.dueSoon')}
          </Badge>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {action && (
          <Link to={action.to} className="btn-primary">
            {action.label}
            <Icon name="chevronRight" className="h-4.5 w-4.5" />
          </Link>
        )}
        {item.kind === 'loan' && (
          <button
            type="button"
            className="btn-secondary"
            onClick={() =>
              downloadIcs(
                icsFilename(title),
                buildReminderIcs({
                  uid: item.id,
                  title,
                  dueDate: item.dueDate,
                  remindDaysBefore: 3,
                }),
              )
            }
          >
            <Icon name="calendar" className="h-4.5 w-4.5" />
            {t('reminders.calendar')}
          </button>
        )}
      </div>
    </article>
  )
}

/* ------------------------------------------------------------------ page */

/**
 * Reminders (Phase 9). Admin/manager only; drivers never see this page or
 * the reminders collection. Stored reminders plus automatic ones (loan
 * installment due within 7 days, rent pending more than 2 days, no driver
 * entry for yesterday). No push notifications — the .ics file lets the
 * phone calendar alert while the app is closed.
 */
export function RemindersPage() {
  const { t, locale } = useI18n()
  const profile = useProfile()
  const today = todayBusinessDate()
  const [banner, setBanner] = useState<Banner | null>(null)
  const [formReminder, setFormReminder] = useState<Reminder | 'new' | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Reminder | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [search, setSearch] = useState('')
  const [sectionFilter, setSectionFilter] = useState<ReminderSectionFilter>('all')

  const query = useAsyncData(async () => {
    const [reminders, vehicles, loans, transactions, logs, driverEntries, drivers] = await Promise.all([
      listReminders(),
      listVehicles(true),
      listLoans(),
      listTransactionsInRange({ from: null, to: null }),
      listVehicleLogs({ from: null, to: null }),
      listDriverEntries(),
      listDrivers(true),
    ])
    return { reminders, vehicles, loans, transactions, logs, driverEntries, drivers }
  }, [])

  const reminders = query.data?.reminders ?? EMPTY_REMINDERS
  const vehicles = query.data?.vehicles ?? EMPTY_VEHICLES
  const loans = query.data?.loans ?? EMPTY_LOANS
  const transactions = query.data?.transactions ?? EMPTY_TXNS
  const logs = query.data?.logs ?? EMPTY_LOGS
  const driverEntries = query.data?.driverEntries ?? EMPTY_ENTRIES
  const drivers = query.data?.drivers ?? EMPTY_DRIVERS

  const plateById = useMemo(() => {
    const map = new Map<string, string>()
    for (const vehicle of vehicles) map.set(vehicle.id, vehicle.plateNumber)
    return map
  }, [vehicles])

  const evaluated = useMemo(
    () => evaluateReminders(reminders, today, latestOdometerByVehicle(logs)),
    [reminders, today, logs],
  )
  const autos = useMemo(
    () =>
      autoReminders({
        loans,
        transactions,
        logs,
        activeVehicleIds: vehicles.filter((v) => isVehicleActive(v)).map((v) => v.id),
        today,
        vehicles,
        drivers,
        driverEntries,
      }),
    [loans, transactions, logs, vehicles, drivers, today, driverEntries],
  )

  const attention = evaluated.filter(
    (item) =>
      item.evaluation.severity === 'overdue' || item.evaluation.severity === 'upcoming',
  )
  const later = evaluated.filter((item) => item.evaluation.severity === 'later')
  const snoozed = evaluated.filter((item) => item.evaluation.severity === 'snoozed')
  const done = evaluated.filter((item) => item.evaluation.severity === 'done')
  // CRUD Phase 5 search/filter: sections below show matches only; the KPI
  // counts above stay unfiltered.
  const matches = (item: EvaluatedReminder<Reminder>) =>
    (sectionFilter === 'all' ||
      reminderSection(item.evaluation.severity) === sectionFilter) &&
    matchesReminderSearch(
      item.reminder,
      search,
      item.reminder.vehicleId ? plateById.get(item.reminder.vehicleId) : null,
    )
  const visibleAttention = attention.filter(matches)
  const visibleLater = later.filter(matches)
  const visibleSnoozed = snoozed.filter(matches)
  const visibleDone = done.filter(matches)
  const visibleAutos =
    sectionFilter === 'all' || sectionFilter === 'attention'
      ? autos.filter((item) => {
          const term = search.trim().toLowerCase()
          if (!term) return true
          const haystack =
            item.kind === 'loan' || item.kind === 'flexible-loan-quiet'
              ? item.loanName
              : `${item.vehicleId} ${plateById.get(item.vehicleId) ?? ''} ${
                  'driverName' in item ? (item.driverName ?? '') : ''
                }`
          return haystack.toLowerCase().includes(term)
        })
      : []
  const noMatches =
    visibleAutos.length +
      visibleAttention.length +
      visibleLater.length +
      visibleSnoozed.length +
      visibleDone.length ===
    0

  const overdueCount =
    attention.filter((item) => item.evaluation.severity === 'overdue').length +
    autos.filter((item) => item.severity === 'overdue').length
  const dueSoonCount =
    attention.filter((item) => item.evaluation.severity === 'upcoming').length +
    autos.filter((item) => item.severity === 'upcoming').length

  async function run(reminder: Reminder, action: () => Promise<string>) {
    setBusyId(reminder.id)
    setBanner(null)
    try {
      const text = await action()
      setBanner({ tone: 'success', text })
      query.reload()
    } catch (reason) {
      setBanner({ tone: 'error', text: t(errorMessageKey(reason, 'reminders.saveError')) })
    } finally {
      setBusyId(null)
    }
  }

  const storedCard = (item: EvaluatedReminder<Reminder>) => (
    <StoredCard
      key={item.reminder.id}
      item={item}
      plate={
        item.reminder.vehicleId
          ? (plateById.get(item.reminder.vehicleId) ?? item.reminder.vehicleId)
          : null
      }
      busy={busyId === item.reminder.id}
      onDone={() =>
        void run(item.reminder, async () => {
          const rescheduled = await completeReminder(
            item.reminder,
            today,
            item.evaluation.latestOdometerKm,
            profile.uid,
          )
          return t(rescheduled ? 'reminders.doneRescheduled' : 'reminders.doneCompleted')
        })
      }
      onSnooze={(days) =>
        void run(item.reminder, async () => {
          const until = await snoozeReminder(item.reminder, today, days, profile.uid)
          return t('reminders.snoozedDone', {
            date: formatBusinessDate(until, locale),
          })
        })
      }
      onUnsnooze={() =>
        void run(item.reminder, async () => {
          await unsnoozeReminder(item.reminder, profile.uid)
          return t('reminders.saved')
        })
      }
      onReopen={() =>
        void run(item.reminder, async () => {
          await reopenReminder(item.reminder, profile.uid)
          return t('reminders.saved')
        })
      }
      onEdit={() => setFormReminder(item.reminder)}
      onDelete={() => setDeleteTarget(item.reminder)}
    />
  )

  async function confirmDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    setBanner(null)
    try {
      await softDeleteReminder(deleteTarget.id, profile.uid)
      setDeleteTarget(null)
      setBanner({ tone: 'success', text: t('reminders.deleted') })
      query.reload()
    } catch (reason) {
      setDeleteTarget(null)
      setBanner({ tone: 'error', text: t(errorMessageKey(reason, 'reminders.saveError')) })
    } finally {
      setDeleting(false)
    }
  }

  const loading = query.loading && !query.data
  const nothingAtAll = evaluated.length === 0 && autos.length === 0

  const section = (title: string, children: React.ReactNode, count: number) =>
    count > 0 ? (
      <section aria-label={title} className="space-y-3">
        <h2 className="font-display text-xl font-medium text-ink-900">{title}</h2>
        <div className="grid gap-4 xl:grid-cols-2">{children}</div>
      </section>
    ) : null

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('nav.reminders')}
        subtitle={t('reminders.subtitle')}
        icon="bell"
        actions={
          <button type="button" className="btn-accent" onClick={() => setFormReminder('new')}>
            <Icon name="plus" className="h-4.5 w-4.5" />
            {t('reminders.add')}
          </button>
        }
      />

      {banner && (
        <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
          {banner.text}
        </Notice>
      )}

      {formReminder !== null && (
        <ReminderForm
          key={formReminder === 'new' ? 'new' : formReminder.id}
          reminder={formReminder === 'new' ? null : formReminder}
          vehicles={vehicles}
          onSaved={() => {
            setFormReminder(null)
            setBanner({ tone: 'success', text: t('reminders.saved') })
            query.reload()
          }}
          onCancel={() => setFormReminder(null)}
          onError={(text) => setBanner({ tone: 'error', text })}
        />
      )}

      {loading ? (
        <LoadingState />
      ) : query.error && !query.data ? (
        <ErrorState message={t('reminders.loadError')} onRetry={query.reload} />
      ) : nothingAtAll ? (
        formReminder === null && (
          <div className="space-y-4">
            <EmptyState title={t('reminders.empty')} hint={t('reminders.emptyHint')} />
            <div className="text-center">
              <button
                type="button"
                className="btn-primary"
                onClick={() => setFormReminder('new')}
              >
                <Icon name="plus" className="h-4.5 w-4.5" />
                {t('reminders.add')}
              </button>
            </div>
          </div>
        )
      ) : (
        <div
          className={`space-y-6 transition-opacity ${query.loading ? 'opacity-60' : ''}`}
          aria-busy={query.loading}
        >
          {query.error && (
            <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
          )}
          <section className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-3">
            <KpiCard
              hero
              label={t('reminders.summaryOverdue')}
              value={formatNumber(overdueCount, 0)}
              tone={overdueCount > 0 ? 'negative' : 'default'}
              icon="alert"
            />
            <KpiCard
              label={t('reminders.summaryDueSoon')}
              value={formatNumber(dueSoonCount, 0)}
              icon="bell"
            />
            <KpiCard
              label={t('reminders.summaryActive')}
              value={formatNumber(attention.length + later.length + snoozed.length, 0)}
              icon="calendar"
            />
          </section>

          <div className="card grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
            <div>
              <label className="label text-xs" htmlFor="reminders-search">
                {t('common.search')}
              </label>
              <input
                id="reminders-search"
                type="search"
                className="input"
                placeholder={t('reminders.searchPlaceholder')}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <div>
              <label className="label text-xs" htmlFor="reminders-section-filter">
                {t('common.status')}
              </label>
              <select
                id="reminders-section-filter"
                className="input"
                value={sectionFilter}
                onChange={(event) =>
                  setSectionFilter(event.target.value as ReminderSectionFilter)
                }
              >
                <option value="all">{t('common.all')}</option>
                <option value="attention">{t('reminders.sectionAttention')}</option>
                <option value="later">{t('reminders.sectionLater')}</option>
                <option value="snoozed">{t('reminders.sectionSnoozed')}</option>
                <option value="done">{t('reminders.sectionDone')}</option>
              </select>
            </div>
          </div>

          {noMatches && <EmptyState title={t('reminders.noMatches')} />}

          {section(
            t('reminders.sectionAttention'),
            <>
              {visibleAutos.map((item) => (
                <AutoCard
                  key={item.id}
                  item={item}
                  plate={
                    item.kind === 'loan' || item.kind === 'flexible-loan-quiet'
                      ? null
                      : (plateById.get(item.vehicleId) ?? item.vehicleId)
                  }
                />
              ))}
              {visibleAttention.map(storedCard)}
            </>,
            visibleAutos.length + visibleAttention.length,
          )}
          {section(t('reminders.sectionLater'), visibleLater.map(storedCard), visibleLater.length)}
          {section(t('reminders.sectionSnoozed'), visibleSnoozed.map(storedCard), visibleSnoozed.length)}
          {section(t('reminders.sectionDone'), visibleDone.map(storedCard), visibleDone.length)}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('reminders.deleteConfirm')}
        body={t('reminders.deleteBody')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null)
        }}
      />
    </div>
  )
}
