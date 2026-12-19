import { driverAccountSummary, effectiveDepositTarget, rentReceivable, type DriverEntryLike } from '@/domain/driverAccount'
import { loanPayments, loanProgress, loanRepaymentType, type LoanPaymentLike } from '@/domain/loans'
import { addDays, parseBusinessDate } from '@/lib/dates'
import { isDriverActive, vehicleStatus } from '@/domain/entityStatus'
import type { Loan, Reminder, VehicleLog } from '@/types/models'

/**
 * Phase 9 reminder logic. Pure functions only: stored reminders live in the
 * `reminders` collection, while loan / pending-rent / missing-yesterday
 * reminders are derived here and never stored.
 *
 * Severity rules:
 * - date: overdue when the due date is before today; upcoming from
 *   `remindDaysBefore` days before the due date through the due date itself.
 * - odometer: overdue once the latest reading reaches the due km; upcoming
 *   within `remindKmBefore` km (default 500) of it. With no odometer reading
 *   for the vehicle the km side is simply not due yet (shown as "later").
 * - a reminder with both a date and a km takes the worse of the two.
 * - snoozed reminders (snoozedUntil after today) and completed ones never
 *   appear in Needs attention; they reappear on the snooze date.
 */

export type ReminderSeverity = 'overdue' | 'upcoming' | 'later' | 'snoozed' | 'done'

export type ReminderLike = Pick<
  Reminder,
  | 'id'
  | 'type'
  | 'title'
  | 'vehicleId'
  | 'dueDate'
  | 'dueOdometerKm'
  | 'repeatEvery'
  | 'repeatUnit'
  | 'remindDaysBefore'
  | 'remindKmBefore'
  | 'snoozedUntil'
  | 'completedAt'
> & { deletedAt?: unknown }

export const DEFAULT_REMIND_KM_BEFORE = 500
/** Loan installments surface this many days before they are due. */
export const LOAN_REMIND_DAYS_BEFORE = 7
/** Rent still pending after this many days becomes an automatic reminder. */
export const PENDING_RENT_REMIND_AFTER_DAYS = 2
/** Unpaid rent older than this is a driver-owes reminder (Phase 6). */
export const DRIVER_OWES_REMIND_AFTER_DAYS = 7
/** Flexible/one-time loan with no payment for this long is reminded. */
export const FLEXIBLE_LOAN_QUIET_DAYS = 30

/** Whole days from `from` to `to` (positive when `to` is later). */
export function diffDays(to: string, from: string): number {
  return Math.round(
    (parseBusinessDate(to).getTime() - parseBusinessDate(from).getTime()) / 86_400_000,
  )
}

type LogOdoLike = Pick<VehicleLog, 'vehicleId' | 'businessDate' | 'odometerReading'> & {
  deletedAt?: unknown
}

/**
 * Latest odometer reading per vehicle: the reading on the most recent
 * business date (the largest reading wins a same-day tie). Soft-deleted logs
 * and logs without a reading are ignored.
 */
export function latestOdometerByVehicle(
  logs: LogOdoLike[],
): Map<string, { odometerKm: number; businessDate: string }> {
  const map = new Map<string, { odometerKm: number; businessDate: string }>()
  for (const log of logs) {
    if (log.deletedAt) continue
    const reading = log.odometerReading
    if (typeof reading !== 'number' || !Number.isFinite(reading)) continue
    const current = map.get(log.vehicleId)
    if (
      !current ||
      log.businessDate > current.businessDate ||
      (log.businessDate === current.businessDate && reading > current.odometerKm)
    ) {
      map.set(log.vehicleId, { odometerKm: reading, businessDate: log.businessDate })
    }
  }
  return map
}

export interface ReminderEvaluation {
  severity: ReminderSeverity
  /** Days until the due date; negative when overdue. Null without a due date. */
  daysUntil: number | null
  /** Km left until the due odometer; <= 0 when reached. Null without a due km or a reading. */
  kmRemaining: number | null
  latestOdometerKm: number | null
}

