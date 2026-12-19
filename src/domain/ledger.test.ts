import { describe, expect, it } from 'vitest'
import {
  accountSummary,
  categoryTotals,
  dailySeries,
  expenseByCategory,
  isIncompleteRepayment,
  isRepaymentTxn,
  otherIncomeSplit,
  profitSplit,
  sanitizeRepaymentCategories,
  summarizeLedger,
  trueProfit,
  vehicleTotals,
} from '@/domain/ledger'
import type { Transaction, VehicleLog } from '@/types/models'

function txn(partial: Partial<Transaction> & Pick<Transaction, 'amountLkr' | 'type'>): Transaction {
  return {
    id: 't',
    businessDate: '2026-11-24',
    accountId: 'KE0595',
    category: partial.type === 'income' ? 'KE0595 Income' : 'Other Expense',
    netImpactLkr: partial.type === 'income' ? partial.amountLkr : -partial.amountLkr,
    notes: '',
    proofUrl: null,
    proofStoragePath: null,
    includeInAccountsLedger: true,
    linkedVehicleLogId: null,
    source: 'import',
    importRef: null,
    createdAt: null,
    updatedAt: null,
    createdBy: 'seed',
    deletedAt: null,
    ...partial,
  }
}

function log(partial: Partial<VehicleLog>): VehicleLog {
  return {
    id: 'l',
    businessDate: '2026-11-24',
    vehicleId: 'KE0595',
    accountId: 'KE0595',
    status: 'received',
    vehicleRentLkr: 0,
    odometerReading: null,
    previousOdometerReading: null,
    dayKm: null,
    dayKmSource: null,
    petrolSpendLiters: null,
    driverGrossIncomeLkr: null,
    fuelCostLkr: null,
    driverNetRemainLkr: null,
    rateSnapshot: { fuelEfficiencyKmPerLiter: 15, driverRatePerKmLkr: 60, fuelPricePerLiterLkr: 414 },
    notes: '',
    proofUrl: null,
    proofStoragePath: null,
    includeInAccountsLedger: true,
    linkedTransactionId: null,
    source: 'app',
    importRef: null,
    createdAt: null,
    updatedAt: null,
    createdBy: 'seed',
    deletedAt: null,
    ...partial,
  }
}

describe('summarizeLedger', () => {
  it('matches the workbook parity totals for the current data', () => {
    const rows = [
      txn({ amountLkr: 165_500, type: 'income' }),
      txn({ amountLkr: 137_600, type: 'expense' }),
      // excluded pre-ledger row must not count
      txn({ amountLkr: 12_000, type: 'income', includeInAccountsLedger: false }),
    ]
    expect(summarizeLedger(rows)).toEqual({
      income: 165_500,
      expenses: 137_600,
      net: 27_900,
      count: 2,
    })
  })

  it('ignores soft-deleted and non-positive rows', () => {
    const rows = [
      txn({ amountLkr: 100, type: 'income', deletedAt: {} as Transaction['deletedAt'] }),
      txn({ amountLkr: 0, type: 'income' }),
      txn({ amountLkr: 50, type: 'expense' }),
    ]
    expect(summarizeLedger(rows)).toEqual({ income: 0, expenses: 50, net: -50, count: 1 })
  })
})

