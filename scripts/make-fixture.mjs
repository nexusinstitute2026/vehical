/**
 * Builds `fixtures/LK-fleet-sample.xlsx` — a FABRICATED workbook shaped like the
 * real `LK (PVT) LTD` Google Sheets export, so the import engine can be tested
 * without the private production workbook.
 *
 * The numbers are chosen so that, with the ledger cutoff ON, the calculated
 * totals are exactly: Income 165,500 / Expenses 137,600 / Net 27,900 and six
 * expense records (the values quoted in the spec for ACCOUNTS DASHBOARD).
 *
 * Quirks reproduced on purpose (see docs/CONTRACTS.md §6.3):
 *  - `KE0595 INCOME!B1` holds a timestamp instead of the word DATE.
 *  - Excel serial dates mixed with DD/MM/YYYY and YYYY-MM-DD strings.
 *  - `#REF!` odometers in G23:G35, one `N/A` odometer, one `" n"` note.
 *  - `"12,500.00"` and `"LKR 3,000"` string amounts.
 *  - `Maintance` / `Fual` / `Other Expence` category typos.
 *  - A pre-ledger income block (rows 2-13) before 2026-11-24.
 *  - A GOOGLE FORM row that matches no log (must surface as a conflict).
 *
 * Run: node scripts/make-fixture.mjs   (or: npm run fixture)
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as XLSX from 'xlsx'

const HERE = dirname(fileURLToPath(import.meta.url))
const OUT_DIR = join(HERE, '..', 'fixtures')
const OUT_FILE = join(OUT_DIR, 'LK-fleet-sample.xlsx')

/** Excel 1900-system serial for a YYYY-MM-DD business date. */
function serial(iso) {
  const ms = Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)
  return Math.round(ms / 86_400_000)
}

/** DD/MM/YYYY, as the real sheet shows it. */
function dmy(iso) {
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

const PRE_LEDGER_DATES = [
  '2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15', '2026-11-16', '2026-11-17',
  '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23',
]

const PRE_LEDGER_ODOMETERS = [
  143000, 143180, 143355, 143540, 143700, 143880,
  144060, 144240, 144420, 144590, 144770, 144950,
]

const LEDGER_DATES = [
  '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29',
  '2026-11-30', '2026-12-01', '2026-12-02',
]

const LEDGER_ODOMETERS = [145130, 145310, 145480, 145660, null, 146010, 146190, 'N/A', 146370]

const REPAIR_DATES = [
  '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08',
  '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14',
  '2026-12-15',
]

const PRE_LEDGER_RENT = 7500
const LEDGER_RENT = 9500

/** GOOGLE FORM odometer/proof fills, keyed by business date. */
const FORM_FILLS = {
  '2026-11-24': { odometer: 145130, proof: 'https://drive.google.com/file/d/form1124/view' },
  '2026-11-25': { odometer: 145310, proof: 'https://drive.google.com/file/d/form1125/view' },
  '2026-11-28': { odometer: 145840, proof: 'https://drive.google.com/file/d/form1128/view' },
}

/** Odometer chain after GOOGLE FORM fills — used for the `driver income` sheet. */
function dayKmChain() {
  const readings = [
    ...PRE_LEDGER_DATES.map((d, i) => ({ date: d, odo: PRE_LEDGER_ODOMETERS[i] })),
    ...LEDGER_DATES.map((d, i) => ({ date: d, odo: LEDGER_ODOMETERS[i] })),
  ]
  let previous = null
  const out = new Map()
  for (const row of readings) {
    const odo = row.odo === null ? FORM_FILLS[row.date]?.odometer ?? null : row.odo
    if (typeof odo === 'number') {
      if (previous !== null) out.set(row.date, round2(odo - previous))
      previous = odo
    }
  }
  return out
}

function ke0595IncomeSheet() {
  const rows = [
    // B1 is a timestamp, not "DATE" — the real workbook's quirk.
    ['DAY', new Date('2026-11-12T08:00:00Z'), 'AMOUNT', 'NOTES', 'PROOF', '', 'ODOMETER'],
  ]

  PRE_LEDGER_DATES.forEach((date, i) => {
    rows.push([
      i + 1,
      serial(date), // Excel serial, not a string
      PRE_LEDGER_RENT,
      i === 11 ? ' n' : '',
      i % 3 === 0 ? `https://vas.combank.net/rec/KE0595-${date.replaceAll('-', '')}` : null,
      null,
      PRE_LEDGER_ODOMETERS[i],
    ])
  })

  LEDGER_DATES.forEach((date, i) => {
    const odo = LEDGER_ODOMETERS[i]
    const hasProof = date !== '2026-11-24' && date !== '2026-11-25'
    rows.push([
      13 + i,
      dmy(date), // DD/MM/YYYY
      LEDGER_RENT,
      date === '2026-11-30' ? ' n' : '',
      hasProof ? `https://vas.combank.net/rec/KE0595-${date.replaceAll('-', '')}` : null,
      null,
      odo,
    ])
  })

  REPAIR_DATES.forEach((date, i) => {
    rows.push([22 + i, serial(date), 0, 'Repair — vehicle in garage', null, null, '#REF!'])
  })

  return rows
}

function googleFormSheet() {
  return [
    ['Timestamp', 'මුදල (Amount)', 'Proof', 'Odometer'],
    ['2026-11-24 19:30:00', 9500, 'https://drive.google.com/file/d/form1124/view', 145130],
    ['2026-11-25 20:05:00', 9500, 'https://drive.google.com/file/d/form1125/view', 145310],
    ['2026-11-28 18:45:00', 9500, 'https://drive.google.com/file/d/form1128/view', 145840],
    // No log exists on this date — must be reported as a conflict, never dropped.
    ['2026-10-05 17:20:00', 8000, 'https://drive.google.com/file/d/form1005/view', 140000],
  ]
}

function expensesSheet() {
  return [
    ['DATE', 'AMOUNT', 'ACCOUNT', 'NOTES', 'PROOF', 'CATEGORY'],
    [dmy('2026-11-25'), 45000, 'LOAN', 'Finance instalment', 'https://vas.combank.net/rec/fin-1125', 'Finance Lolc'],
    [serial('2026-11-27'), 30000, 'LOAN', 'BOC loan', null, 'Loan (BOC)'],
    [dmy('2026-11-28'), '12,500.00', 'KE0595', 'Service + tyres', null, 'Maintance'],
    [serial('2026-12-01'), 12100, 'KE0595', 'Fuel', null, 'Fual'],
    [dmy('2026-12-03'), 35000, 'LOAN', 'Finance instalment', null, 'Finance Lolc'],
    [dmy('2026-12-05'), 'LKR 3,000', 'KE0595', 'Misc', null, 'Other Expence'],
  ]
}

function otherIncomeSheet() {
  return [
    ['DATE', 'VALUE', 'ACCOUNT', 'DESCRIPTION'],
    ['2026-11-26', 80000, 'LOAN', 'Director loan received'],
  ]
}

function driverIncomeSheet() {
  const chain = dayKmChain()
  const rows = [['DATE', 'DAY KM', 'DRIVER INCOME', 'PETROL SPEND', 'FUEL COST', 'VEHICLE RENT', 'REMAIN']]
  for (const date of LEDGER_DATES) {
    const km = chain.get(date)
    if (km === undefined) continue
    const liters = km / 15
    const gross = km * 60
    const fuel = liters * 414
    rows.push([
      date,
      km,
      round2(gross),
      round2(liters),
      round2(fuel),
      LEDGER_RENT,
      round2(gross - (fuel + LEDGER_RENT)),
    ])
  }
  return rows
}

const workbook = XLSX.utils.book_new()
XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(ke0595IncomeSheet()), 'KE0595 INCOME')
XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(googleFormSheet()), 'GOOGLE FORM')
XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(expensesSheet()), 'EXPENSES')
XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(otherIncomeSheet()), 'OTHER INCOME')
XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(driverIncomeSheet()), 'driver income')

