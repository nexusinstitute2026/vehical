/**
 * Pure import planner: workbook → planned Firestore writes. No Firebase here, so
 * the whole engine is unit-testable and the preview can run without a network.
 *
 * COLUMN MAP — the real workbook's headers are unreliable (`KE0595 INCOME!B1`
 * holds a timestamp, not the word DATE), so every sheet falls back to fixed
 * column positions. Adjust the indices below in ONE place when the real
 * workbook differs; the header text is still preferred when it is present.
 */
import { DEFAULT_RATES, calculateDriverEconomics, resolveDayKm, round2 } from '@/domain/calc'
import { summarizeLedger } from '@/domain/ledger'
import { normalizeAccountId, normalizeCategory } from '@/domain/normalize'
import { LEDGER_START_DATE } from '@/types/models'
import type {
  DayKmSource,
  ImportRef,
  LedgerTotals,
  LogStatus,
  RateSnapshot,
} from '@/types/models'
import { parseSheetDate } from '@/lib/dates'
import { SHEET, type ParsedWorkbook, type RawSheet } from './parse'
import { isErrorCell, sanitizeNumber, sanitizeText, sanitizeUrl } from './sanitize'

/** Workbook totals quoted by the spec for ACCOUNTS DASHBOARD (cutoff on). */
export const EXPECTED_TOTALS = {
  income: 165500,
  expenses: 137600,
  net: 27900,
  expenseCount: 6,
} as const

export interface ImportOptions {
  /** Rows before LEDGER_START_DATE stay vehicle history and are left out of money totals. */
  matchLedgerStart: boolean
}

export interface ExistingIndex {
  logIds: Set<string>
  transactionIds: Set<string>
  editedLogIds?: Set<string>
  editedTransactionIds?: Set<string>
  /**
   * Live vehicle logs already in the app, keyed `${vehicleId}|${businessDate}`
   * with the existing log id as the value. A planned log whose vehicle+date is
   * already held by a DIFFERENT id (e.g. a day typed into the app) is a
   * duplicate: it is reported as a conflict and skipped with its rent
   * transaction, so importing never doubles a day.
   */
  liveLogIdByVehicleDate?: Map<string, string>
}

export function liveLogKey(vehicleId: string, businessDate: string): string {
  return `${vehicleId}|${businessDate}`
}

export function emptyExistingIndex(): ExistingIndex {
  return {
    logIds: new Set(),
    transactionIds: new Set(),
    editedLogIds: new Set(),
    editedTransactionIds: new Set(),
    liveLogIdByVehicleDate: new Map(),
  }
}

export interface SanitizeWarning {
  sheetName: string
  /** 1-based sheet row (row 1 is the header row). */
  rowIndex: number
  column: string
  raw: string
  message: string
}

export interface PlannedLogFields {
  businessDate: string
  vehicleId: string
  accountId: string
  status: LogStatus
  vehicleRentLkr: number
  odometerReading: number | null
  previousOdometerReading: number | null
  dayKm: number | null
  dayKmSource: DayKmSource | null
  petrolSpendLiters: number | null
  driverGrossIncomeLkr: number | null
  fuelCostLkr: number | null
  driverNetRemainLkr: number | null
  rateSnapshot: RateSnapshot
  notes: string
  proofUrl: string | null
  proofStoragePath: null
  includeInAccountsLedger: boolean
  linkedTransactionId: string | null
  source: 'import'
  importRef: ImportRef
}

export interface PlannedLog {
  id: string
  action: 'create' | 'update'
  fields: PlannedLogFields
}

export interface PlannedTransactionFields {
  businessDate: string
  accountId: string
  type: 'income' | 'expense'
  category: string
  amountLkr: number
  netImpactLkr: number
  notes: string
  proofUrl: string | null
  proofStoragePath: null
  includeInAccountsLedger: boolean
  linkedVehicleLogId: string | null
  source: 'import'
  importRef: ImportRef
}

export interface PlannedTransaction {
  id: string
  action: 'create' | 'update'
  fields: PlannedTransactionFields
}

export type ConflictType =
  | 'unmatched_form'
  | 'ambiguous_form'
  | 'calc_mismatch'
  | 'invalid_row'
  | 'duplicate_log'

export interface ImportConflict {
  sheetName: string
  rowIndex: number
  type: ConflictType
  message: string
}