describe('profitSplit', () => {
  const accounts = [
    { id: 'KE0595', type: 'vehicle' as const },
    { id: 'LOAN', type: 'loan' as const },
    { id: 'INVESTMENTS', type: 'investment' as const },
    { id: 'CASH', type: 'cash' as const },
  ]

  it('does not count borrowed money as profit (spec example)', () => {
    const rows = [
      txn({ amountLkr: 85_500, type: 'income', accountId: 'KE0595' }),
      txn({ amountLkr: 80_000, type: 'income', accountId: 'LOAN' }),
      txn({ amountLkr: 137_600, type: 'expense', accountId: 'KE0595' }),
    ]
    // summarizeLedger still reports the old headline numbers, unchanged.
    expect(summarizeLedger(rows)).toMatchObject({ income: 165_500, expenses: 137_600, net: 27_900 })
    expect(profitSplit(accounts, rows)).toEqual({
      earned: 85_500,
      spent: 137_600,
      profit: -52_100,
      borrowed: 80_000,
    })
  })

  it('treats investment income as financing and cash/unknown accounts as operating', () => {
    const rows = [
      txn({ amountLkr: 50_000, type: 'income', accountId: 'INVESTMENTS' }),
      txn({ amountLkr: 5_000, type: 'income', accountId: 'CASH' }),
      txn({ amountLkr: 2_500, type: 'income', accountId: 'PETTY' }),
      txn({ amountLkr: 1_000, type: 'expense', accountId: 'LOAN' }),
    ]
    expect(profitSplit(accounts, rows)).toEqual({
      earned: 7_500,
      spent: 1_000,
      profit: 6_500,
      borrowed: 50_000,
    })
  })

  it('ignores soft-deleted, pre-ledger and non-positive rows', () => {
    const rows = [
      txn({ amountLkr: 80_000, type: 'income', accountId: 'LOAN', includeInAccountsLedger: false }),
      txn({ amountLkr: 10_000, type: 'income', deletedAt: {} as Transaction['deletedAt'] }),
      txn({ amountLkr: 0, type: 'expense' }),
    ]
    expect(profitSplit(accounts, rows)).toEqual({ earned: 0, spent: 0, profit: 0, borrowed: 0 })
  })
})