function worse(a: 'overdue' | 'upcoming' | 'later', b: 'overdue' | 'upcoming' | 'later') {
  const rank = { overdue: 0, upcoming: 1, later: 2 } as const
  return rank[a] <= rank[b] ? a : b
}

export function evaluateReminder(
  reminder: ReminderLike,
  today: string,
  latestOdometerKm: number | null,
): ReminderEvaluation {
  const daysUntil = reminder.dueDate ? diffDays(reminder.dueDate, today) : null
  const kmRemaining =
    reminder.dueOdometerKm !== null && latestOdometerKm !== null
      ? reminder.dueOdometerKm - latestOdometerKm
      : null

  if (reminder.completedAt) {
    return { severity: 'done', daysUntil, kmRemaining, latestOdometerKm }
  }
  if (reminder.snoozedUntil && reminder.snoozedUntil > today) {
    return { severity: 'snoozed', daysUntil, kmRemaining, latestOdometerKm }
  }

  let severity: 'overdue' | 'upcoming' | 'later' = 'later'
  if (daysUntil !== null) {
    const remind = Math.max(0, reminder.remindDaysBefore ?? 0)
    severity = worse(
      severity,
      daysUntil < 0 ? 'overdue' : daysUntil <= remind ? 'upcoming' : 'later',
    )
  }
  if (reminder.dueOdometerKm !== null && kmRemaining !== null) {
    const remindKm = Math.max(0, reminder.remindKmBefore ?? DEFAULT_REMIND_KM_BEFORE)
    severity = worse(
      severity,
      kmRemaining <= 0 ? 'overdue' : kmRemaining <= remindKm ? 'upcoming' : 'later',
    )
  }
  return { severity, daysUntil, kmRemaining, latestOdometerKm }
}

export interface EvaluatedReminder<T extends ReminderLike = ReminderLike> {
  reminder: T
  evaluation: ReminderEvaluation
}

const SEVERITY_RANK: Record<ReminderSeverity, number> = {
  overdue: 0,
  upcoming: 1,
  later: 2,
  snoozed: 3,
  done: 4,
}

/** Overdue first (most overdue first), then upcoming, later, snoozed, done. */
export function sortEvaluatedReminders<T extends ReminderLike>(
  items: EvaluatedReminder<T>[],
): EvaluatedReminder<T>[] {
  const key = (item: EvaluatedReminder<T>) =>
    item.evaluation.daysUntil ?? Number.POSITIVE_INFINITY
  const kmKey = (item: EvaluatedReminder<T>) =>
    item.evaluation.kmRemaining ?? Number.POSITIVE_INFINITY
  return [...items].sort(
    (a, b) =>
      SEVERITY_RANK[a.evaluation.severity] - SEVERITY_RANK[b.evaluation.severity] ||
      key(a) - key(b) ||
      kmKey(a) - kmKey(b) ||
      a.reminder.title.localeCompare(b.reminder.title) ||
      a.reminder.id.localeCompare(b.reminder.id),
  )
}

export function evaluateReminders<T extends ReminderLike>(
  reminders: T[],
  today: string,
  latestOdometer: Map<string, { odometerKm: number; businessDate: string }>,
): EvaluatedReminder<T>[] {
  return sortEvaluatedReminders(
    reminders
      .filter((reminder) => !reminder.deletedAt)
      .map((reminder) => ({
        reminder,
        evaluation: evaluateReminder(
          reminder,
          today,
          reminder.vehicleId
            ? (latestOdometer.get(reminder.vehicleId)?.odometerKm ?? null)
            : null,
        ),
      })),
  )
}

/** Reminders that belong in Home's Needs attention box. */
export function attentionReminders<T extends ReminderLike>(
  evaluated: EvaluatedReminder<T>[],
): EvaluatedReminder<T>[] {
  return evaluated.filter(
    (item) =>
      item.evaluation.severity === 'overdue' || item.evaluation.severity === 'upcoming',
  )
}

