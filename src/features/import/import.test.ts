/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as XLSX from 'xlsx'
import { describe, expect, it } from 'vitest'
import { LEDGER_START_DATE } from '@/types/models'
import {
  isErrorCell,
  sanitizeNumber,
  sanitizeText,
  sanitizeUrl,
} from './engine/sanitize'
import {
  canonicalSheetName,
  parseWorkbookBuffer,
  parseWorkbookFile,
  SHEET,
  type ParsedWorkbook,
} from './engine/parse'
import {
  COLUMN_MAP,
  EXPECTED_TOTALS,
  emptyExistingIndex,
  liveLogKey,
  planImport,
  type ExistingIndex,
  type ImportOptions,
} from './engine/plan'
import { summarizeLedger } from '@/domain/ledger'

const FIXTURE = fileURLToPath(new URL('../../../fixtures/LK-fleet-sample.xlsx', import.meta.url))
const CUTOFF_ON: ImportOptions = { matchLedgerStart: true }
const CUTOFF_OFF: ImportOptions = { matchLedgerStart: false }

function loadWorkbook(): ParsedWorkbook {
  return parseWorkbookBuffer(readFileSync(FIXTURE), 'LK-fleet-sample.xlsx')
}

function populatedIndex(workbook: ParsedWorkbook): ExistingIndex {
  const draft = planImport(workbook, CUTOFF_ON, emptyExistingIndex(), 'imp_seed')
  return {
    logIds: new Set(draft.logs.map((log) => log.id)),
    transactionIds: new Set(draft.transactions.map((txn) => txn.id)),
  }
}

describe('fixture workbook read directly with XLSX.readFile', () => {
  const workbook = XLSX.readFile(FIXTURE)
  const income = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets['KE0595 INCOME'], {
    header: 1,
    raw: true,
    defval: null,
    blankrows: true,
  })

  it('is the fabricated 9-sheet sample', () => {
    expect(workbook.SheetNames).toEqual([
      'KE0595 INCOME',
      'GOOGLE FORM',
      'EXPENSES',
      'OTHER INCOME',
      'driver income',
      'ACCOUNTS',
      'ACCOUNTS DASHBOARD',
      'DASHBOARD',
      'Driver Income & Fuel Dashboard',
    ])
    expect(income).toHaveLength(35) // header + sheet rows 2–35
  })

  it('carries the quirks raw: B1 timestamp, serial dates, #REF! odometers', () => {
    expect(typeof income[0][1]).toBe('number') // B1 is a timestamp, not "DATE"
    expect(typeof income[1][1]).toBe('number') // row 2 date is an Excel serial
    expect(income[1][1]).toBeGreaterThan(40000)
    expect(income[22][6]).toBe('#REF!') // G23 is the first broken odometer
    expect(income[34][6]).toBe('#REF!') // G35 is the last one
    expect(typeof income[21][6]).toBe('number') // G22 is the last good odometer
    expect(String(income[1][2])).toBe('7500') // pre-ledger rent
    expect(String(income[13][2])).toBe('9500') // first ledger rent, row 14
  })
})

describe('sanitizeNumber', () => {
  it('reads plain numbers and numeric strings', () => {
    expect(sanitizeNumber(9500)).toEqual({ value: 9500, ok: true })
    expect(sanitizeNumber('9500')).toEqual({ value: 9500, ok: true })
    expect(sanitizeNumber('12,500.00')).toEqual({ value: 12500, ok: true })
    expect(sanitizeNumber('LKR 3,000')).toEqual({ value: 3000, ok: true })
    expect(sanitizeNumber('LKR 1,234.50')).toEqual({ value: 1234.5, ok: true })
    expect(sanitizeNumber(' 414 ')).toEqual({ value: 414, ok: true })
  })

  it('reads accounting negatives in parentheses or with a minus', () => {
    expect(sanitizeNumber('(1,234.50)')).toEqual({ value: -1234.5, ok: true })
    expect(sanitizeNumber('(80)')).toEqual({ value: -80, ok: true })
    expect(sanitizeNumber('-250')).toEqual({ value: -250, ok: true })
    expect(sanitizeNumber('LKR (3,000)')).toEqual({ value: -3000, ok: true })
  })

  it('treats errors, placeholders and blanks as null without failing', () => {
    for (const raw of ['#REF!', '#DIV/0!', '#DIV/0', '#N/A', '#VALUE!', 'N/A', ' n', '  ', '', null, undefined]) {
      expect(sanitizeNumber(raw), String(raw)).toEqual({ value: null, ok: true })
    }
  })

  it('flags genuinely unreadable text', () => {
    expect(sanitizeNumber('abc')).toEqual({ value: null, ok: false })
    expect(sanitizeNumber('12abc')).toEqual({ value: null, ok: false })
  })
})

