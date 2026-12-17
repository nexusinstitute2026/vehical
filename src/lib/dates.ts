export const BUSINESS_TZ = 'Asia/Colombo'

const dateOnlyFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

const BUSINESS_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** Today's date in the business timezone, as YYYY-MM-DD. Never derived from UTC. */
export function todayBusinessDate(now: Date = new Date()): string {
  return dateOnlyFormatter.format(now)
}

export function isBusinessDate(value: unknown): value is string {
  if (typeof value !== 'string' || !BUSINESS_DATE_RE.test(value)) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

/** Parses a business date to a UTC-midnight Date, safe for day arithmetic. */
export function parseBusinessDate(value: string): Date {
  return new Date(`${value}T00:00:00Z`)
}

export function toBusinessDate(date: Date): string {
  return date.toISOString().slice(0, 10)
}

export function addDays(value: string, days: number): string {
  const d = parseBusinessDate(value)
  d.setUTCDate(d.getUTCDate() + days)
  return toBusinessDate(d)
}

export function compareBusinessDate(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function minBusinessDate(a: string | null, b: string | null): string | null {
  if (!a) return b
  if (!b) return a
  return a <= b ? a : b
}

export function maxBusinessDate(a: string | null, b: string | null): string | null {
  if (!a) return b
  if (!b) return a
  return a >= b ? a : b
}

export function startOfMonth(value: string): string {
  return `${value.slice(0, 7)}-01`
}

export function endOfMonth(value: string): string {
  const d = parseBusinessDate(value)
  const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
  next.setUTCDate(next.getUTCDate() - 1)
  return toBusinessDate(next)
}

/** Monday-based week start. */
export function startOfWeek(value: string): string {
  const d = parseBusinessDate(value)
  const dow = d.getUTCDay() // 0 = Sunday
  const diff = dow === 0 ? 6 : dow - 1
  d.setUTCDate(d.getUTCDate() - diff)
  return toBusinessDate(d)
}

export type DatePreset = 'today' | 'week' | 'month' | 'all' | 'custom'

export interface DateRange {
  from: string | null
  to: string | null
}

export function presetRange(preset: DatePreset, today: string = todayBusinessDate()): DateRange {
  switch (preset) {
    case 'today':
      return { from: today, to: today }
    case 'week':
      return { from: startOfWeek(today), to: today }
    case 'month':
      return { from: startOfMonth(today), to: today }
    case 'all':
    default:
      return { from: null, to: null }
  }
}

export function isWithinRange(date: string, range: DateRange): boolean {
  if (range.from && date < range.from) return false
  if (range.to && date > range.to) return false
  return true
}

export function enumerateDates(from: string, to: string): string[] {
  if (from > to) return []
  const out: string[] = []
  let cursor = from
  let guard = 0
  while (cursor <= to && guard < 5000) {
    out.push(cursor)
    cursor = addDays(cursor, 1)
    guard += 1
  }
  return out
}

export function formatBusinessDate(
  value: string | null | undefined,
  locale: string = 'en-GB',
  options: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short', year: 'numeric' },
): string {
  if (!value || !isBusinessDate(value)) return '—'
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(parseBusinessDate(value))
}

/** Excel serial (1900 date system) -> YYYY-MM-DD. */
export function excelSerialToBusinessDate(serial: number): string | null {
  if (!Number.isFinite(serial) || serial <= 0) return null
  const ms = Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return null
  return toBusinessDate(d)
}

const ISO_TZ_RE =
  /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|([+-]\d{2}):?(\d{2}))$/i
const YMD_HMS_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/
const DMY_RE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/

/**
 * Sheet dates arrive as Excel serials, ISO 8601 timestamps, YYYY-MM-DD HH:mm:ss,
 * or DD/MM/YYYY HH:mm:ss. Instant values (Date or ISO strings with Z/offset) are
 * converted to Asia/Colombo; naive date/time values keep their wall-clock date.
 */
export function parseSheetDate(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    return todayBusinessDate(value)
  }
  if (typeof value === 'number') return excelSerialToBusinessDate(value)
  const raw = String(value).trim()
  if (!raw) return null

  const isoTz = raw.match(ISO_TZ_RE)
  if (isoTz) {
    if (!isBusinessDate(isoTz[1])) return null
    const tz = isoTz[3].toUpperCase() === 'Z' ? 'Z' : `${isoTz[4]}:${isoTz[5]}`
    const parsed = new Date(`${isoTz[1]}T${isoTz[2]}${tz}`)
    if (Number.isNaN(parsed.getTime())) return null
    return todayBusinessDate(parsed)
  }

  const ymd = raw.match(YMD_HMS_RE)
  if (ymd) {
    const candidate = `${ymd[1]}-${ymd[2]}-${ymd[3]}`
    return isBusinessDate(candidate) ? candidate : null
  }

  const dmy = raw.match(DMY_RE)
  if (dmy) {
    const candidate = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`
    return isBusinessDate(candidate) ? candidate : null
  }

  if (/^\d+(\.\d+)?$/.test(raw)) return excelSerialToBusinessDate(Number(raw))
  return null
}