/* ------------------------------------------------------------ done / snooze */

function addMonthsClamped(date: string, months: number): string {
  const year = Number(date.slice(0, 4))
  const monthIndex = Number(date.slice(5, 7)) - 1
  const day = Number(date.slice(8, 10))
  const total = year * 12 + monthIndex + months
  const nextYear = Math.floor(total / 12)
  const nextMonth = total % 12
  const lastDay = new Date(Date.UTC(nextYear, nextMonth + 1, 0)).getUTCDate()
  const mm = String(nextMonth + 1).padStart(2, '0')
  const dd = String(Math.min(day, lastDay)).padStart(2, '0')
  return `${nextYear}-${mm}-${dd}`
}

export function addRepeatInterval(
  date: string,
  every: number,
  unit: 'days' | 'months' | 'years',
): string {
  if (unit === 'days') return addDays(date, every)
  if (unit === 'months') return addMonthsClamped(date, every)
  return addMonthsClamped(date, every * 12)
}

export interface CompleteReminderPatch {
  dueDate: string | null
  dueOdometerKm: number | null
  /** True when the reminder does not repeat and is finished. */
  completed: boolean
  snoozedUntil: null
  lastCompletedDate: string
}

/**
 * What "Done" does. A repeating reminder schedules its next occurrence:
 * date repeats advance the due date (repeatedly, until it is after today,
 * so finishing very late does not leave it immediately overdue again; the
 * anniversary day is preserved when finishing early), km repeats advance
 * the due odometer by the interval (repeatedly past the current reading).
 * A reminder with both a date and a km advances only the dimension its
 * repeat unit names. Anything else is completed.
 */
export function completeReminderPatch(
  reminder: ReminderLike,
  today: string,
  latestOdometerKm: number | null = null,
): CompleteReminderPatch {
  const base: CompleteReminderPatch = {
    dueDate: reminder.dueDate,
    dueOdometerKm: reminder.dueOdometerKm,
    completed: true,
    snoozedUntil: null,
    lastCompletedDate: today,
  }
  const every = reminder.repeatEvery
  const unit = reminder.repeatUnit
  if (!every || every <= 0 || !unit) return base

  if (unit === 'km') {
    if (reminder.dueOdometerKm === null) return base
    let next = reminder.dueOdometerKm + every
    let guard = 0
    while (latestOdometerKm !== null && next <= latestOdometerKm && guard < 1000) {
      next += every
      guard += 1
    }
    return { ...base, dueOdometerKm: next, completed: false }
  }

  if (!reminder.dueDate) return base
  let next = addRepeatInterval(reminder.dueDate, every, unit)
  let guard = 0
  while (next <= today && guard < 1000) {
    next = addRepeatInterval(next, every, unit)
    guard += 1
  }
  return { ...base, dueDate: next, completed: false }
}

/** Snoozing hides a reminder until this date (it shows again on that date). */
export function snoozeUntilDate(today: string, days: number): string {
  return addDays(today, Math.max(1, Math.round(days)))
}

/* ------------------------------------------------------- automatic reminders */

export type AutoReminder =
  | {
      kind: 'loan'
      id: string
      severity: 'overdue' | 'upcoming'
      loanId: string
      loanName: string
      dueDate: string
      daysUntil: number
      installmentLkr: number
    }
  | {
      kind: 'pending-rent'
      id: string
      severity: 'overdue'
      logId: string
      vehicleId: string
      businessDate: string
      daysPending: number
      rentLkr: number
    }
  | {
      kind: 'deposit-below-target'
      id: string
      severity: 'upcoming'
      vehicleId: string
      driverName?: string
      businessDate: string
      heldLkr: number
      targetLkr: number
    }
  | {
      kind: 'driver-owes-old'
      id: string
      severity: 'overdue'
      vehicleId: string
      driverName?: string
      businessDate: string
      amountLkr: number
      daysOld: number
    }
  | {
      kind: 'flexible-loan-quiet'
      id: string
      severity: 'upcoming'
      loanId: string
      loanName: string
      businessDate: string
      remainingLkr: number
      daysQuiet: number
    }
  | {
      kind: 'missing-yesterday'
      id: string
      severity: 'overdue'
      vehicleId: string
      businessDate: string
    }