describe('sanitizeText / sanitizeUrl / isErrorCell', () => {
  it('detects spreadsheet error cells', () => {
    expect(isErrorCell('#REF!')).toBe(true)
    expect(isErrorCell(' #DIV/0! ')).toBe(true)
    expect(isErrorCell('Maintenance')).toBe(false)
    expect(isErrorCell(null)).toBe(false)
  })

  it('nulls blank, placeholder and error text', () => {
    expect(sanitizeText(' n')).toBeNull()
    expect(sanitizeText('#REF!')).toBeNull()
    expect(sanitizeText('   ')).toBeNull()
    expect(sanitizeText(' Repair ')).toBe('Repair')
  })

  it('keeps only http(s) proof links', () => {
    expect(sanitizeUrl(' https://vas.combank.net/rec/1 ')).toBe('https://vas.combank.net/rec/1')
    expect(sanitizeUrl('ftp://x')).toBeNull()
    expect(sanitizeUrl('#REF!')).toBeNull()
  })
})

describe('parseWorkbookFile', () => {
  it('parses the xlsx fixture from a File with raw cell values', async () => {
    const bytes = readFileSync(FIXTURE)
    const file = new File([bytes], 'LK-fleet-sample.xlsx')
    const workbook = await parseWorkbookFile(file)
    expect(workbook.sheets.map((s) => s.name)).toEqual([
      'KE0595 INCOME',
      'GOOGLE FORM',
      'EXPENSES',
      'OTHER INCOME',
      'driver income',
      'ACCOUNTS',
      'ACCOUNTS DASHBOARD',
      'DASHBOARD',
      'Driver Income & Fuel Dashboard',
    ])
    const income = workbook.sheets[0]
    // B1 is a timestamp serial, not the word DATE.
    expect(typeof income.rows[0][1]).toBe('number')
    // Dates stay raw serials; error cells stay strings.
    expect(typeof income.rows[1][1]).toBe('number')
    expect(income.rows[34][6]).toBe('#REF!')
  })

  it('parses a CSV and names the sheet after the file', async () => {
    const csv = [
      'DATE,AMOUNT,ACCOUNT,NOTES,PROOF,CATEGORY',
      '25/11/2026,45000,LOAN,Finance instalment,,Finance Lolc',
      '28/11/2026,"12,500.00",KE0595,Service,,Maintance',
    ].join('\n')
    const workbook = await parseWorkbookFile(new File([csv], 'EXPENSES.csv'))
    expect(workbook.sheets).toHaveLength(1)
    expect(workbook.sheets[0].name).toBe('EXPENSES')
    const plan = planImport(workbook, CUTOFF_ON, emptyExistingIndex(), 'imp_csv')
    expect(plan.transactions).toHaveLength(2)
    expect(plan.transactions[1].fields.category).toBe('Maintenance')
    expect(plan.transactions[1].fields.amountLkr).toBe(12500)
  })

  it('canonicalises sheet name casing', () => {
    expect(canonicalSheetName(' ke0595 income ')).toBe('KE0595 INCOME')
    expect(canonicalSheetName('Unknown Tab')).toBe('Unknown Tab')
  })
})

