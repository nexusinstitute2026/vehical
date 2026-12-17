/**
 * Cell sanitisation for the Google Sheets import.
 *
 * The production workbook is full of `#REF!`, `#DIV/0!`, `N/A`, `" n"` and
 * amounts typed as text (`LKR 3,000`, `12,500.00`, `(1,234.50)`). None of that
 * may ever crash an import: every unusable value becomes `null` and the caller
 * records a warning so the admin sees it in the preview.
 */

/** Spreadsheet error literals — always null, never a hard failure. */
export const ERROR_CELL_TOKENS = [
  '#REF!',
  '#DIV/0!',
  '#DIV/0',
  '#N/A',
  '#VALUE!',
  '#NAME?',
  '#NUM!',
  '#NULL!',
  '#ERROR!',
] as const

/** Human placeholders that mean "no value", not "bad value". */
const PLACEHOLDER_TOKENS = ['n/a', 'na', 'n', 'null', 'none', 'nil', '-', '--', '—']

export interface SanitizedNumber {
  /** Parsed number, or null when the cell is empty / an error / a placeholder. */
  value: number | null
  /**
   * False only when the cell held something that looked like data but could not
   * be read as a number (e.g. "abc"). Empty, error and placeholder cells are
   * `ok: true` with `value: null` — they are expected noise, not failures.
   */
  ok: boolean
}

export function isErrorCell(raw: unknown): boolean {
  if (typeof raw !== 'string') return false
  return (ERROR_CELL_TOKENS as readonly string[]).includes(raw.trim().toUpperCase())
}

export function isPlaceholderCell(raw: unknown): boolean {
  if (typeof raw !== 'string') return false
  return PLACEHOLDER_TOKENS.includes(raw.trim().toLowerCase())
}

/**
 * Reads a money / quantity cell.
 *  - `LKR 3,000` → 3000, `12,500.00` → 12500, `(1,234.50)` → -1234.5
 *  - `#REF!`, `#DIV/0!`, `N/A`, `" n"`, empty → null with ok: true
 *  - `"abc"` → null with ok: false (the caller warns)
 */
export function sanitizeNumber(raw: unknown): SanitizedNumber {
  if (raw === null || raw === undefined) return { value: null, ok: true }
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? { value: raw, ok: true } : { value: null, ok: true }
  }
  if (raw instanceof Date) return { value: null, ok: true }
  if (typeof raw === 'boolean') return { value: null, ok: false }

  const text = String(raw).trim()
  if (!text) return { value: null, ok: true }
  if (isErrorCell(text) || isPlaceholderCell(text)) return { value: null, ok: true }

  let cleaned = text
    .replace(/lkr/gi, '')
    .replace(/rs\.?/gi, '')
    .replace(/[,\s\u00a0]/g, '')

  let negative = false
  if (/^\(.*\)$/.test(cleaned)) {
    negative = true
    cleaned = cleaned.slice(1, -1)
  }
  if (cleaned.startsWith('-')) {
    negative = true
    cleaned = cleaned.slice(1)
  } else if (cleaned.startsWith('+')) {
    cleaned = cleaned.slice(1)
  }

  if (!/^\d*\.?\d+$/.test(cleaned)) return { value: null, ok: false }
  const parsed = Number(cleaned)
  if (!Number.isFinite(parsed)) return { value: null, ok: false }
  return { value: negative ? -parsed : parsed, ok: true }
}

/** Text cells: error literals and blank/placeholder cells become null. */
export function sanitizeText(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null
  if (raw instanceof Date) return null
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw)
  const text = String(raw).trim()
  if (!text) return null
  if (isErrorCell(text) || isPlaceholderCell(text)) return null
  return text
}

/** Only absolute http(s) links survive; the storage rules expect a real URL. */
export function sanitizeUrl(raw: unknown): string | null {
  const text = sanitizeText(raw)
  if (!text) return null
  return /^https?:\/\/\S+$/i.test(text) ? text : null
}
