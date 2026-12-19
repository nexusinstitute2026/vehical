import { enumerateDates, type DateRange } from '@/lib/dates'
import type { LogStatus, VehicleLog } from '@/types/models'
import { rentCashReceived, rentOffset, rentReceivable } from '@/domain/driverAccount'

/**
 * Daily Income day rows (Phase 3): one row per day in the selected period.
 * Entered days come from live vehicle logs; days up to today with no live
 * log for an active vehicle become "Not entered" rows. Derived only — no
 * new collection (spec 6.3).
 */

export type DailyRow =
  | { kind: 'log'; businessDate: string; vehicleId: string; log: VehicleLog }
  | { kind: 'missing'; businessDate: string; vehicleId: string }

export interface MissingDay {
  vehicleId: string
  businessDate: string
}

/**
 * Missing rows are only generated for a bounded range (a month, or a custom
 * range up to this many days). All Time and very long custom ranges list the
 * entered logs only, so row generation is never unbounded.
 */
export const MAX_MISSING_RANGE_DAYS = 92

type LogLike = Pick<VehicleLog, 'businessDate' | 'vehicleId'> & { deletedAt?: unknown }

/**
 * Dates in [from, min(to, today)] with no live log, per vehicle. Future days
 * are never missing; a soft-deleted log does not count as entered.
 */
export function missingDays(
  range: DateRange,
  today: string,
  logs: LogLike[],
  vehicleIds: string[],
): MissingDay[] {
  if (!range.from || vehicleIds.length === 0) return []
  const end = range.to && range.to < today ? range.to : today
  if (range.from > end) return []
  const dates = enumerateDates(range.from, end)
  if (dates.length === 0 || dates.length > MAX_MISSING_RANGE_DAYS) return []

  const entered = new Set(
    logs
      .filter((log) => !log.deletedAt)
      .map((log) => `${log.vehicleId}|${log.businessDate}`),
  )
  const out: MissingDay[] = []
  for (const vehicleId of vehicleIds) {
    for (const businessDate of dates) {
      if (!entered.has(`${vehicleId}|${businessDate}`)) out.push({ vehicleId, businessDate })
    }
  }
  return out
}

/**
 * Merges entered logs with missing-day rows, newest first. Logs outside the
 * missing range (e.g. future-dated logs inside the selected month) are kept.
 */
export function buildDailyRows(input: {
  range: DateRange
  today: string
  logs: VehicleLog[]
  /** Active vehicles missing days are derived for (already vehicle-filtered). */
  activeVehicleIds: string[]
}): DailyRow[] {
  const rows: DailyRow[] = input.logs.map((log) => ({
    kind: 'log',
    businessDate: log.businessDate,
    vehicleId: log.vehicleId,
    log,
  }))
  for (const missing of missingDays(input.range, input.today, input.logs, input.activeVehicleIds)) {
    rows.push({ kind: 'missing', ...missing })
  }
  rows.sort((a, b) =>
    a.businessDate === b.businessDate
      ? a.vehicleId.localeCompare(b.vehicleId)
      : a.businessDate < b.businessDate
        ? 1
        : -1,
  )
  return rows
}

export interface DailySummary {
  rentReceived: number
  pendingCount: number
  pendingAmount: number
  daysEntered: number
  daysMissing: number
  /** False for All Time / over-long ranges, where missing days are not derived. */
  missingKnown: boolean
  distanceKm: number
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/** Summary numbers for the selected period + vehicle filter (not status/search). */
export function dailySummary(input: {
  range: DateRange
  today: string
  logs: VehicleLog[]
  activeVehicleIds: string[]
}): DailySummary {
  let rentReceived = 0
  let pendingCount = 0
  let pendingAmount = 0
  let distanceKm = 0
  for (const log of input.logs) {
    // Settlement-aware: received = cash + deducted from money owed to the
    // driver; pending = the unpaid receivable part only.
    rentReceived += rentCashReceived(log) + rentOffset(log)
    const receivable = rentReceivable(log)
    if (receivable > 0) {
      pendingCount += 1
      pendingAmount += receivable
    }
    if (log.dayKm !== null) distanceKm += log.dayKm
  }
  const missing = missingDays(input.range, input.today, input.logs, input.activeVehicleIds)
  const end = input.range.to && input.range.to < input.today ? input.range.to : input.today
  const missingKnown = Boolean(
    input.range.from &&
      input.range.from <= end &&
      enumerateDates(input.range.from, end).length <= MAX_MISSING_RANGE_DAYS,
  )
  return {
    rentReceived: round2(rentReceived),
    pendingCount,
    pendingAmount: round2(pendingAmount),
    daysEntered: input.logs.length,
    daysMissing: missing.length,
    missingKnown,
    distanceKm: round2(distanceKm),
  }
}

export type DailyStatusFilter = 'all' | LogStatus | 'missing'

export function rowMatchesStatus(row: DailyRow, filter: DailyStatusFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'missing') return row.kind === 'missing'
  return row.kind === 'log' && row.log.status === filter
}