export interface DriverIncomeCheck {
  sheetRow: number
  sheetKm: number | null
  expectedKm: number | null
  sheetRemain: number | null
  expectedRemain: number | null
  match: boolean
}

export interface SheetStats {
  detected: number
  create: number
  update: number
  skip: number
  warnings: SanitizeWarning[]
}

export interface ImportPlan {
  batchId: string
  fileName: string
  sheetNames: string[]
  ignoredSheets: string[]
  options: ImportOptions
  perSheet: Record<string, SheetStats>
  logs: PlannedLog[]
  transactions: PlannedTransaction[]
  conflicts: ImportConflict[]
  totals: LedgerTotals & { expenseCount: number }
  expected: typeof EXPECTED_TOTALS
  totalsMatchExpected: boolean
  driverIncomeChecks: DriverIncomeCheck[]
  overwriteEditedCount: number
}

interface ColumnMap {
  date: number
  amount: number
  account: number
  notes: number
  proof: number
  category: number
  odometer: number
  dayKm: number
  remain: number
}

export const COLUMN_MAP: Record<string, ColumnMap> = {
  // A=day/index label, B=DATE (B1 is a timestamp in the real sheet), C=amount collected,
  // D=notes, E=proof link, F=ODOMETER (empty in real sheet), G=odometer in fixture or DAY  KM in real sheet.
  [SHEET.ke0595Income]: {
    date: 1,
    amount: 2,
    account: 2,
    notes: 3,
    proof: 4,
    category: 2,
    odometer: 6,
    dayKm: -1,
    remain: -1,
  },
  // Timestamp, මුදල (amount), proof URL, odometer.
  [SHEET.googleForm]: {
    date: 0,
    amount: 1,
    account: -1,
    notes: -1,
    proof: 2,
    category: -1,
    odometer: 3,
    dayKm: -1,
    remain: -1,
  },
  // DATE, AMOUNT, ACCOUNT, NOTES, PROOF, CATEGORY.
  [SHEET.expenses]: {
    date: 0,
    amount: 1,
    account: 2,
    notes: 3,
    proof: 4,
    category: 5,
    odometer: -1,
    dayKm: -1,
    remain: -1,
  },
  // DATE, VALUE, ACCOUNT, DESCRIPTION.
  [SHEET.otherIncome]: {
    date: 0,
    amount: 1,
    account: 2,
    notes: 3,
    proof: -1,
    category: -1,
    odometer: -1,
    dayKm: -1,
    remain: -1,
  },
  // Fixture: DATE, DAY KM, DRIVER INCOME, PETROL SPEND, FUEL COST, VEHICLE RENT, REMAIN.
  [SHEET.driverIncome]: {
    date: 0,
    amount: 5,
    account: -1,
    notes: -1,
    proof: -1,
    category: -1,
    odometer: -1,
    dayKm: 1,
    remain: 6,
  },
}

const HEADER_ALIASES: Record<keyof ColumnMap, string[]> = {
  date: ['date', 'දිනය', 'timestamp'],
  amount: ['amount', 'ammount', 'මුදල', 'value', 'rent', 'vehical rent', 'collected'],
  account: ['account', 'ගිණුම'],
  notes: ['notes', 'note', 'description', 'remarks'],
  proof: ['proof', 'සනාත', 'link', 'receipt'],
  category: ['category', 'catagory', 'වර්ගය'],
  odometer: ['odometer', 'odomeeter', 'මනු', 'odo'],
  dayKm: ['day km', 'daykm'],
  remain: ['total remain for driver', 'driver remain', 'remain'],
}

function normalizeHeaderText(cell: unknown): string {
  if (typeof cell !== 'string') return ''
  return cell.replace(/\s+/g, ' ').trim().toLowerCase()
}

function findColumn(header: unknown[], aliases: string[], fallback: number): number {
  for (let i = 0; i < header.length; i += 1) {
    const text = normalizeHeaderText(header[i])
    if (!text) continue
    if (aliases.some((alias) => text === alias)) return i
  }
  for (let i = 0; i < header.length; i += 1) {
    const text = normalizeHeaderText(header[i])
    if (!text) continue
    if (aliases.some((alias) => text.includes(alias))) return i
  }
  return fallback
}