// Sheets that must be recognised and ignored (never double-counted).
XLSX.utils.book_append_sheet(
  workbook,
  XLSX.utils.aoa_to_sheet([
    ['DATE', 'ACCOUNT', 'CATEGORY', 'AMOUNT', 'NET'],
    ['2026-11-24', 'KE0595', 'KE0595 Income', 9500, 9500],
    ['2026-11-25', 'LOAN', 'Finance Lolc', 45000, -45000],
  ]),
  'ACCOUNTS',
)
XLSX.utils.book_append_sheet(
  workbook,
  XLSX.utils.aoa_to_sheet([
    ['ACCOUNT', 'INCOME', 'EXPENSES', 'NET'],
    ['KE0595', 85500, 15100, 70400],
    ['LOAN', 80000, 110000, -30000],
    ['INVESTMENTS', 0, 0, 0],
    ['TOTAL', 165500, 137600, 27900],
  ]),
  'ACCOUNTS DASHBOARD',
)
XLSX.utils.book_append_sheet(
  workbook,
  XLSX.utils.aoa_to_sheet([
    ['METRIC', 'VALUE'],
    ['Total Income', 165500],
    ['Total Expenses', 137600],
    ['Net Balance', 27900],
  ]),
  'DASHBOARD',
)
XLSX.utils.book_append_sheet(
  workbook,
  XLSX.utils.aoa_to_sheet([
    ['METRIC', 'VALUE'],
    ['Total Distance', 3420],
    ['Total Petrol', 228],
  ]),
  'Driver Income & Fuel Dashboard',
)

mkdirSync(OUT_DIR, { recursive: true })
const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' })
writeFileSync(OUT_FILE, buffer)
console.log(`Wrote ${OUT_FILE} (${buffer.length} bytes, ${workbook.SheetNames.length} sheets)`)
console.log('Sheets:', workbook.SheetNames.join(', '))