describe('trueProfit (Phase 7)', () => {
  const accounts = [
    { id: 'KE0595', type: 'vehicle' as const },
    { id: 'LOAN', type: 'loan' as const },
    { id: 'CASH', type: 'cash' as const },
  ]

  it('spec example: rent 100,000, fuel 20,000, repayment 45,000 with interest 10,000', () => {
    const rows = [
      txn({ amountLkr: 100_000, type: 'income', category: 'KE0595 Income' }),
      txn({ amountLkr: 20_000, type: 'expense', category: 'Fuel' }),
      txn({
        amountLkr: 45_000,
        type: 'expense',
        category: 'Finance Lolc',
        principalLkr: 35_000,
        interestLkr: 10_000,
      }),
    ]
    const result = trueProfit(accounts, rows)
    expect(result.businessProfit).toBe(70_000)
    expect(result.cashLeft).toBe(35_000)
    expect(result).toMatchObject({
      earned: 100_000,
      borrowed: 0,
      spent: 65_000,
      runningExpenses: 20_000,
      repayments: 45_000,
      interest: 10_000,
      cashIn: 100_000,
      cashOut: 65_000,
      incompleteRepayments: 0,
    })
  })

  it('repayment with no interest entered is excluded from running expenses, never guessed', () => {
    const rows = [
      txn({ amountLkr: 100_000, type: 'income', category: 'KE0595 Income' }),
      txn({ amountLkr: 20_000, type: 'expense', category: 'Fuel' }),
      // Imported repayment: no principal/interest fields at all.
      txn({ amountLkr: 45_000, type: 'expense', category: 'Loan (BOC)' }),
    ]
    const result = trueProfit(accounts, rows)
    expect(result.runningExpenses).toBe(20_000)
    expect(result.interest).toBe(0)
    expect(result.incompleteRepayments).toBe(1)
    // Business profit counts no interest yet (incomplete); cash is exact.
    expect(result.businessProfit).toBe(80_000)
    expect(result.cashLeft).toBe(35_000)
    expect(isIncompleteRepayment(rows[2])).toBe(true)
  })

  it('borrowed money raises cash left but not business profit', () => {
    const rows = [
      txn({ amountLkr: 85_500, type: 'income', accountId: 'KE0595' }),
      txn({ amountLkr: 80_000, type: 'income', accountId: 'LOAN' }),
      txn({ amountLkr: 20_000, type: 'expense', category: 'Maintenance' }),
      txn({
        amountLkr: 45_000,
        type: 'expense',
        category: 'Finance Lolc',
        principalLkr: 35_000,
        interestLkr: 10_000,
      }),
    ]
    const result = trueProfit(accounts, rows)
    expect(result.businessProfit).toBe(55_500)
    expect(result.cashLeft).toBe(100_500)
    expect(result.borrowed).toBe(80_000)
  })

  it('honours an edited repayment-category list and a linked loanId', () => {
    const rows = [
      txn({ amountLkr: 100_000, type: 'income' }),
      // Finance Lolc no longer configured -> running expense in full.
      txn({
        amountLkr: 45_000,
        type: 'expense',
        category: 'Finance Lolc',
        principalLkr: 35_000,
        interestLkr: 10_000,
      }),
      // Custom category configured as repayment.
      txn({
        amountLkr: 10_000,
        type: 'expense',
        category: 'Leasing',
        principalLkr: 8_000,
        interestLkr: 2_000,
      }),
      // Linked to a loan (Phase 8) -> repayment whatever the category.
      txn({
        amountLkr: 5_000,
        type: 'expense',
        category: 'Other Expense',
        principalLkr: 4_000,
        interestLkr: 1_000,
        loanId: 'loan-1',
      } as Partial<Transaction> & Pick<Transaction, 'amountLkr' | 'type'>),
    ]
    const result = trueProfit(accounts, rows, ['Leasing'])
    expect(result.runningExpenses).toBe(45_000)
    expect(result.repayments).toBe(15_000)
    expect(result.interest).toBe(3_000)
    expect(result.businessProfit).toBe(52_000)
    expect(result.cashLeft).toBe(40_000)
    expect(isRepaymentTxn({ type: 'expense', category: 'Fuel', loanId: 'x' })).toBe(true)
    expect(isRepaymentTxn({ type: 'income', category: 'Finance Lolc' })).toBe(false)
  })

  it('interest of 0 is known (all principal), out-of-range interest is incomplete', () => {
    const rows = [
      txn({ amountLkr: 50_000, type: 'income' }),
      txn({
        amountLkr: 10_000,
        type: 'expense',
        category: 'Finance Lolc',
        principalLkr: 10_000,
        interestLkr: 0,
      }),
      txn({
        amountLkr: 10_000,
        type: 'expense',
        category: 'Loan (BOC)',
        interestLkr: 12_000,
      }),
    ]
    const result = trueProfit(accounts, rows)
    expect(result.interest).toBe(0)
    expect(result.incompleteRepayments).toBe(1)
    expect(result.businessProfit).toBe(50_000)
  })

  it('ignores soft-deleted, pre-ledger and non-positive rows', () => {
    const rows = [
      txn({
        amountLkr: 45_000,
        type: 'expense',
        category: 'Finance Lolc',
        includeInAccountsLedger: false,
      }),
      txn({
        amountLkr: 45_000,
        type: 'expense',
        category: 'Finance Lolc',
        deletedAt: {} as Transaction['deletedAt'],
      }),
    ]
    const result = trueProfit(accounts, rows)
    expect(result.spent).toBe(0)
    expect(result.incompleteRepayments).toBe(0)
  })

  it('sanitizeRepaymentCategories normalizes, dedupes and defaults only when not a list', () => {
    expect(sanitizeRepaymentCategories([' finance lolc ', 'Finance Lolc', 'Leasing', ''])).toEqual([
      'Finance Lolc',
      'Leasing',
    ])
    expect(sanitizeRepaymentCategories([])).toEqual([])
    expect(sanitizeRepaymentCategories(undefined)).toEqual(['Finance Lolc', 'Loan (BOC)'])
    expect(sanitizeRepaymentCategories('Finance Lolc')).toEqual(['Finance Lolc', 'Loan (BOC)'])
  })
})