type AutoLogLike = Pick<
  VehicleLog,
  'id' | 'businessDate' | 'vehicleId' | 'driverId' | 'status' | 'vehicleRentLkr' | 'rentCashReceivedLkr' | 'rentOffsetLkr'
> & { deletedAt?: unknown }

type AutoLoanLike = Pick<
  Loan,
  | 'id'
  | 'name'
  | 'amountBorrowedLkr'
  | 'startDate'
  | 'repaymentType'
  | 'interestType'
  | 'monthlyInstallmentLkr'
  | 'dueDayOfMonth'
  | 'termMonths'
  | 'paidBeforeAppLkr'
  | 'isActive'
> & { deletedAt?: unknown }

/**
 * Reminders generated from live data, never stored:
 * - a loan installment due within 7 days or overdue (Phase 8 next-due logic),
 * - rent still pending more than 2 days after its business date,
 * - no driver entry for yesterday, per active vehicle.
 */
export function autoReminders(input: {
  loans: AutoLoanLike[]
  transactions: LoanPaymentLike[]
  logs: AutoLogLike[]
  activeVehicleIds: string[]
  today: string
  vehicles?: { id: string; currentDriverId?: string | null; securityDepositTargetLkr?: number | null; isActive?: boolean; status?: string | null; deletedAt?: unknown }[]
  drivers?: { id: string; name: string; securityDepositTargetLkr?: number | null; isActive?: boolean; status?: string | null; deletedAt?: unknown }[]
  driverEntries?: DriverEntryLike[]
}): AutoReminder[] {
  const out: AutoReminder[] = []

  for (const loan of input.loans) {
    if (loan.deletedAt || loan.isActive === false) continue
    const progress = loanProgress(loan, input.transactions, input.today)
    if (!progress.nextDueDate) continue
    const daysUntil = diffDays(progress.nextDueDate, input.today)
    if (daysUntil > LOAN_REMIND_DAYS_BEFORE) continue
    out.push({
      kind: 'loan',
      id: `auto:loan:${loan.id}:${progress.nextDueDate}`,
      severity: daysUntil < 0 ? 'overdue' : 'upcoming',
      loanId: loan.id,
      loanName: loan.name,
      dueDate: progress.nextDueDate,
      daysUntil,
      installmentLkr: loan.monthlyInstallmentLkr ?? 0,
    })
  }

  const liveLogs = input.logs.filter((log) => !log.deletedAt)
  for (const log of liveLogs) {
    if (log.status !== 'pending') continue
    const daysPending = diffDays(input.today, log.businessDate)
    if (daysPending <= PENDING_RENT_REMIND_AFTER_DAYS) continue
    out.push({
      kind: 'pending-rent',
      id: `auto:pending:${log.id}`,
      severity: 'overdue',
      logId: log.id,
      vehicleId: log.vehicleId,
      businessDate: log.businessDate,
      daysPending,
      rentLkr: log.vehicleRentLkr,
    })
  }


  /* Phase 6: deposit below target, old driver arrears, quiet flexible loans.
     Flexible/one-time loans have no due date, so they are reminded only when
     nothing has been paid for a long while — never as "overdue". */
  const driverNameById = new Map((input.drivers ?? []).map((d) => [d.id, d.name]))
  for (const driver of input.drivers ?? []) {
    if (!isDriverActive(driver)) continue
    const assigned = (input.vehicles ?? []).find((v) => v.currentDriverId === driver.id)
    const target = effectiveDepositTarget(driver, assigned) ?? 0
    if (target <= 0) continue
    const held = driverAccountSummary({
      entries: (input.driverEntries ?? []).filter((e) => e.driverId === driver.id),
    }).depositHeld
    if (held < target) {
      out.push({
        kind: 'deposit-below-target',
        id: `auto:deposit:driver:${driver.id}`,
        severity: 'upcoming',
        vehicleId: assigned?.id ?? '',
        driverName: driver.name,
        businessDate: input.today,
        heldLkr: held,
        targetLkr: target,
      })
    }
  }
  for (const vehicle of input.vehicles ?? []) {
    if (vehicleStatus(vehicle) !== 'active' || vehicle.currentDriverId) continue
    const target = vehicle.securityDepositTargetLkr ?? 0
    if (target <= 0) continue
    const held = driverAccountSummary({
      entries: (input.driverEntries ?? []).filter(
        (e) => e.vehicleId === vehicle.id && !e.driverId,
      ),
    }).depositHeld
    if (held < target) {
      out.push({
        kind: 'deposit-below-target',
        id: `auto:deposit:${vehicle.id}`,
        severity: 'upcoming',
        vehicleId: vehicle.id,
        businessDate: input.today,
        heldLkr: held,
        targetLkr: target,
      })
    }
  }
  const arrearsByKey = new Map<string, { vehicleId: string; driverName?: string; amount: number; oldest: string }>()
  for (const log of liveLogs) {
    const receivable = rentReceivable(log)
    if (receivable <= 0) continue
    if (diffDays(input.today, log.businessDate) <= DRIVER_OWES_REMIND_AFTER_DAYS) continue
    const key = `${log.vehicleId}|${log.driverId ?? ''}`
    const row = arrearsByKey.get(key) ?? {
      vehicleId: log.vehicleId,
      driverName: log.driverId ? driverNameById.get(log.driverId) : undefined,
      amount: 0,
      oldest: log.businessDate,
    }
    row.amount += receivable
    if (log.businessDate < row.oldest) row.oldest = log.businessDate
    arrearsByKey.set(key, row)
  }
  for (const [key, row] of arrearsByKey) {
    out.push({
      kind: 'driver-owes-old',
      id: `auto:driver-owes:${key}:${row.oldest}`,
      severity: 'overdue',
      vehicleId: row.vehicleId,
      driverName: row.driverName,
      businessDate: row.oldest,
      amountLkr: Math.round(row.amount * 100) / 100,
      daysOld: diffDays(input.today, row.oldest),
    })
  }
  for (const loan of input.loans) {
    if (loan.deletedAt || loan.isActive === false) continue
    if (loanRepaymentType(loan) === 'fixed') continue
    const progress = loanProgress(loan, input.transactions, input.today)
    if (progress.remaining <= 0) continue
    const payments = loanPayments(loan.id, input.transactions)
    const lastActivity = payments[0]?.businessDate ?? loan.startDate
    const daysQuiet = diffDays(input.today, lastActivity)
    if (daysQuiet < FLEXIBLE_LOAN_QUIET_DAYS) continue
    out.push({
      kind: 'flexible-loan-quiet',
      id: `auto:flexible-quiet:${loan.id}:${lastActivity}`,
      severity: 'upcoming',
      loanId: loan.id,
      loanName: loan.name,
      businessDate: lastActivity,
      remainingLkr: progress.remaining,
      daysQuiet,
    })
  }

  const yesterday = addDays(input.today, -1)
  const enteredYesterday = new Set(
    liveLogs
      .filter((log) => log.businessDate === yesterday)
      .map((log) => log.vehicleId),
  )
  for (const vehicleId of input.activeVehicleIds) {
    if (enteredYesterday.has(vehicleId)) continue
    out.push({
      kind: 'missing-yesterday',
      id: `auto:missing:${vehicleId}:${yesterday}`,
      severity: 'overdue',
      vehicleId,
      businessDate: yesterday,
    })
  }

  const rank = { overdue: 0, upcoming: 1 } as const
  const dateOf = (item: AutoReminder) =>
    item.kind === 'loan' ? item.dueDate : item.businessDate
  return out.sort(
    (a, b) =>
      rank[a.severity] - rank[b.severity] ||
      (dateOf(a) < dateOf(b) ? -1 : dateOf(a) > dateOf(b) ? 1 : 0) ||
      a.id.localeCompare(b.id),
  )
}

