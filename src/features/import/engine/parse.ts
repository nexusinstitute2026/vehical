import * as XLSX from 'xlsx'

/** Canonical sheet names the importer understands. Anything else is ignored. */
export const SHEET = {
  ke0595Income: 'KE0595 INCOME',
  googleForm: 'GOOGLE FORM',
  expenses: 'EXPENSES',
  otherIncome: 'OTHER INCOME',
  driverIncome: 'driver income',
} as const

export type KnownSheetName = (typeof SHEET)[keyof typeof SHEET]

const KNOWN_SHEET_NAMES: readonly string[] = Object.values(SHEET)

/** `"ke0595 income "` → `KE0595 INCOME`; unknown names are only trimmed. */
export function canonicalSheetName(raw: string): string {
  const text = raw.replace(/\s+/g, ' ').trim()
  const match = KNOWN_SHEET_NAMES.find((name) => name.toLowerCase() === text.toLowerCase())
  return match ?? text
}

/** A sheet exactly as it sits in the file: row 0 is sheet row 1, cells are raw. */
export interface RawSheet {
  name: string
  /** Raw cell values. Excel serial dates stay numbers; error cells stay strings. */
  rows: unknown[][]
}

export interface ParsedWorkbook {
  fileName: string
  sheets: RawSheet[]
}

function isEmptyCell(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '')
}

function normaliseRows(raw: unknown[][]): unknown[][] {
  const width = raw.reduce((max, row) => Math.max(max, row.length), 0)
  const rows = raw.map((row) => {
    const padded: unknown[] = []
    for (let i = 0; i < width; i += 1) padded.push(row[i] ?? null)
    return padded
  })
  while (rows.length > 0 && rows[rows.length - 1].every(isEmptyCell)) rows.pop()
  return rows
}

/**
 * Parses an .xlsx / .xls / .csv buffer into raw sheets.
 *
 * CSV files carry one sheet, so the sheet is named after the file
 * (`EXPENSES.csv` → `EXPENSES`) — that is how the column map finds it.
 */
export function parseWorkbookBuffer(
  data: ArrayBuffer | Uint8Array,
  fileName: string,
): ParsedWorkbook {
  const isCsv = /\.csv$/i.test(fileName)
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  const workbook = XLSX.read(bytes, { type: 'array', cellDates: false, dense: false })

  const sheets: RawSheet[] = workbook.SheetNames.map((name) => {
    const sheet = workbook.Sheets[name]
    const raw = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: true,
      defval: null,
      blankrows: true,
    })
    return { name: canonicalSheetName(name), rows: normaliseRows(raw as unknown[][]) }
  })

  if (isCsv && sheets.length === 1) {
    const base = fileName.replace(/\.csv$/i, '').replace(/^.*[\\/]/, '')
    sheets[0] = { ...sheets[0], name: canonicalSheetName(base) }
  }

  return { fileName, sheets }
}

/** Browser entry point used by the wizard (`File` from a drop zone or input). */
export async function parseWorkbookFile(file: File): Promise<ParsedWorkbook> {
  const buffer = await file.arrayBuffer()
  return parseWorkbookBuffer(buffer, file.name)
}