describe('accountSummary', () => {
  it('splits per account and computes income share', () => {
    const accounts = [
      { id: 'KE0595', name: 'KE0595', type: 'vehicle' as const },
      { id: 'LOAN', name: 'LOAN', type: 'loan' as const },
    ]
    const rows = accountSummary(accounts, [
      txn({ amountLkr: 85_500, type: 'income', accountId: 'KE0595' }),
      txn({ amountLkr: 80_000, type: 'income', accountId: 'LOAN' }),
      txn({ amountLkr: 10_000, type: 'expense', accountId: 'LOAN' }),
    ])
    expect(rows[0]).toMatchObject({ accountId: 'KE0595', income: 85_500, expenses: 0, net: 85_500 })
    expect(rows[1]).toMatchObject({ accountId: 'LOAN', income: 80_000, expenses: 10_000, net: 70_000 })
    expect(rows[0].incomeSharePct + rows[1].incomeSharePct).toBeCloseTo(100, 5)
    expect(rows[2]).toMatchObject({ accountId: '__total__', income: 165_500, expenses: 10_000 })
  })

  it('guards divide-by-zero income share', () => {
    const rows = accountSummary([{ id: 'KE0595', name: 'KE0595', type: 'vehicle' }], [])
    expect(rows[0].incomeSharePct).toBe(0)
  })

  it('appends unseen accountIds so totalRow always matches summarizeLedger', () => {
    const accounts = [{ id: 'KE0595', name: 'KE0595', type: 'vehicle' as const }]
    const txns = [
      txn({ amountLkr: 85_500, type: 'income', accountId: 'KE0595' }),
      txn({ amountLkr: 80_000, type: 'income', accountId: 'LOAN' }),
      txn({ amountLkr: 137_600, type: 'expense', accountId: 'KE0595' }),
      txn({ amountLkr: 5_000, type: 'expense', accountId: 'PETTY' }),
    ]
    const summary = accountSummary(accounts, txns)
    const totals = summarizeLedger(txns)
    const totalRow = summary.find((r) => r.accountId === '__total__')!

    expect(summary.map((r) => r.accountId)).toEqual(['KE0595', 'LOAN', 'PETTY', '__total__'])
    expect(totalRow).toMatchObject({
      income: totals.income,
      expenses: totals.expenses,
      net: totals.net,
      count: totals.count,
      incomeSharePct: 100,
    })
    const nonTotalShare = summary
      .filter((r) => r.accountId !== '__total__')
      .reduce((acc, r) => acc + r.incomeSharePct, 0)
    expect(nonTotalShare).toBeCloseTo(100, 1)
  })

  it('matches summarizeLedger to the cent with sub-cent fractional amounts across accounts', () => {
    const accounts = [
      { id: 'KE0595', name: 'KE0595', type: 'vehicle' as const },
      { id: 'LOAN', name: 'LOAN', type: 'loan' as const },
    ]
    const txns = [
      txn({ amountLkr: 3000.004, type: 'income', accountId: 'KE0595' }),
      txn({ amountLkr: 1000.004, type: 'income', accountId: 'LOAN' }),
      txn({ amountLkr: 500.004, type: 'expense', accountId: 'KE0595' }),
      txn({ amountLkr: 200.004, type: 'expense', accountId: 'LOAN' }),
    ]
    const summary = accountSummary(accounts, txns)
    const totals = summarizeLedger(txns)
    const totalRow = summary.find((r) => r.accountId === '__total__')!

    expect(totalRow.income).toBe(totals.income)
    expect(totalRow.expenses).toBe(totals.expenses)
    expect(totalRow.net).toBe(totals.net)
    expect(totalRow.count).toBe(totals.count)
  })
})

describe('vehicleTotals', () => {
  it('sums distance, petrol and driver economics across statuses', () => {
    const logs = [
      log({ dayKm: 150, petrolSpendLiters: 10, driverGrossIncomeLkr: 9000, fuelCostLkr: 4140, driverNetRemainLkr: 1860, vehicleRentLkr: 3000 }),
      log({ businessDate: '2026-11-25', status: 'repair_day', vehicleRentLkr: 0 }),
    ]
    const totals = vehicleTotals(logs)
    expect(totals.distanceKm).toBe(150)
    expect(totals.petrolLiters).toBe(10)
    expect(totals.driverRemain).toBe(1860)
    expect(totals.vehicleRent).toBe(3000)
    expect(totals.daysWorked).toBe(1)
    expect(totals.daysRecorded).toBe(2)
  })
})