describe('planImport — fixture with ledger cutoff ON', () => {
  const workbook = loadWorkbook()
  const plan = planImport(workbook, CUTOFF_ON, emptyExistingIndex(), 'imp_test')

  it('matches the ACCOUNTS DASHBOARD totals quoted in the spec', () => {
    expect(plan.totals).toEqual({
      income: 165500,
      expenses: 137600,
      net: 27900,
      count: 16,
      expenseCount: 6,
    })
    expect(plan.expected).toEqual(EXPECTED_TOTALS)
    expect(plan.totalsMatchExpected).toBe(true)
    expect(plan.batchId).toBe('imp_test')
    expect(plan.fileName).toBe('LK-fleet-sample.xlsx')
  })

  it('agrees with summarizeLedger over the planned ledger transactions', () => {
    const summary = summarizeLedger(plan.transactions.map((txn) => txn.fields))
    expect(summary).toEqual({ income: 165500, expenses: 137600, net: 27900, count: 16 })
  })

  it('plans one log per KE0595 INCOME data row and one txn per rent row', () => {
    expect(plan.logs).toHaveLength(34)
    expect(plan.transactions).toHaveLength(16)
    expect(plan.totals).toMatchObject({ income: 165500 })
    const rentTxns = plan.transactions.filter((txn) => txn.id.endsWith('_tx'))
    expect(rentTxns).toHaveLength(9)
    expect(rentTxns.every((txn) => txn.fields.linkedVehicleLogId !== null)).toBe(true)
    expect(rentTxns.every((txn) => txn.fields.category === 'KE0595 Income')).toBe(true)
  })

  it('marks pre-ledger KE0595 rows as history excluded from the ledger', () => {
    const pre = plan.logs.filter((log) => log.fields.businessDate < LEDGER_START_DATE)
    const post = plan.logs.filter((log) => log.fields.businessDate >= LEDGER_START_DATE)
    expect(pre).toHaveLength(12)
    expect(post).toHaveLength(22)
    for (const log of pre) {
      expect(log.fields.includeInAccountsLedger).toBe(false)
      expect(log.fields.linkedTransactionId).toBeNull()
      expect(log.fields.vehicleRentLkr).toBe(7500)
    }
    expect(post.every((log) => log.fields.includeInAccountsLedger)).toBe(true)
    // No pre-ledger transaction was planned, so it cannot count in totals.
    expect(
      plan.transactions.some((txn) => txn.fields.businessDate < LEDGER_START_DATE),
    ).toBe(false)
  })

  it('keeps deterministic ids and provenance', () => {
    expect(plan.logs[0].id).toBe('imp_ke0595_income_r2')
    const firstTxn = plan.transactions.find((t) => t.id === 'imp_ke0595_income_r14_tx')
    expect(firstTxn?.fields.businessDate).toBe('2026-11-24')
    expect(firstTxn?.fields.importRef).toEqual({
      batchId: 'imp_test',
      sheetName: 'KE0595 INCOME',
      rowIndex: 14,
    })
    expect(plan.transactions.some((t) => t.id === 'imp_expenses_r3')).toBe(true)
    expect(plan.transactions.some((t) => t.id === 'imp_other_income_r2')).toBe(true)
    expect(plan.logs.find((l) => l.id === 'imp_ke0595_income_r23')?.fields).toMatchObject({
      source: 'import',
      importRef: { batchId: 'imp_test', sheetName: 'KE0595 INCOME', rowIndex: 23 },
    })
  })

  it('handles the B1 timestamp and serial dates by column position', () => {
    const row2 = plan.logs.find((l) => l.id === 'imp_ke0595_income_r2')
    const row14 = plan.logs.find((l) => l.id === 'imp_ke0595_income_r14')
    const row15 = plan.logs.find((l) => l.id === 'imp_ke0595_income_r15')
    expect(row2?.fields.businessDate).toBe('2026-11-12') // serial date
    expect(row14?.fields.businessDate).toBe('2026-11-24') // DD/MM/YYYY
    expect(row15?.fields.businessDate).toBe('2026-11-25')
    expect(plan.logs.find((l) => l.id === 'imp_ke0595_income_r35')?.fields.businessDate).toBe(
      '2026-12-15',
    )
  })

  it('sanitizes #REF! and N/A odometers to null with warnings', () => {
    const repairLogs = plan.logs.filter((l) => l.fields.businessDate >= '2026-12-03')
    expect(repairLogs).toHaveLength(13)
    for (const log of repairLogs) {
      expect(log.fields.odometerReading).toBeNull()
      expect(log.fields.dayKm).toBeNull()
      expect(log.fields.vehicleRentLkr).toBe(0)
      expect(log.fields.status).toBe('repair_day')
      expect(log.fields.linkedTransactionId).toBeNull()
    }
    const refWarnings = plan.perSheet[SHEET.ke0595Income].warnings.filter(
      (w) => w.raw === '#REF!',
    )
    expect(refWarnings).toHaveLength(13)
    expect(refWarnings[0]).toMatchObject({ sheetName: 'KE0595 INCOME', rowIndex: 23, column: 'ODOMETER' })

    const naLog = plan.logs.find((l) => l.fields.businessDate === '2026-12-01')
    expect(naLog?.fields.odometerReading).toBeNull()
    expect(naLog?.fields.dayKm).toBeNull()
    expect(naLog?.fields.status).toBe('received')
    expect(naLog?.fields.vehicleRentLkr).toBe(9500)
  })

  it('computes day KM from the odometer chain and snapshots the rates', () => {
    const nov24 = plan.logs.find((l) => l.fields.businessDate === '2026-11-24')!
    expect(nov24.fields.odometerReading).toBe(145130)
    expect(nov24.fields.previousOdometerReading).toBe(144950)
    expect(nov24.fields.dayKm).toBe(180)
    expect(nov24.fields.dayKmSource).toBe('odometer')
    expect(nov24.fields.petrolSpendLiters).toBe(12)
    expect(nov24.fields.driverGrossIncomeLkr).toBe(10800)
    expect(nov24.fields.fuelCostLkr).toBe(4968)
    expect(nov24.fields.driverNetRemainLkr).toBe(-3668)
    expect(nov24.fields.rateSnapshot).toEqual({
      fuelEfficiencyKmPerLiter: 15,
      driverRatePerKmLkr: 60,
      fuelPricePerLiterLkr: 414,
    })
    // The very first row has no earlier reading → day KM stays null.
    expect(plan.logs.find((l) => l.id === 'imp_ke0595_income_r2')?.fields.dayKm).toBeNull()
  })

  it('normalizes legacy category typos', () => {
    const byRow = new Map(plan.transactions.map((t) => [t.id, t.fields]))
    expect(byRow.get('imp_expenses_r4')?.category).toBe('Maintenance') // Maintance
    expect(byRow.get('imp_expenses_r5')?.category).toBe('Fuel') // Fual
    expect(byRow.get('imp_expenses_r7')?.category).toBe('Other Expense') // Other Expence
    expect(byRow.get('imp_expenses_r7')?.amountLkr).toBe(3000) // "LKR 3,000"
    expect(byRow.get('imp_expenses_r4')?.amountLkr).toBe(12500) // "12,500.00"
    expect(byRow.get('imp_expenses_r7')?.netImpactLkr).toBe(-3000)
  })

  it('books OTHER INCOME to LOAN as income', () => {
    const other = plan.transactions.find((t) => t.id === 'imp_other_income_r2')!
    expect(other.fields).toMatchObject({
      businessDate: '2026-11-26',
      accountId: 'LOAN',
      type: 'income',
      category: 'Other Income',
      amountLkr: 80000,
      netImpactLkr: 80000,
      includeInAccountsLedger: true,
      linkedVehicleLogId: null,
      source: 'import',
    })
  })

  it('merges GOOGLE FORM answers onto the matching log and reports the unmatched row', () => {
    const nov24 = plan.logs.find((l) => l.fields.businessDate === '2026-11-24')!
    const nov25 = plan.logs.find((l) => l.fields.businessDate === '2026-11-25')!
    expect(nov24.fields.proofUrl).toBe('https://drive.google.com/file/d/form1124/view')
    expect(nov25.fields.proofUrl).toBe('https://drive.google.com/file/d/form1125/view')
    // 2026-11-28 had no odometer in KE0595 INCOME; the form supplied 145,840.
    const nov28 = plan.logs.find((l) => l.fields.businessDate === '2026-11-28')!
    expect(nov28.fields.odometerReading).toBe(145840)
    expect(nov28.fields.dayKm).toBe(180)
    // The sheet already carried a proof link for 11-28, so the form does not overwrite it.
    expect(nov28.fields.proofUrl).toBe('https://vas.combank.net/rec/KE0595-20261128')

    const formConflicts = plan.conflicts.filter((c) => c.sheetName === 'GOOGLE FORM')
    expect(formConflicts).toEqual([
      expect.objectContaining({ type: 'unmatched_form', rowIndex: 5 }),
    ])
    expect(plan.perSheet[SHEET.googleForm]).toMatchObject({
      detected: 4,
      create: 0,
      update: 3,
      skip: 1,
    })
  })

  it('validates the driver income sheet with zero mismatches', () => {
    expect(plan.driverIncomeChecks).toHaveLength(8)
    expect(plan.driverIncomeChecks.every((check) => check.match)).toBe(true)
    expect(plan.driverIncomeChecks[0]).toMatchObject({
      sheetRow: 2,
      sheetKm: 180,
      expectedKm: 180,
      sheetRemain: -3668,
      expectedRemain: -3668,
      match: true,
    })
    expect(plan.conflicts.filter((c) => c.type === 'calc_mismatch')).toHaveLength(0)
  })

  it('lists ignored sheets and never double-counts them', () => {
    expect(plan.ignoredSheets).toEqual([
      'ACCOUNTS',
      'ACCOUNTS DASHBOARD',
      'DASHBOARD',
      'Driver Income & Fuel Dashboard',
    ])
    expect(Object.keys(plan.perSheet).sort()).toEqual(
      ['EXPENSES', 'GOOGLE FORM', 'KE0595 INCOME', 'OTHER INCOME', 'driver income'].sort(),
    )
    expect(plan.perSheet[SHEET.expenses]).toMatchObject({ detected: 6, create: 6, update: 0, skip: 0 })
    expect(plan.perSheet[SHEET.otherIncome]).toMatchObject({ detected: 1, create: 1, update: 0, skip: 0 })
    expect(plan.perSheet[SHEET.driverIncome]).toMatchObject({ detected: 8, create: 0, update: 0 })
    expect(plan.perSheet[SHEET.ke0595Income]).toMatchObject({
      detected: 34,
      create: 43, // 34 logs + 9 linked rent transactions
      update: 0,
      skip: 0,
    })
  })

  it('is idempotent: with a populated ExistingIndex nothing is created', () => {
    const existing = populatedIndex(workbook)
    const replay = planImport(workbook, CUTOFF_ON, existing, 'imp_second')
    expect(replay.logs.every((log) => log.action === 'update')).toBe(true)
    expect(replay.transactions.every((txn) => txn.action === 'update')).toBe(true)
    expect(replay.perSheet[SHEET.ke0595Income].create).toBe(0)
    expect(replay.perSheet[SHEET.ke0595Income].update).toBe(43) // 34 logs + 9 linked txns
    expect(replay.perSheet[SHEET.expenses].create).toBe(0)
    expect(replay.perSheet[SHEET.expenses].update).toBe(6)
    expect(replay.perSheet[SHEET.otherIncome].update).toBe(1)
    expect(replay.totals).toEqual(plan.totals)
  })

  it('excludes n/a notes from text fields', () => {
    const nov23 = plan.logs.find((l) => l.fields.businessDate === '2026-11-23')!
    expect(nov23.fields.notes).toBe('')
    const nov30 = plan.logs.find((l) => l.fields.businessDate === '2026-11-30')!
    expect(nov30.fields.notes).toBe('')
  })
})