/**
 * Home coherence helper: the "X days not entered this month" aggregate line
 * is redundant when yesterday is in the current month and every missing day
 * this month is yesterday (already shown as its own automatic reminder).
 */
export function missingAggregateIsOnlyYesterday(input: {
  missingThisMonth: number
  missingYesterdayCount: number
  yesterday: string
  currentMonthRange: { from: string | null; to: string | null }
}): boolean {
  const { from, to } = input.currentMonthRange
  if (!from || !to) return false
  if (input.yesterday < from || input.yesterday > to) return false
  return (
    input.missingYesterdayCount > 0 &&
    input.missingThisMonth === input.missingYesterdayCount
  )
}

/* --------------------------------------------------------------------- ics */

/** RFC 5545 text escaping: backslash, semicolon, comma and newlines. */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n')
}

/** Folds a content line to at most 75 octets per physical line (RFC 5545). */
export function foldIcsLine(line: string): string {
  const encoder = new TextEncoder()
  if (encoder.encode(line).length <= 75) return line
  const parts: string[] = []
  let current = ''
  let currentBytes = 0
  let limit = 75
  for (const char of line) {
    const bytes = encoder.encode(char).length
    if (currentBytes + bytes > limit) {
      parts.push(current)
      current = char
      currentBytes = bytes
      limit = 74 // continuation lines start with one space
    } else {
      current += char
      currentBytes += bytes
    }
  }
  if (current) parts.push(current)
  return parts.join('\r\n ')
}