function resolveColumns(sheet: RawSheet): ColumnMap {
  const fallback = COLUMN_MAP[sheet.name] ?? COLUMN_MAP[SHEET.expenses]
  const header = sheet.rows[0] ?? []
  const out = { ...fallback }
  for (const key of Object.keys(HEADER_ALIASES) as (keyof ColumnMap)[]) {
    out[key] = findColumn(header, HEADER_ALIASES[key], fallback[key])
  }
  return out
}

function cell(row: unknown[], col: number): unknown {
  return col >= 0 && col < row.length ? row[col] : undefined
}

function isBlankCell(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '')
}

function isBlankOrIndexOnlyRow(row: unknown[], mappedCols: number[]): boolean {
  for (const col of mappedCols) {
    if (col >= 0 && !isBlankCell(cell(row, col))) return false
  }
  return true
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return ''
  return String(value)
}

interface IncomeRow {
  rowIndex: number
  businessDate: string
  rent: number
  odometer: number | null
  dayKm: number | null
  notes: string
  proofUrl: string | null
}

interface FormRow {
  rowIndex: number
  businessDate: string
  amount: number | null
  odometer: number | null
  proofUrl: string | null
}

function classifyZeroRentStatus(row: IncomeRow): LogStatus {
  if (/\bleave\b/i.test(row.notes)) return 'leave'
  if (/(?:not\s+receiv|not\s+reciv|pending)/i.test(row.notes)) return 'pending'
  if (/\brepair\b/i.test(row.notes)) return 'repair_day'
  if (row.odometer === null && row.dayKm === null) return 'repair_day'
  return 'pending'
}

/**
 * Builds the whole plan. `existing` decides create vs update so re-running an
 * import over the same workbook updates in place and never duplicates.
 */