describe('planImport — cutoff OFF includes pre-ledger rows', () => {
  const workbook = loadWorkbook()
  const plan = planImport(workbook, CUTOFF_OFF, emptyExistingIndex(), 'imp_all')

  it('includes the 12 pre-ledger income rows in totals', () => {
    expect(plan.logs.every((log) => log.fields.includeInAccountsLedger)).toBe(true)
    expect(plan.transactions).toHaveLength(28) // 16 + 12 pre-ledger rent txns
    expect(plan.totals).toMatchObject({
      income: 255500,
      expenses: 137600,
      net: 117900,
      expenseCount: 6,
    })
    expect(plan.totalsMatchExpected).toBe(false)
    expect(plan.options).toEqual(CUTOFF_OFF)
    const pre = plan.logs.filter((log) => log.fields.businessDate < LEDGER_START_DATE)
    expect(pre.every((log) => log.fields.linkedTransactionId === `${log.id}_tx`)).toBe(true)
  })
})

describe('planImport — defensive cases', () => {
  it('skips rows with no date and no amount and counts them', () => {
    const workbook: ParsedWorkbook = {
      fileName: 'blank.xlsx',
      sheets: [
        {
          name: SHEET.ke0595Income,
          rows: [
            ['DAY', 46000, 'AMOUNT', 'NOTES', 'PROOF', '', 'ODOMETER'],
            [null, null, null, null, null, null, null],
            ['', '', '', '', '', '', ''],
            ['x', 'not a date', 500, 'notes', null, null, null],
          ],
        },
      ],
    }
    const plan = planImport(workbook, CUTOFF_ON, emptyExistingIndex(), 'imp_blank')
    expect(plan.logs).toHaveLength(0)
    expect(plan.perSheet[SHEET.ke0595Income].detected).toBe(0)
    expect(plan.perSheet[SHEET.ke0595Income].skip).toBe(3)
    expect(plan.totals).toMatchObject({ income: 0, expenses: 0, net: 0, expenseCount: 0 })
    expect(plan.conflicts.some((c) => c.type === 'invalid_row')).toBe(true)
  })

  it('reports a deliberate driver-income calculation mismatch', () => {
    const base = loadWorkbook()
    const workbook: ParsedWorkbook = {
      ...base,
      sheets: base.sheets.map((sheet) =>
        sheet.name === SHEET.driverIncome
          ? {
              ...sheet,
              rows: sheet.rows.map((row, index) =>
                index === 1 ? [...row.slice(0, 6), 12345] : row,
              ),
            }
          : sheet,
      ),
    }
    const plan = planImport(workbook, CUTOFF_ON, emptyExistingIndex(), 'imp_mismatch')
    const check = plan.driverIncomeChecks[0]
    expect(check.match).toBe(false)
    expect(check.sheetRemain).toBe(12345)
    expect(check.expectedRemain).toBe(-3668)
    expect(plan.conflicts).toContainEqual(
      expect.objectContaining({ sheetName: 'driver income', type: 'calc_mismatch', rowIndex: 2 }),
    )
    expect(plan.totals).toEqual(expect.objectContaining({ income: 165500 }))
  })

  it('routes an ambiguous GOOGLE FORM row to conflicts instead of guessing', () => {
    const workbook: ParsedWorkbook = {
      fileName: 'dup.xlsx',
      sheets: [
        {
          name: SHEET.ke0595Income,
          rows: [
            ['DAY', 46000, 'AMOUNT', 'NOTES', 'PROOF', '', 'ODOMETER'],
            [1, '2026-11-24', 9000, '', null, null, 1000],
            [2, '2026-11-24', 9000, '', null, null, 1180],
          ],
        },
        {
          name: SHEET.googleForm,
          rows: [
            ['Timestamp', 'Amount', 'Proof', 'Odometer'],
            ['2026-11-24 19:00:00', 9500, 'https://x.test/p', 1200],
          ],
        },
      ],
    }
    const plan = planImport(workbook, CUTOFF_ON, emptyExistingIndex(), 'imp_dup')
    expect(plan.conflicts).toContainEqual(
      expect.objectContaining({ sheetName: 'GOOGLE FORM', type: 'ambiguous_form', rowIndex: 2 }),
    )
    expect(plan.perSheet[SHEET.googleForm]).toMatchObject({ detected: 1, update: 0, skip: 1 })
    expect(plan.logs.every((log) => log.fields.proofUrl === null)).toBe(true)
  })

  it('skips a sheet day that already exists in the app under a different id', () => {
    const workbook: ParsedWorkbook = {
      fileName: 'dup-day.xlsx',
      sheets: [
        {
          name: SHEET.ke0595Income,
          rows: [
            ['DAY', 46000, 'AMOUNT', 'NOTES', 'PROOF', '', 'ODOMETER'],
            [1, '2026-11-24', 9000, '', null, null, 1000],
            [2, '2026-11-25', 9500, '', null, null, 1180],
          ],
        },
      ],
    }
    const existing: ExistingIndex = {
      ...emptyExistingIndex(),
      // 2026-11-24 was typed into the app by hand before this import.
      liveLogIdByVehicleDate: new Map([[liveLogKey('KE0595', '2026-11-24'), 'app-entered-log']]),
    }
    const plan = planImport(workbook, CUTOFF_ON, existing, 'imp_dup_day')

    // The duplicate day and its rent transaction are both skipped...
    expect(plan.logs.map((log) => log.fields.businessDate)).toEqual(['2026-11-25'])
    expect(plan.transactions.map((txn) => txn.fields.businessDate)).toEqual(['2026-11-25'])
    expect(plan.totals.income).toBe(9500)
    // ...reported as a conflict in the preview...
    expect(plan.conflicts).toContainEqual(
      expect.objectContaining({
        sheetName: SHEET.ke0595Income,
        type: 'duplicate_log',
        rowIndex: 2,
      }),
    )
    expect(plan.perSheet[SHEET.ke0595Income]).toMatchObject({ detected: 2, create: 2, skip: 1 })
    // ...and the following day still gets its km from the sheet odometer chain.
    expect(plan.logs[0].fields.dayKm).toBe(180)
  })

  it('still updates its own imported day instead of calling it a duplicate', () => {
    const workbook: ParsedWorkbook = {
      fileName: 'reimport.xlsx',
      sheets: [
        {
          name: SHEET.ke0595Income,
          rows: [
            ['DAY', 46000, 'AMOUNT', 'NOTES', 'PROOF', '', 'ODOMETER'],
            [1, '2026-11-24', 9000, '', null, null, 1000],
          ],
        },
      ],
    }
    const existing: ExistingIndex = {
      logIds: new Set(['imp_ke0595_income_r2']),
      transactionIds: new Set(['imp_ke0595_income_r2_tx']),
      liveLogIdByVehicleDate: new Map([
        [liveLogKey('KE0595', '2026-11-24'), 'imp_ke0595_income_r2'],
      ]),
    }
    const plan = planImport(workbook, CUTOFF_ON, existing, 'imp_reimport')
    expect(plan.logs).toHaveLength(1)
    expect(plan.logs[0].action).toBe('update')
    expect(plan.transactions).toHaveLength(1)
    expect(plan.conflicts.some((c) => c.type === 'duplicate_log')).toBe(false)
  })

  it('documents the KE0595 INCOME column map used for the fixture', () => {
    expect(COLUMN_MAP[SHEET.ke0595Income]).toMatchObject({ date: 1, amount: 2, odometer: 6 })
  })
})

