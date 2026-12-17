import {
  endOfMonth,
  isBusinessDate,
  startOfMonth,
  todayBusinessDate,
  type DateRange,
} from '@/lib/dates'

/**
 * The shared period every list page filters by (Phase 2). One selection is
 * kept for the whole app, so moving between pages keeps the same month.
 *
 * Default is All time, preserving the dashboard/ledger totals the owner
 * already trusts; Home switches its own default to the current month in
 * Phase 5.
 */
export type MonthPeriod =
  | { kind: 'month'; month: string } // YYYY-MM
  | { kind: 'all' }
  | { kind: 'custom'; range: DateRange }

export const ALL_TIME_PERIOD: MonthPeriod = { kind: 'all' }

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/

export function isMonthKey(value: unknown): value is string {
  return typeof value === 'string' && MONTH_RE.test(value)
}

export function currentMonthKey(today: string = todayBusinessDate()): string {
  return today.slice(0, 7)
}

export function addMonths(month: string, delta: number): string {
  const year = Number(month.slice(0, 4))
  const index = Number(month.slice(5, 7)) - 1 + delta
  const nextYear = year + Math.floor(index / 12)
  const nextMonth = ((index % 12) + 12) % 12
  return `${String(nextYear).padStart(4, '0')}-${String(nextMonth + 1).padStart(2, '0')}`
}

/** Full calendar month, first to last day (not capped at today). */
export function monthRange(month: string): DateRange {
  const first = startOfMonth(`${month}-01`)
  return { from: first, to: endOfMonth(first) }
}

export function periodRange(period: MonthPeriod): DateRange {
  switch (period.kind) {
    case 'month':
      return monthRange(period.month)
    case 'custom':
      return period.range
    case 'all':
    default:
      return { from: null, to: null }
  }
}

/**
 * Stepping with ‹ ›. From All time, ‹ lands on the current month (so last
 * month is one more tap) and › does nothing. From Custom, stepping first
 * returns to the current month.
 */
export function stepPeriod(
  period: MonthPeriod,
  delta: -1 | 1,
  today: string = todayBusinessDate(),
): MonthPeriod {
  if (period.kind === 'month') return { kind: 'month', month: addMonths(period.month, delta) }
  if (period.kind === 'all' && delta === 1) return period
  return { kind: 'month', month: currentMonthKey(today) }
}

export function serializePeriod(period: MonthPeriod): string {
  return JSON.stringify(period)
}

export function parsePeriod(raw: string | null): MonthPeriod {
  if (!raw) return ALL_TIME_PERIOD
  try {
    const value = JSON.parse(raw) as Partial<MonthPeriod> & {
      month?: unknown
      range?: { from?: unknown; to?: unknown }
    }
    if (value.kind === 'month' && isMonthKey(value.month)) {
      return { kind: 'month', month: value.month }
    }
    if (value.kind === 'custom' && value.range) {
      const from = isBusinessDate(value.range.from) ? value.range.from : null
      const to = isBusinessDate(value.range.to) ? value.range.to : null
      if (from || to) return { kind: 'custom', range: { from, to } }
    }
    return ALL_TIME_PERIOD
  } catch {
    return ALL_TIME_PERIOD
  }
}