describe('dailySeries', () => {
  it('keeps money from ledger transactions and distance from logs', () => {
    const series = dailySeries(
      [log({ businessDate: '2026-11-24', dayKm: 150, petrolSpendLiters: 10 })],
      [txn({ businessDate: '2026-11-24', amountLkr: 3000, type: 'income' })],
      { from: '2026-11-24', to: '2026-11-30' },
    )
    expect(series).toHaveLength(1)
    expect(series[0]).toMatchObject({ date: '2026-11-24', income: 3000, distanceKm: 150, petrolLiters: 10 })
  })

  it('filters by range', () => {
    const series = dailySeries(
      [log({ businessDate: '2026-11-01', dayKm: 100 })],
      [],
      { from: '2026-11-24', to: null },
    )
    expect(series).toHaveLength(0)
  })
})

describe('expenseByCategory', () => {
  it('groups expenses and sorts descending', () => {
    const rows = expenseByCategory([
      txn({ amountLkr: 1000, type: 'expense', category: 'Fuel' }),
      txn({ amountLkr: 5000, type: 'expense', category: 'Maintenance' }),
      txn({ amountLkr: 9000, type: 'income', category: 'KE0595 Income' }),
    ])
    expect(rows).toEqual([
      { category: 'Maintenance', amount: 5000 },
      { category: 'Fuel', amount: 1000 },
    ])
  })
})

describe('categoryTotals', () => {
  it('groups one type by category with counts and shares, largest first', () => {
    const rows = categoryTotals(
      [
        txn({ amountLkr: 30000, type: 'expense', category: 'Fuel' }),
        txn({ amountLkr: 10000, type: 'expense', category: 'Fuel' }),
        txn({ amountLkr: 60000, type: 'expense', category: 'Finance Lolc' }),
        txn({ amountLkr: 9000, type: 'income', category: 'Other Income' }),
      ],
      'expense',
    )
    expect(rows).toEqual([
      { category: 'Finance Lolc', total: 60000, count: 1, sharePct: 60 },
      { category: 'Fuel', total: 40000, count: 2, sharePct: 40 },
    ])
  })

  it('ignores deleted, pre-ledger and non-positive rows like the page total', () => {
    const rows = categoryTotals(
      [
        txn({ amountLkr: 5000, type: 'expense', category: 'Fuel' }),
        txn({ amountLkr: 7000, type: 'expense', category: 'Fuel', deletedAt: 'x' as never }),
        txn({
          amountLkr: 8000,
          type: 'expense',
          category: 'Maintenance',
          includeInAccountsLedger: false,
        }),
        txn({ amountLkr: 0, type: 'expense', category: 'Maintenance' }),
      ],
      'expense',
    )
    expect(rows).toEqual([{ category: 'Fuel', total: 5000, count: 1, sharePct: 100 }])
  })

  it('returns an empty list when nothing matches', () => {
    expect(categoryTotals([], 'income')).toEqual([])
  })
})

describe('otherIncomeSplit', () => {
  const accounts = [
    { id: 'KE0595', type: 'vehicle' as const },
    { id: 'LOAN', type: 'loan' as const },
    { id: 'INVESTMENTS', type: 'investment' as const },
  ]

  it('separates operating, borrowed and investment, excluding daily rent', () => {
    const split = otherIncomeSplit(accounts, [
      txn({ amountLkr: 85500, type: 'income', accountId: 'KE0595', linkedVehicleLogId: 'log1' }),
      txn({ amountLkr: 5000, type: 'income', accountId: 'KE0595', category: 'Other Income' }),
      txn({ amountLkr: 80000, type: 'income', accountId: 'LOAN', category: 'Other Income' }),
      txn({
        amountLkr: 20000,
        type: 'income',
        accountId: 'INVESTMENTS',
        category: 'Other Income',
      }),
      txn({ amountLkr: 9999, type: 'expense', accountId: 'KE0595' }),
    ])
    expect(split).toEqual({
      total: 105000,
      operating: 5000,
      borrowed: 80000,
      investment: 20000,
      count: 3,
    })
  })

  it('counts unknown accounts as operating and ignores deleted/pre-ledger rows', () => {
    const split = otherIncomeSplit(accounts, [
      txn({ amountLkr: 1000, type: 'income', accountId: 'UNKNOWN', category: 'Other Income' }),
      txn({
        amountLkr: 2000,
        type: 'income',
        accountId: 'LOAN',
        category: 'Other Income',
        includeInAccountsLedger: false,
      }),
      txn({
        amountLkr: 3000,
        type: 'income',
        accountId: 'LOAN',
        category: 'Other Income',
        deletedAt: 'x' as never,
      }),
    ])
    expect(split).toEqual({ total: 1000, operating: 1000, borrowed: 0, investment: 0, count: 1 })
  })
})