describe('planImport — real Google Sheet layout parity', () => {
  function buildRealSheetWorkbook(): ParsedWorkbook {
    return {
      fileName: 'LK (PVT) LTD.xlsx',
      sheets: [
        {
          name: SHEET.ke0595Income,
          rows: [
            ['INDEX', '06/12/2026 17:58:00', 'AMOUNT', 'NOTES', 'PROOF', 'ODOMETER', 'DAY  KM', 'Petrol spend'],
            [1, 46338.916666666664, 5000, null, null, null, 241.665, null], // 2026-11-12 pre-ledger
            [12, 46349.96944444445, 6000, null, null, null, 303, 20.2], // 2026-11-23 pre-ledger
            [13, 46350.967361111114, 6000, null, null, null, 301, 20.06666667], // 2026-11-24 cutoff start
            [14, 46351.967361111114, 5500, '500 cash leave was rejected', 'https://vas.combank.net/rec/1', null, 316, 21.06666667], // 2026-11-25
            [15, 46352.96736, 0, 'Cash not recived.', null, null, '#REF!', '#REF!'], // 2026-11-26 -> pending
            [16, 46353.96736, 0, 'Driver on leave today', null, null, '#REF!', '#REF!'], // 2026-11-27 -> leave
            [17, 46354.96736, 0, 'Shutter repair', null, null, '#REF!', '#REF!'], // 2026-11-28 -> repair_day
          ],
        },
        {
          name: SHEET.googleForm,
          rows: [
            ['Timestamp', 'මුදල (ammount)', 'සනාත කිරීම (proof)', 'මනු කියැවීම(Odomeeter)'],
            [46349.5, 6000, 'https://drive.google.com/open?id=abc', 'N/A'], // matches 2026-11-23 R3
            [46350.5, 6000, 'not-a-url', -5], // invalid proof & negative odometer warnings
          ],
        },
        {
          name: SHEET.expenses,
          rows: [
            ['INDEX', 'DATE', 'AMOUNT', 'ACCOUNT', 'NOTES', 'PROOF', 'catagory'],
            [1, 46344, 10000, 'KE0595', 'filled Old ariyes', null, 'Finance Lolc'],
            [2, 46353, 28000, 'KE0595', 'For Vehicle Repair', null, 'Maintance'],
            [3, 46354, 'bad-amt', 'KE0595', 'Broken cell', null, 'Maintance'], // warning before skip
            [4, null, null, null, null, null, null], // index-only trailing row
            [5, null, null, null, null, null, null],
          ],
        },
        {
          name: SHEET.otherIncome,
          rows: [
            ['INDEX', 'DATE', 'VALUE', 'ACCOUNT', 'DESCRIPTION'],
            [1, 46352, 80000, 'LOAN', 'Loan got from PS'],
            [2, null, null, null, null], // index-only trailing row
          ],
        },
        {
          name: SHEET.driverIncome,
          rows: [
            [
              'INDEX',
              'DATE',
              'vehical rent',
              'NOTES',
              'PROOF',
              'ODOMETER',
              'DAY  KM',
              'Petrol spend',
              'driver income',
              'Fual cost',
              'total remain for driver',
            ],
            [1, '#REF!', 5000, null, null, null, 241.665, 16.111, 14499.9, 6669.954, 2829.946], // no date -> skip
            [13, 46350.967361111114, 6000, null, null, null, 301, 20.06666667, 18060, 8307.6, 3752.4], // matches
            [14, 46351.967361111114, 5500, null, null, null, 316, 21.06666667, 18960, 8721.6, 4738.4], // matches
            [15, 46352.96736, 0, null, null, null, '#REF!', '#REF!', '#REF!', '#REF!', '#REF!'], // (null, null) matches!
          ],
        },
        { name: 'ACCOUNTS', rows: [['Filter by Account:', 'All Accounts']] },
        { name: 'ACCOUNTS DASHBOARD', rows: [['ACCOUNTS DASHBOARD']] },
      ],
    }
  }

  it('uses DAY  KM fallback when ODOMETER is blank and computes driver economics cleanly', () => {
    const plan = planImport(buildRealSheetWorkbook(), CUTOFF_ON, emptyExistingIndex(), 'imp_real')

    // 2026-11-24 row: ODOMETER is blank, DAY KM is 301 -> manual source + full economics
    const nov24 = plan.logs.find((l) => l.fields.businessDate === '2026-11-24')!
    expect(nov24.fields.odometerReading).toBeNull()
    expect(nov24.fields.dayKm).toBe(301)
    expect(nov24.fields.dayKmSource).toBe('manual')
    expect(nov24.fields.petrolSpendLiters).toBe(20.07)
    expect(nov24.fields.driverGrossIncomeLkr).toBe(18060)
    expect(nov24.fields.fuelCostLkr).toBe(8307.6)
    expect(nov24.fields.driverNetRemainLkr).toBe(3752.4)

    // Must not emit odometer_missing_previous when odometerReading is null
    const missingPrevWarnings = plan.perSheet[SHEET.ke0595Income].warnings.filter((w) =>
      w.message.includes('No earlier odometer reading'),
    )
    expect(missingPrevWarnings).toHaveLength(0)

    // #REF! in DAY KM emits warning on DAY KM
    const dayKmWarnings = plan.perSheet[SHEET.ke0595Income].warnings.filter(
      (w) => w.column === 'DAY KM' && w.raw === '#REF!',
    )
    expect(dayKmWarnings).toHaveLength(3)
  })

  it('classifies zero-rent statuses accurately (pending vs leave vs repair_day, even with DAY KM)', () => {
    const plan = planImport(buildRealSheetWorkbook(), CUTOFF_ON, emptyExistingIndex(), 'imp_real')
    expect(plan.logs.find((l) => l.fields.businessDate === '2026-11-26')?.fields.status).toBe('pending')
    expect(plan.logs.find((l) => l.fields.businessDate === '2026-11-27')?.fields.status).toBe('leave')
    expect(plan.logs.find((l) => l.fields.businessDate === '2026-11-28')?.fields.status).toBe('repair_day')

    // Zero-rent rows with non-null DAY KM and repair notes must still classify as repair_day
    const repairWithKm: ParsedWorkbook = {
      fileName: 'repair-with-km.xlsx',
      sheets: [
        {
          name: SHEET.ke0595Income,
          rows: [
            ['INDEX', '06/12/2026 17:58:00', 'AMOUNT', 'NOTES', 'PROOF', 'ODOMETER', 'DAY  KM'],
            [1, 46353.96736, 0, '* Repair Day', null, null, 18],
            [2, 46354.96736, 0, '* AC Repair Day', null, null, 12],
          ],
        },
      ],
    }
    const repairPlan = planImport(repairWithKm, CUTOFF_ON, emptyExistingIndex(), 'imp_repair_km')
    expect(repairPlan.logs[0].fields.status).toBe('repair_day')
    expect(repairPlan.logs[1].fields.status).toBe('repair_day')
  })

  it('validates 11-column driver income including (null, null) #REF! rows without false conflicts', () => {
    const plan = planImport(buildRealSheetWorkbook(), CUTOFF_ON, emptyExistingIndex(), 'imp_real')
    expect(plan.driverIncomeChecks).toHaveLength(3)
    expect(plan.driverIncomeChecks.every((c) => c.match)).toBe(true)
    expect(plan.conflicts.filter((c) => c.type === 'calc_mismatch')).toHaveLength(0)

    // Single-sided null (sheet says 250 km, app has null) MUST flag calc_mismatch
    const base = buildRealSheetWorkbook()
    const singleSided: ParsedWorkbook = {
      ...base,
      sheets: base.sheets.map((s) =>
        s.name === SHEET.driverIncome
          ? {
              ...s,
              rows: s.rows.map((r, idx) =>
                idx === 4 ? [15, 46352.96736, 0, null, null, null, 250, 16, 15000, 6600, 8400] : r,
              ),
            }
          : s,
      ),
    }
    const mismatchPlan = planImport(singleSided, CUTOFF_ON, emptyExistingIndex(), 'imp_real_mm')
    expect(mismatchPlan.driverIncomeChecks[2]).toMatchObject({
      sheetKm: 250,
      expectedKm: null,
      match: false,
    })
    expect(mismatchPlan.conflicts).toContainEqual(
      expect.objectContaining({ sheetName: SHEET.driverIncome, type: 'calc_mismatch', rowIndex: 5 }),
    )
  })

  it('handles EXPENSES/OTHER INCOME trailing index rows, typos, -1 proof guard, and warnings', () => {
    const plan = planImport(buildRealSheetWorkbook(), CUTOFF_ON, emptyExistingIndex(), 'imp_real')

    // EXPENSES: 2 valid + 1 unparseable amount (warned & invalid_row conflict) + 2 trailing index rows skipped silently
    expect(plan.perSheet[SHEET.expenses]).toMatchObject({ detected: 2, create: 2, skip: 3 })
    expect(plan.perSheet[SHEET.expenses].warnings).toEqual([
      expect.objectContaining({ rowIndex: 4, column: 'AMOUNT', raw: 'bad-amt' }),
    ])
    expect(plan.conflicts).toContainEqual(
      expect.objectContaining({ sheetName: SHEET.expenses, rowIndex: 4, type: 'invalid_row' }),
    )
    expect(plan.transactions.find((t) => t.id === 'imp_expenses_r3')?.fields.category).toBe('Maintenance')

    // OTHER INCOME: proof=-1 prevents reading ACCOUNT='LOAN' as proof URL
    const loan = plan.transactions.find((t) => t.id === 'imp_other_income_r2')!
    expect(loan.fields.accountId).toBe('LOAN')
    expect(loan.fields.proofUrl).toBeNull()
    expect(plan.perSheet[SHEET.otherIncome].warnings).toHaveLength(0)
    expect(plan.perSheet[SHEET.otherIncome]).toMatchObject({ detected: 1, create: 1, skip: 1 })

    // GOOGLE FORM: Sinhala+typo headers merge proof onto 2026-11-23 and emit warnings for invalid proof/negative odometer
    expect(plan.logs.find((l) => l.fields.businessDate === '2026-11-23')?.fields.proofUrl).toBe(
      'https://drive.google.com/open?id=abc',
    )
    expect(plan.perSheet[SHEET.googleForm].warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ rowIndex: 3, column: 'ODOMETER', raw: '-5' }),
        expect.objectContaining({ rowIndex: 3, column: 'PROOF', raw: 'not-a-url' }),
      ]),
    )
    expect(plan.ignoredSheets).toEqual(['ACCOUNTS', 'ACCOUNTS DASHBOARD'])
  })

  it('computes overwriteEditedCount from editedLogIds and editedTransactionIds on re-import', () => {
    const wb = buildRealSheetWorkbook()
    const existing: ExistingIndex = {
      logIds: new Set(['imp_ke0595_income_r2', 'imp_ke0595_income_r4']),
      transactionIds: new Set(['imp_expenses_r2', 'imp_other_income_r2']),
      editedLogIds: new Set(['imp_ke0595_income_r4', 'non_existent_log']),
      editedTransactionIds: new Set(['imp_other_income_r2', 'imp_expenses_r3']), // r3 is 'create', not 'update'
    }
    const plan = planImport(wb, CUTOFF_ON, existing, 'imp_overwrite')
    // Only imp_ke0595_income_r4 (log update) and imp_other_income_r2 (txn update) intersect
    expect(plan.overwriteEditedCount).toBe(2)
  })
})