export function planImport(
  workbook: ParsedWorkbook,
  options: ImportOptions,
  existing: ExistingIndex,
  batchId: string,
): ImportPlan {
  const sheets = new Map(workbook.sheets.map((sheet) => [sheet.name, sheet]))
  const perSheet: Record<string, SheetStats> = {}
  const conflicts: ImportConflict[] = []
  const logs: PlannedLog[] = []
  const transactions: PlannedTransaction[] = []

  const stats = (name: string): SheetStats => {
    const current = perSheet[name]
    if (current) return current
    const fresh: SheetStats = { detected: 0, create: 0, update: 0, skip: 0, warnings: [] }
    perSheet[name] = fresh
    return fresh
  }

  const actionFor = (id: string, kind: 'log' | 'transaction'): 'create' | 'update' => {
    const known = kind === 'log' ? existing.logIds.has(id) : existing.transactionIds.has(id)
    return known ? 'update' : 'create'
  }

  // ---------------------------------------------------------------- KE0595 INCOME
  const incomeRows: IncomeRow[] = []
  const incomeSheet = sheets.get(SHEET.ke0595Income)
  if (incomeSheet) {
    const cols = resolveColumns(incomeSheet)
    const sheetStats = stats(SHEET.ke0595Income)
    for (let i = 1; i < incomeSheet.rows.length; i += 1) {
      const row = incomeSheet.rows[i]
      const rowIndex = i + 1
      if (
        isBlankOrIndexOnlyRow(row, [
          cols.date,
          cols.amount,
          cols.odometer,
          cols.dayKm,
          cols.notes,
          cols.proof,
        ])
      ) {
        sheetStats.skip += 1
        continue
      }

      const rawDate = cell(row, cols.date)
      const rawAmount = cell(row, cols.amount)
      const rawOdometer = cell(row, cols.odometer)
      const rawDayKm = cell(row, cols.dayKm)
      const rawNotes = cell(row, cols.notes)
      const rawProof = cell(row, cols.proof)

      const businessDate = parseSheetDate(rawDate)
      const amount = sanitizeNumber(rawAmount)
      const odometer = sanitizeNumber(rawOdometer)
      const dayKm = sanitizeNumber(rawDayKm)
      const warn = (column: string, raw: unknown, message: string) =>
        sheetStats.warnings.push({
          sheetName: SHEET.ke0595Income,
          rowIndex,
          column,
          raw: cellText(raw),
          message,
        })

      if (!amount.ok) warn('AMOUNT', rawAmount, 'Amount is not a number; treated as 0.')
      else if (isErrorCell(rawAmount)) warn('AMOUNT', rawAmount, 'Error cell read as empty.')

      if (!odometer.ok) warn('ODOMETER', rawOdometer, 'Odometer is not a number; left empty.')
      else if (isErrorCell(rawOdometer)) warn('ODOMETER', rawOdometer, 'Error cell read as empty.')

      if (!dayKm.ok) warn('DAY KM', rawDayKm, 'Day KM is not a number; left empty.')
      else if (isErrorCell(rawDayKm)) warn('DAY KM', rawDayKm, 'Error cell read as empty.')

      if (!businessDate) {
        if (
          amount.value !== null ||
          odometer.value !== null ||
          dayKm.value !== null ||
          !amount.ok ||
          !odometer.ok ||
          !dayKm.ok
        ) {
          conflicts.push({
            sheetName: SHEET.ke0595Income,
            rowIndex,
            type: 'invalid_row',
            message: 'Row has values but no readable date; skipped.',
          })
        }
        sheetStats.skip += 1
        continue
      }

      sheetStats.detected += 1
      const rent = amount.value !== null && amount.value > 0 ? amount.value : 0
      const rawOdoVal = odometer.value
      const safeOdometer =
        rawOdoVal !== null && Number.isFinite(rawOdoVal) && rawOdoVal >= 0 ? rawOdoVal : null
      if (rawOdoVal !== null && safeOdometer === null) {
        warn('ODOMETER', rawOdometer, 'Negative odometer ignored.')
      }

      const rawDayKmVal = dayKm.value
      const safeDayKm =
        rawDayKmVal !== null && Number.isFinite(rawDayKmVal) && rawDayKmVal >= 0 ? rawDayKmVal : null
      if (rawDayKmVal !== null && safeDayKm === null) {
        warn('DAY KM', rawDayKm, 'Negative day KM ignored.')
      }

      const proof = sanitizeUrl(rawProof)
      if (proof === null && sanitizeText(rawProof) !== null) {
        warn('PROOF', rawProof, 'Proof link is not an http(s) URL; left empty.')
      }

      incomeRows.push({
        rowIndex,
        businessDate,
        rent: round2(rent),
        odometer: safeOdometer,
        dayKm: safeDayKm,
        notes: sanitizeText(rawNotes) ?? '',
        proofUrl: proof,
      })
    }
  }

  // ------------------------------------------------------------------ GOOGLE FORM
  const formRows: FormRow[] = []
  const formSheet = sheets.get(SHEET.googleForm)
  if (formSheet) {
    const cols = resolveColumns(formSheet)
    const sheetStats = stats(SHEET.googleForm)
    for (let i = 1; i < formSheet.rows.length; i += 1) {
      const row = formSheet.rows[i]
      const rowIndex = i + 1
      if (isBlankOrIndexOnlyRow(row, [cols.date, cols.amount, cols.odometer, cols.proof])) {
        sheetStats.skip += 1
        continue
      }

      const rawDate = cell(row, cols.date)
      const rawAmount = cell(row, cols.amount)
      const rawOdometer = cell(row, cols.odometer)
      const rawProof = cell(row, cols.proof)

      const businessDate = parseSheetDate(rawDate)
      const amount = sanitizeNumber(rawAmount)
      const odometer = sanitizeNumber(rawOdometer)
      const proof = sanitizeUrl(rawProof)

      const warn = (column: string, raw: unknown, message: string) =>
        sheetStats.warnings.push({
          sheetName: SHEET.googleForm,
          rowIndex,
          column,
          raw: cellText(raw),
          message,
        })

      if (!amount.ok) warn('AMOUNT', rawAmount, 'Amount is not a number; ignored.')
      else if (isErrorCell(rawAmount)) warn('AMOUNT', rawAmount, 'Error cell read as empty.')

      if (!odometer.ok) warn('ODOMETER', rawOdometer, 'Odometer is not a number; left empty.')
      else if (isErrorCell(rawOdometer)) warn('ODOMETER', rawOdometer, 'Error cell read as empty.')
      else if (odometer.value !== null && odometer.value < 0) {
        warn('ODOMETER', rawOdometer, 'Negative odometer ignored.')
      }

      if (proof === null && sanitizeText(rawProof) !== null) {
        warn('PROOF', rawProof, 'Proof link is not an http(s) URL; left empty.')
      }

      if (!businessDate) {
        sheetStats.skip += 1
        continue
      }
      sheetStats.detected += 1
      formRows.push({
        rowIndex,
        businessDate,
        amount: amount.value,
        odometer: odometer.value !== null && odometer.value >= 0 ? odometer.value : null,
        proofUrl: proof,
      })
    }
  }

  // Merge form answers into the matching log (date, plus amount when ambiguous).
  for (const form of formRows) {
    let candidates = incomeRows.filter((row) => row.businessDate === form.businessDate)
    if (candidates.length > 1 && form.amount !== null) {
      const byAmount = candidates.filter((row) => row.rent === round2(form.amount ?? 0))
      if (byAmount.length > 0) candidates = byAmount
    }
    if (candidates.length === 0) {
      conflicts.push({
        sheetName: SHEET.googleForm,
        rowIndex: form.rowIndex,
        type: 'unmatched_form',
        message: `No ${SHEET.ke0595Income} row on ${form.businessDate}; form answer not applied.`,
      })
      stats(SHEET.googleForm).skip += 1
      continue
    }
    if (candidates.length > 1) {
      conflicts.push({
        sheetName: SHEET.googleForm,
        rowIndex: form.rowIndex,
        type: 'ambiguous_form',
        message: `Several logs on ${form.businessDate}; form answer not applied.`,
      })
      stats(SHEET.googleForm).skip += 1
      continue
    }
    const target = candidates[0]
    if (target.odometer === null && form.odometer !== null) target.odometer = form.odometer
    if (target.proofUrl === null && form.proofUrl !== null) target.proofUrl = form.proofUrl
    if (target.rent === 0 && form.amount !== null && form.amount > 0) {
      target.rent = round2(form.amount)
    }
    stats(SHEET.googleForm).update += 1
  }

  // -------------------------------------------------- logs: odometer chain + money
  const ordered = [...incomeRows].sort((a, b) =>
    a.businessDate === b.businessDate ? a.rowIndex - b.rowIndex : a.businessDate < b.businessDate ? -1 : 1,
  )
  // Every planned day's fields, including duplicates skipped below, so the
  // driver-income validation sheet can still be checked against the sheet row.
  const plannedFieldsByDate = new Map<string, PlannedLogFields>()
  let previousOdometer: number | null = null
  for (const row of ordered) {
    const logId = `imp_ke0595_income_r${row.rowIndex}`
    const manualDayKm = row.odometer === null && row.dayKm !== null ? row.dayKm : null
    const resolution = resolveDayKm({
      odometerReading: row.odometer,
      previousOdometerReading: previousOdometer,
      manualDayKm,
    })
    if (row.odometer !== null && resolution.error === 'odometer_missing_previous') {
      stats(SHEET.ke0595Income).warnings.push({
        sheetName: SHEET.ke0595Income,
        rowIndex: row.rowIndex,
        column: 'ODOMETER',
        raw: cellText(row.odometer),
        message: 'No earlier odometer reading; day KM left empty.',
      })
    }
    const economics = calculateDriverEconomics(resolution.dayKm, row.rent, DEFAULT_RATES)
    const includeInLedger = !(options.matchLedgerStart && row.businessDate < LEDGER_START_DATE)
    const linkedTransactionId =
      row.rent > 0 && includeInLedger ? `${logId}_tx` : null
    const status: LogStatus = row.rent > 0 ? 'received' : classifyZeroRentStatus(row)
    const importRef: ImportRef = {
      batchId,
      sheetName: SHEET.ke0595Income,
      rowIndex: row.rowIndex,
    }

    const fields: PlannedLogFields = {
      businessDate: row.businessDate,
      vehicleId: 'KE0595',
      accountId: 'KE0595',
      status,
      vehicleRentLkr: row.rent,
      odometerReading: row.odometer,
      previousOdometerReading: resolution.previousOdometerReading,
      dayKm: resolution.dayKm,
      dayKmSource: resolution.source,
      petrolSpendLiters: economics.petrolSpendLiters,
      driverGrossIncomeLkr: economics.driverGrossIncomeLkr,
      fuelCostLkr: economics.fuelCostLkr,
      driverNetRemainLkr: economics.driverNetRemainLkr,
      rateSnapshot: { ...DEFAULT_RATES },
      notes: row.notes,
      proofUrl: row.proofUrl,
      proofStoragePath: null,
      includeInAccountsLedger: includeInLedger,
      linkedTransactionId,
      source: 'import',
      importRef,
    }
    plannedFieldsByDate.set(row.businessDate, fields)

    // Duplicate guard: a live log for this vehicle+date under a different id
    // (typically a day already entered in the app) wins. Skip this sheet row
    // AND its rent transaction so the day is never counted twice. The sheet's
    // odometer still feeds the chain for the following days.
    const existingLiveId = existing.liveLogIdByVehicleDate?.get(
      liveLogKey(fields.vehicleId, row.businessDate),
    )
    if (existingLiveId && existingLiveId !== logId) {
      conflicts.push({
        sheetName: SHEET.ke0595Income,
        rowIndex: row.rowIndex,
        type: 'duplicate_log',
        message: `KE0595 on ${row.businessDate} is already in the app; this sheet row and its rent were skipped so the day is not counted twice.`,
      })
      stats(SHEET.ke0595Income).skip += 1
      if (row.odometer !== null) previousOdometer = row.odometer
      continue
    }

    const logAction = actionFor(logId, 'log')
    stats(SHEET.ke0595Income)[logAction] += 1
    logs.push({ id: logId, action: logAction, fields })

    if (linkedTransactionId) {
      const txAction = actionFor(linkedTransactionId, 'transaction')
      stats(SHEET.ke0595Income)[txAction] += 1
      transactions.push({
        id: linkedTransactionId,
        action: txAction,
        fields: {
          businessDate: row.businessDate,
          accountId: 'KE0595',
          type: 'income',
          category: normalizeCategory('KE0595 Income'),
          amountLkr: row.rent,
          netImpactLkr: row.rent,
          notes: `Vehicle rent KE0595 ${row.businessDate}`,
          proofUrl: row.proofUrl,
          proofStoragePath: null,
          includeInAccountsLedger: true,
          linkedVehicleLogId: logId,
          source: 'import',
          importRef,
        },
      })
    }

    if (row.odometer !== null) previousOdometer = row.odometer
  }

  // ---------------------------------------------------------------------- EXPENSES
  const expenseSheet = sheets.get(SHEET.expenses)
  if (expenseSheet) {
    const cols = resolveColumns(expenseSheet)
    const sheetStats = stats(SHEET.expenses)
    for (let i = 1; i < expenseSheet.rows.length; i += 1) {
      const row = expenseSheet.rows[i]
      const rowIndex = i + 1
      if (
        isBlankOrIndexOnlyRow(row, [
          cols.date,
          cols.amount,
          cols.account,
          cols.notes,
          cols.proof,
          cols.category,
        ])
      ) {
        sheetStats.skip += 1
        continue
      }

      const rawDate = cell(row, cols.date)
      const rawAmount = cell(row, cols.amount)
      const rawAccountCell = cell(row, cols.account)
      const rawNotes = cell(row, cols.notes)
      const rawProof = cell(row, cols.proof)
      const rawCategory = cell(row, cols.category)

      const businessDate = parseSheetDate(rawDate)
      const amount = sanitizeNumber(rawAmount)
      const proof = sanitizeUrl(rawProof)

      if (!amount.ok) {
        sheetStats.warnings.push({
          sheetName: SHEET.expenses,
          rowIndex,
          column: 'AMOUNT',
          raw: cellText(rawAmount),
          message: 'Amount is not a number; row skipped.',
        })
      } else if (isErrorCell(rawAmount)) {
        sheetStats.warnings.push({
          sheetName: SHEET.expenses,
          rowIndex,
          column: 'AMOUNT',
          raw: cellText(rawAmount),
          message: 'Error cell read as empty.',
        })
      }
      if (proof === null && sanitizeText(rawProof) !== null) {
        sheetStats.warnings.push({
          sheetName: SHEET.expenses,
          rowIndex,
          column: 'PROOF',
          raw: cellText(rawProof),
          message: 'Proof link is not an http(s) URL; left empty.',
        })
      }

      if (!businessDate || amount.value === null || amount.value <= 0) {
        if (businessDate || amount.value !== null || !amount.ok) {
          conflicts.push({
            sheetName: SHEET.expenses,
            rowIndex,
            type: 'invalid_row',
            message: !businessDate
              ? 'Expense row has no readable date; skipped.'
              : 'Expense amount is empty or not positive; skipped.',
          })
        }
        sheetStats.skip += 1
        continue
      }
      sheetStats.detected += 1
      const rawAccount = sanitizeText(rawAccountCell)
      const accountId = normalizeAccountId(rawAccount) || 'KE0595'
      if (!rawAccount) {
        sheetStats.warnings.push({
          sheetName: SHEET.expenses,
          rowIndex,
          column: 'ACCOUNT',
          raw: '',
          message: 'No account in the sheet; defaulted to KE0595.',
        })
      }
      const category = normalizeCategory(rawCategory) || 'Other Expense'
      const id = `imp_expenses_r${rowIndex}`
      const action = actionFor(id, 'transaction')
      sheetStats[action] += 1
      const value = round2(amount.value)
      transactions.push({
        id,
        action,
        fields: {
          businessDate,
          accountId,
          type: 'expense',
          category,
          amountLkr: value,
          netImpactLkr: -value,
          notes: sanitizeText(rawNotes) ?? '',
          proofUrl: proof,
          proofStoragePath: null,
          includeInAccountsLedger: true,
          linkedVehicleLogId: null,
          source: 'import',
          importRef: { batchId, sheetName: SHEET.expenses, rowIndex },
        },
      })
    }
  }

  // ------------------------------------------------------------------ OTHER INCOME
  const otherSheet = sheets.get(SHEET.otherIncome)
  if (otherSheet) {
    const cols = resolveColumns(otherSheet)
    const sheetStats = stats(SHEET.otherIncome)
    for (let i = 1; i < otherSheet.rows.length; i += 1) {
      const row = otherSheet.rows[i]
      const rowIndex = i + 1
      if (
        isBlankOrIndexOnlyRow(row, [
          cols.date,
          cols.amount,
          cols.account,
          cols.notes,
          cols.proof,
        ])
      ) {
        sheetStats.skip += 1
        continue
      }

      const rawDate = cell(row, cols.date)
      const rawAmount = cell(row, cols.amount)
      const rawAccountCell = cell(row, cols.account)
      const rawNotes = cell(row, cols.notes)
      const rawProof = cell(row, cols.proof)

      const businessDate = parseSheetDate(rawDate)
      const amount = sanitizeNumber(rawAmount)
      const proof = sanitizeUrl(rawProof)

      if (!amount.ok) {
        sheetStats.warnings.push({
          sheetName: SHEET.otherIncome,
          rowIndex,
          column: 'AMOUNT',
          raw: cellText(rawAmount),
          message: 'Amount is not a number; row skipped.',
        })
      } else if (isErrorCell(rawAmount)) {
        sheetStats.warnings.push({
          sheetName: SHEET.otherIncome,
          rowIndex,
          column: 'AMOUNT',
          raw: cellText(rawAmount),
          message: 'Error cell read as empty.',
        })
      }
      if (proof === null && sanitizeText(rawProof) !== null) {
        sheetStats.warnings.push({
          sheetName: SHEET.otherIncome,
          rowIndex,
          column: 'PROOF',
          raw: cellText(rawProof),
          message: 'Proof link is not an http(s) URL; left empty.',
        })
      }

      if (!businessDate || amount.value === null || amount.value <= 0) {
        if (businessDate || amount.value !== null || !amount.ok) {
          conflicts.push({
            sheetName: SHEET.otherIncome,
            rowIndex,
            type: 'invalid_row',
            message: !businessDate
              ? 'Other income row has no readable date; skipped.'
              : 'Other income amount is empty or not positive; skipped.',
          })
        }
        sheetStats.skip += 1
        continue
      }
      sheetStats.detected += 1
      const rawAccount = sanitizeText(rawAccountCell)
      const accountId = normalizeAccountId(rawAccount) || 'KE0595'
      if (!rawAccount) {
        sheetStats.warnings.push({
          sheetName: SHEET.otherIncome,
          rowIndex,
          column: 'ACCOUNT',
          raw: '',
          message: 'No account in the sheet; defaulted to KE0595.',
        })
      }
      const id = `imp_other_income_r${rowIndex}`
      const action = actionFor(id, 'transaction')
      sheetStats[action] += 1
      const value = round2(amount.value)
      transactions.push({
        id,
        action,
        fields: {
          businessDate,
          accountId,
          type: 'income',
          category: 'Other Income',
          amountLkr: value,
          netImpactLkr: value,
          notes: sanitizeText(rawNotes) ?? '',
          proofUrl: proof,
          proofStoragePath: null,
          includeInAccountsLedger: true,
          linkedVehicleLogId: null,
          source: 'import',
          importRef: { batchId, sheetName: SHEET.otherIncome, rowIndex },
        },
      })
    }
  }

  // ---------------------------------------------------------------- driver income
  const driverChecks: DriverIncomeCheck[] = []
  const driverSheet = sheets.get(SHEET.driverIncome)
  if (driverSheet) {
    const cols = resolveColumns(driverSheet)
    const sheetStats = stats(SHEET.driverIncome)
    const logByDate = plannedFieldsByDate
    for (let i = 1; i < driverSheet.rows.length; i += 1) {
      const row = driverSheet.rows[i]
      const rowIndex = i + 1
      if (isBlankOrIndexOnlyRow(row, [cols.date, cols.amount, cols.dayKm, cols.remain])) {
        sheetStats.skip += 1
        continue
      }
      const businessDate = parseSheetDate(cell(row, cols.date))
      if (!businessDate) {
        sheetStats.skip += 1
        continue
      }
      sheetStats.detected += 1
      const sheetKm = sanitizeNumber(cell(row, cols.dayKm)).value
      const sheetRemain = sanitizeNumber(cell(row, cols.remain)).value
      const expected = logByDate.get(businessDate)
      const expectedKm = expected?.dayKm ?? null
      const expectedRemain = expected?.driverNetRemainLkr ?? null
      const kmMatch =
        sheetKm === null && expectedKm === null
          ? true
          : sheetKm !== null && expectedKm !== null && Math.abs(sheetKm - expectedKm) <= 0.01
      const unroundedRemain =
        sheetKm !== null && expected
          ? calculateDriverEconomics(sheetKm, expected.vehicleRentLkr, expected.rateSnapshot)
              .driverNetRemainLkr
          : null
      const remainMatch =
        sheetRemain === null && expectedRemain === null
          ? true
          : sheetRemain !== null &&
            expectedRemain !== null &&
            (Math.abs(sheetRemain - expectedRemain) < 0.02 ||
              (kmMatch &&
                unroundedRemain !== null &&
                Math.abs(sheetRemain - unroundedRemain) < 0.02))
      const match = kmMatch && remainMatch
      driverChecks.push({
        sheetRow: rowIndex,
        sheetKm,
        expectedKm,
        sheetRemain,
        expectedRemain,
        match,
      })
      if (!match) {
        conflicts.push({
          sheetName: SHEET.driverIncome,
          rowIndex,
          type: 'calc_mismatch',
          message: `Sheet says ${sheetKm ?? '—'} km / ${sheetRemain ?? '—'} remain; the app calculates ${expectedKm ?? '—'} km / ${expectedRemain ?? '—'}.`,
        })
      }
      sheetStats.skip += 1
    }
  }

  // ------------------------------------------------------------------- summaries
  const ledgerTxns = transactions.map((txn) => txn.fields)
  const summary = summarizeLedger(ledgerTxns)
  const expenseCount = ledgerTxns.filter(
    (txn) => txn.includeInAccountsLedger && txn.amountLkr > 0 && txn.type === 'expense',
  ).length
  const totals = {
    ...summary,
    expenseCount,
  }

  const processed = new Set(Object.keys(perSheet))
  const sheetNames = workbook.sheets.map((sheet) => sheet.name)
  const ignoredSheets = sheetNames.filter((name) => !processed.has(name))

  const totalsMatchExpected =
    Math.abs(totals.income - EXPECTED_TOTALS.income) < 0.005 &&
    Math.abs(totals.expenses - EXPECTED_TOTALS.expenses) < 0.005 &&
    Math.abs(totals.net - EXPECTED_TOTALS.net) < 0.005 &&
    totals.expenseCount === EXPECTED_TOTALS.expenseCount

  const overwriteEditedCount =
    logs.filter((log) => log.action === 'update' && existing.editedLogIds?.has(log.id)).length +
    transactions.filter(
      (txn) => txn.action === 'update' && existing.editedTransactionIds?.has(txn.id),
    ).length

  return {
    batchId,
    fileName: workbook.fileName,
    sheetNames,
    ignoredSheets,
    options,
    perSheet,
    logs,
    transactions,
    conflicts,
    totals,
    expected: EXPECTED_TOTALS,
    totalsMatchExpected,
    driverIncomeChecks: driverChecks,
    overwriteEditedCount,
  }
}