function icsDate(date: string): string {
  return date.replace(/-/g, '')
}

function icsUtcStamp(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}` +
    `T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`
  )
}

/**
 * A one-event .ics file generated in the browser (no dependencies), so the
 * phone calendar can alert while the app is closed. The event is 09:00–10:00
 * local (floating) time on the due date; the VALARM fires
 * `remindDaysBefore` days before it (one hour before when that is 0).
 */
export function buildReminderIcs(input: {
  uid: string
  title: string
  description?: string
  dueDate: string
  remindDaysBefore: number
  now?: Date
}): string {
  const remind = Math.max(0, Math.round(input.remindDaysBefore))
  const trigger = remind > 0 ? `-P${remind}D` : '-PT1H'
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//LK Fleet//Reminders//EN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${input.uid}@lk-fleet`,
    `DTSTAMP:${icsUtcStamp(input.now ?? new Date())}`,
    `DTSTART:${icsDate(input.dueDate)}T090000`,
    `DTEND:${icsDate(input.dueDate)}T100000`,
    `SUMMARY:${escapeIcsText(input.title)}`,
  ]
  if (input.description) {
    lines.push(`DESCRIPTION:${escapeIcsText(input.description)}`)
  }
  lines.push(
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(input.title)}`,
    `TRIGGER:${trigger}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  )
  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`
}

/* ------------------------------------------- CRUD Phase 5: search/filter */

export type ReminderSectionFilter = 'all' | 'attention' | 'later' | 'snoozed' | 'done'

/** Which list section a severity belongs to (attention = overdue + upcoming). */
export function reminderSection(severity: ReminderSeverity): Exclude<ReminderSectionFilter, 'all'> {
  return severity === 'overdue' || severity === 'upcoming' ? 'attention' : severity
}

/** Search title/notes/vehicle/type. `plate` is the display plate, if known. */
export function matchesReminderSearch(
  reminder: Pick<Reminder, 'title' | 'notes' | 'vehicleId' | 'type'>,
  search: string,
  plate?: string | null,
): boolean {
  const term = search.trim().toLowerCase()
  if (!term) return true
  return [reminder.title, reminder.notes, reminder.vehicleId, reminder.type, plate]
    .some((value) => value?.toLowerCase().includes(term))
}