describe('Phase 1 loan proceeds + cash truth', () => {
  const accounts = [
    { id: 'KE0595', name: 'KE0595', type: 'vehicle' as const },
    { id: 'CASH', name: 'Cash', type: 'cash' as const },
  ]
  const proceeds = txn({
    amountLkr: 70_000,
    type: 'income',
    accountId: 'CASH',
    category: 'Other Income',
    loanId: 'loan1',
    cashImpactLkr: 70_000,
  })
  const rent = txn({ amountLkr: 6_000, type: 'income', linkedVehicleLogId: 'log1' })
  const repair = txn({
    amountLkr: 10_000,
    type: 'expense',
    category: 'Maintenance',
    cashImpactLkr: 0,
    driverPaidLkr: 10_000,
  })

  it('loan proceeds are Borrowed, never earned/headline, whatever the account', () => {
    const rows = [rent, proceeds, repair]
    expect(summarizeLedger(rows)).toEqual({ income: 6_000, expenses: 10_000, net: -4_000, count: 2 })
    expect(profitSplit(accounts, rows)).toEqual({
      earned: 6_000, spent: 10_000, profit: -4_000, borrowed: 70_000,
    })
    const profit = trueProfit(accounts, rows)
    expect(profit.earned).toBe(6_000)
    expect(profit.borrowed).toBe(70_000)
    expect(profit.businessProfit).toBe(-4_000)
    // Cash: rent 6,000 + loan 70,000 in; driver-paid repair moves no cash.
    expect(profit.cashIn).toBe(76_000)
    expect(profit.cashOut).toBe(0)
    expect(profit.cashLeft).toBe(76_000)
  })

  it('excluded from otherIncomeSplit operating, dailySeries and categoryTotals income', () => {
    expect(otherIncomeSplit(accounts, [proceeds])).toEqual({
      total: 70_000, operating: 0, borrowed: 70_000, investment: 0, count: 1,
    })
    const series = dailySeries([], [rent, proceeds, repair], { from: null, to: null })
    expect(series).toHaveLength(1)
    expect(series[0]).toMatchObject({ income: 6_000, expenses: 10_000 })
    expect(categoryTotals([rent, proceeds], 'income')).toEqual([
      { category: 'KE0595 Income', total: 6_000, count: 1, sharePct: 100 },
    ])
  })

  it('accountSummary is cash truth: driver-paid repair is not cash out', () => {
    const rows = accountSummary(accounts, [rent, proceeds, repair])
    const vehicle = rows.find((r) => r.accountId === 'KE0595')!
    expect(vehicle).toMatchObject({ income: 6_000, expenses: 0, net: 6_000, cashNet: 6_000 })
    const total = rows.find((r) => r.accountId === '__total__')!
    expect(total).toMatchObject({ income: 76_000, expenses: 0, net: 76_000 })
  })

  it('imported baseline unchanged: 165,500 / 137,600 / 27,900', () => {
    const rows = [
      txn({ amountLkr: 85_500, type: 'income' }),
      txn({ amountLkr: 80_000, type: 'income', accountId: 'LOAN' }),
      txn({ amountLkr: 137_600, type: 'expense' }),
    ]
    expect(summarizeLedger(rows)).toEqual({
      income: 165_500, expenses: 137_600, net: 27_900, count: 3,
    })
  })
})
