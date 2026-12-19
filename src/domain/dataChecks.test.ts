import { describe, expect, it } from 'vitest'
import {
  isMonthKey,
  runDataChecks,
  sheetCompare,
  splitDismissedWarnings,
} from './dataChecks'

const TODAY = '2026-12-17'

function log(over: Record<string, unknown> = {}) {
  return {
    id: 'l1',
    businessDate: '2026-12-10',
    vehicleId: 'KE0595',
    status: 'received' as const,
    vehicleRentLkr: 9500,
    odometerReading: 119000,
    proofUrl: 'https://example.test/p',
    includeInAccountsLedger: true,
    linkedTransactionId: 'l1_tx',
    deletedAt: null,
    ...over,
  }
}

function txn(over: Record<string, unknown> = {}) {
  return {
    id: 'l1_tx',
    businessDate: '2026-12-10',
    accountId: 'KE0595',
    type: 'income' as const,
    category: 'KE0595 Income',
    amountLkr: 9500,
    proofUrl: 'https://example.test/p',
    includeInAccountsLedger: true,
    linkedVehicleLogId: 'l1',
    deletedAt: null,
    ...over,
  }
}

function kinds(warnings: ReturnType<typeof runDataChecks>) {
  return warnings.map((warning) => warning.kind)
}

describe('duplicate logs', () => {
  it('flags two live logs for the same vehicle and date, once per group', () => {
    const warnings = runDataChecks({
      logs: [
        log({ id: 'a', linkedTransactionId: 'a_tx' }),
        log({ id: 'b', linkedTransactionId: 'b_tx' }),
        log({ id: 'c', businessDate: '2026-12-11', linkedTransactionId: 'c_tx' }),
        log({ id: 'gone', deletedAt: {}, linkedTransactionId: null }),
      ],
      transactions: [
        txn({ id: 'a_tx', linkedVehicleLogId: 'a' }),
        txn({ id: 'b_tx', linkedVehicleLogId: 'b' }),
        txn({ id: 'c_tx', linkedVehicleLogId: 'c', businessDate: '2026-12-11' }),
      ],
      today: TODAY,
    })
    expect(kinds(warnings)).toEqual(['duplicate-log'])
    expect(warnings[0].id).toBe('duplicate-log:a+b')
    expect(warnings[0].refs.map((ref) => ref.id)).toEqual(['a', 'b'])
    expect(warnings[0].values.count).toBe(2)
  })
})

describe('odometer checks', () => {
  it('flags a reading lower than the previous recorded day', () => {
    const warnings = runDataChecks({
      logs: [
        log({ id: 'a', businessDate: '2026-12-10', odometerReading: 119000, linkedTransactionId: 'a_tx' }),
        log({ id: 'b', businessDate: '2026-12-11', odometerReading: 118900, linkedTransactionId: 'b_tx' }),
      ],
      transactions: [
        txn({ id: 'a_tx', linkedVehicleLogId: 'a' }),
        txn({ id: 'b_tx', linkedVehicleLogId: 'b', businessDate: '2026-12-11' }),
      ],
      today: TODAY,
    })
    expect(kinds(warnings)).toEqual(['odometer-lower'])
    expect(warnings[0].values).toMatchObject({
      reading: 118900,
      previousReading: 119000,
      previousDate: '2026-12-10',
      differenceKm: 100,
    })
    expect(warnings[0].refs.map((ref) => ref.id)).toEqual(['a', 'b'])
  })

  it('flags a jump over 1,000 km but not exactly 1,000', () => {
    const base = [
      log({ id: 'a', businessDate: '2026-12-10', odometerReading: 119000, linkedTransactionId: 'a_tx' }),
    ]
    const txns = [txn({ id: 'a_tx', linkedVehicleLogId: 'a' })]
    const jump = runDataChecks({
      logs: [
        ...base,
        log({ id: 'b', businessDate: '2026-12-12', odometerReading: 120500, linkedTransactionId: 'b_tx' }),
      ],
      transactions: [...txns, txn({ id: 'b_tx', linkedVehicleLogId: 'b', businessDate: '2026-12-12' })],
      today: TODAY,
    })
    expect(kinds(jump)).toEqual(['odometer-jump'])
    expect(jump[0].values.differenceKm).toBe(1500)

    const exact = runDataChecks({
      logs: [
        ...base,
        log({ id: 'b', businessDate: '2026-12-12', odometerReading: 120000, linkedTransactionId: 'b_tx' }),
      ],
      transactions: [...txns, txn({ id: 'b_tx', linkedVehicleLogId: 'b', businessDate: '2026-12-12' })],
      today: TODAY,
    })
    expect(exact).toEqual([])
  })

  it('skips days without a reading when finding the previous day', () => {
    const warnings = runDataChecks({
      logs: [
        log({ id: 'a', businessDate: '2026-12-10', odometerReading: 119000, linkedTransactionId: 'a_tx' }),
        log({ id: 'b', businessDate: '2026-12-11', odometerReading: null, linkedTransactionId: 'b_tx' }),
        log({ id: 'c', businessDate: '2026-12-12', odometerReading: 118000, linkedTransactionId: 'c_tx' }),
      ],
      transactions: [
        txn({ id: 'a_tx', linkedVehicleLogId: 'a' }),
        txn({ id: 'b_tx', linkedVehicleLogId: 'b', businessDate: '2026-12-11' }),
        txn({ id: 'c_tx', linkedVehicleLogId: 'c', businessDate: '2026-12-12' }),
      ],
      today: TODAY,
    })
    expect(kinds(warnings)).toEqual(['odometer-lower'])
    expect(warnings[0].id).toBe('odometer-lower:a+c')
  })
})

describe('rent checks', () => {
  it('flags a received day with rent 0', () => {
    const warnings = runDataChecks({
      logs: [log({ vehicleRentLkr: 0, linkedTransactionId: null })],
      transactions: [],
      today: TODAY,
    })
    expect(kinds(warnings)).toEqual(['rent-zero'])
  })

  it('flags rent very different from the median usual rent', () => {
    const days = [1, 2, 3, 4, 5].map((day) =>
      log({
        id: `d${day}`,
        businessDate: `2026-12-0${day}`,
        vehicleRentLkr: 9500,
        odometerReading: 118000 + day * 100,
        linkedTransactionId: `d${day}_tx`,
      }),
    )
    const txns = days.map((entry) =>
      txn({ id: `${entry.id}_tx`, linkedVehicleLogId: entry.id, businessDate: entry.businessDate }),
    )
    const warnings = runDataChecks({
      logs: [
        ...days,
        log({
          id: 'low',
          businessDate: '2026-12-06',
          vehicleRentLkr: 3000,
          odometerReading: 118600,
          linkedTransactionId: 'low_tx',
        }),
        log({
          id: 'high',
          businessDate: '2026-12-07',
          vehicleRentLkr: 20000,
          odometerReading: 118700,
          linkedTransactionId: 'high_tx',
        }),
        log({
          id: 'near',
          businessDate: '2026-12-08',
          vehicleRentLkr: 8000,
          odometerReading: 118800,
          linkedTransactionId: 'near_tx',
        }),
      ],
      transactions: [
        ...txns,
        txn({ id: 'low_tx', linkedVehicleLogId: 'low', businessDate: '2026-12-06', amountLkr: 3000 }),
        txn({ id: 'high_tx', linkedVehicleLogId: 'high', businessDate: '2026-12-07', amountLkr: 20000 }),
        txn({ id: 'near_tx', linkedVehicleLogId: 'near', businessDate: '2026-12-08', amountLkr: 8000 }),
      ],
      today: TODAY,
    })
    const unusual = warnings.filter((warning) => warning.kind === 'rent-unusual')
    expect(unusual.map((warning) => warning.id).sort()).toEqual([
      'rent-unusual:high',
      'rent-unusual:low',
    ])
    expect(unusual[0].values.usualRent).toBe(9500)
  })

  it('does not judge unusual rent with fewer than 5 samples', () => {
    const warnings = runDataChecks({
      logs: [
        log({ id: 'a', linkedTransactionId: 'a_tx' }),
        log({
          id: 'b',
          businessDate: '2026-12-11',
          vehicleRentLkr: 100,
          odometerReading: 119100,
          linkedTransactionId: 'b_tx',
        }),
      ],
      transactions: [
        txn({ id: 'a_tx', linkedVehicleLogId: 'a' }),
        txn({ id: 'b_tx', linkedVehicleLogId: 'b', businessDate: '2026-12-11', amountLkr: 100 }),
      ],
      today: TODAY,
    })
    expect(warnings).toEqual([])
  })

  it('flags repair and leave days with rent collected', () => {
    const warnings = runDataChecks({
      logs: [
        log({ id: 'r', status: 'repair_day', linkedTransactionId: 'r_tx' }),
        log({
          id: 'l',
          status: 'leave',
          businessDate: '2026-12-11',
          odometerReading: 119100,
          linkedTransactionId: 'l_tx',
        }),
        log({
          id: 'ok',
          status: 'repair_day',
          businessDate: '2026-12-12',
          vehicleRentLkr: 0,
          odometerReading: 119200,
          linkedTransactionId: null,
        }),
      ],
      transactions: [
        txn({ id: 'r_tx', linkedVehicleLogId: 'r' }),
        txn({ id: 'l_tx', linkedVehicleLogId: 'l', businessDate: '2026-12-11' }),
      ],
      today: TODAY,
    })
    expect(kinds(warnings)).toEqual(['repair-leave-rent', 'repair-leave-rent'])
  })
})

describe('link checks', () => {
  it('flags a rent log without its linked transaction', () => {
    const missing = runDataChecks({
      logs: [log({ linkedTransactionId: null })],
      transactions: [],
      today: TODAY,
    })
    expect(kinds(missing)).toEqual(['log-without-transaction'])

    const deletedTxn = runDataChecks({
      logs: [log({})],
      transactions: [txn({ deletedAt: {} })],
      today: TODAY,
    })
    expect(kinds(deletedTxn)).toEqual(['log-without-transaction'])
  })

  it('does not flag pre-ledger history logs, which correctly have no transaction', () => {
    const warnings = runDataChecks({
      logs: [log({ includeInAccountsLedger: false, linkedTransactionId: null })],
      transactions: [],
      today: TODAY,
    })
    expect(warnings).toEqual([])
  })

  it('flags a transaction linked to a missing or repointed log (the reverse)', () => {
    const orphan = runDataChecks({
      logs: [],
      transactions: [txn({})],
      today: TODAY,
    })
    expect(kinds(orphan)).toEqual(['transaction-without-log'])
    expect(orphan[0].refs).toEqual([
      { recordType: 'transaction', id: 'l1_tx', businessDate: '2026-12-10' },
    ])

    const repointed = runDataChecks({
      logs: [log({ linkedTransactionId: 'other_tx' })],
      transactions: [
        txn({}),
        txn({ id: 'other_tx', linkedVehicleLogId: 'l1' }),
      ],
      today: TODAY,
    })
    expect(kinds(repointed)).toEqual(['transaction-without-log'])
    expect(repointed[0].id).toBe('transaction-without-log:l1_tx')
  })
})

describe('duplicate expenses, future dates, missing proof', () => {
  it('flags two expenses with the same date, amount and category', () => {
    const expense = (over: Record<string, unknown>) =>
      txn({
        type: 'expense',
        category: 'Fuel',
        amountLkr: 5000,
        linkedVehicleLogId: null,
        ...over,
      })
    const warnings = runDataChecks({
      logs: [],
      transactions: [
        expense({ id: 'e1' }),
        expense({ id: 'e2', category: ' fuel ' }),
        expense({ id: 'e3', amountLkr: 6000 }),
        expense({ id: 'e4', businessDate: '2026-12-11' }),
        txn({ id: 'i1', linkedVehicleLogId: null, category: 'Fuel', amountLkr: 5000 }),
      ],
      today: TODAY,
    })
    expect(kinds(warnings)).toEqual(['duplicate-expense'])
    expect(warnings[0].id).toBe('duplicate-expense:e1+e2')
    expect(warnings[0].values).toMatchObject({ count: 2, amount: 5000, category: 'Fuel' })
  })

  it('flags future-dated logs and transactions', () => {
    const warnings = runDataChecks({
      logs: [
        log({
          id: 'f',
          businessDate: '2026-12-20',
          linkedTransactionId: 'f_tx',
        }),
      ],
      transactions: [
        txn({ id: 'f_tx', linkedVehicleLogId: 'f', businessDate: '2026-12-20' }),
        txn({
          id: 'e1',
          type: 'expense',
          category: 'Fuel',
          amountLkr: 100,
          businessDate: '2027-01-01',
          linkedVehicleLogId: null,
        }),
      ],
      today: TODAY,
    })
    expect(kinds(warnings)).toEqual(['future-date', 'future-date', 'future-date'])
    expect(warnings.map((warning) => warning.id).sort()).toEqual([
      'future-date:log:f',
      'future-date:txn:e1',
      'future-date:txn:f_tx',
    ])
  })

  it('flags records without proof without double-counting linked rent', () => {
    const warnings = runDataChecks({
      logs: [
        log({ proofUrl: null }),
        log({
          id: 'repair',
          status: 'repair_day',
          vehicleRentLkr: 0,
          businessDate: '2026-12-11',
          odometerReading: 119100,
          proofUrl: null,
          linkedTransactionId: null,
        }),
      ],
      transactions: [
        // Linked rent transaction: proof lives on the log, not counted again.
        txn({ proofUrl: null }),
        txn({
          id: 'e1',
          type: 'expense',
          category: 'Fuel',
          amountLkr: 5000,
          linkedVehicleLogId: null,
          proofUrl: null,
        }),
      ],
      today: TODAY,
    })
    expect(warnings.map((warning) => warning.id).sort()).toEqual([
      'missing-proof:log:l1',
      'missing-proof:txn:e1',
    ])
  })
})

describe('dismissal identity', () => {
  it('keeps the same warning id across unrelated changes, so dismissals stick', () => {
    const before = runDataChecks({
      logs: [log({ vehicleRentLkr: 0, linkedTransactionId: null, notes: 'x' })],
      transactions: [],
      today: TODAY,
    })
    const after = runDataChecks({
      logs: [
        log({ vehicleRentLkr: 0, linkedTransactionId: null }),
        log({
          id: 'other',
          businessDate: '2026-12-11',
          odometerReading: 119100,
          linkedTransactionId: 'other_tx',
        }),
      ],
      transactions: [
        txn({ id: 'other_tx', linkedVehicleLogId: 'other', businessDate: '2026-12-11' }),
      ],
      today: TODAY,
    })
    expect(before[0].id).toBe('rent-zero:l1')
    expect(after.map((warning) => warning.id)).toContain('rent-zero:l1')

    const split = splitDismissedWarnings(after, ['rent-zero:l1'])
    expect(split.active).toEqual([])
    expect(split.dismissed.map((warning) => warning.id)).toEqual(['rent-zero:l1'])
  })

  it('a group warning gets a new id when the group changes', () => {
    const two = runDataChecks({
      logs: [
        log({ id: 'a', linkedTransactionId: 'a_tx' }),
        log({ id: 'b', linkedTransactionId: 'b_tx' }),
      ],
      transactions: [
        txn({ id: 'a_tx', linkedVehicleLogId: 'a' }),
        txn({ id: 'b_tx', linkedVehicleLogId: 'b' }),
      ],
      today: TODAY,
    })
    const three = runDataChecks({
      logs: [
        log({ id: 'a', linkedTransactionId: 'a_tx' }),
        log({ id: 'b', linkedTransactionId: 'b_tx' }),
        log({ id: 'c', linkedTransactionId: 'c_tx' }),
      ],
      transactions: [
        txn({ id: 'a_tx', linkedVehicleLogId: 'a' }),
        txn({ id: 'b_tx', linkedVehicleLogId: 'b' }),
        txn({ id: 'c_tx', linkedVehicleLogId: 'c' }),
      ],
      today: TODAY,
    })
    expect(two[0].id).not.toBe(three[0].id)
    // Dismissing the old group does not hide the new, larger group.
    expect(splitDismissedWarnings(three, [two[0].id]).active).toHaveLength(1)
  })
})

describe('sheetCompare', () => {
  const records = [
    txn({ id: 'i1', linkedVehicleLogId: null, amountLkr: 100000, businessDate: '2026-12-05' }),
    txn({ id: 'i2', linkedVehicleLogId: null, amountLkr: 80000, businessDate: '2026-12-06', category: 'Other Income' }),
    txn({ id: 'e1', type: 'expense', category: 'Fuel', amountLkr: 20000, linkedVehicleLogId: null, businessDate: '2026-12-07' }),
    txn({ id: 'e2', type: 'expense', category: 'Finance Lolc', amountLkr: 45000, linkedVehicleLogId: null, businessDate: '2026-12-08' }),
    // Outside the month, pre-ledger, and deleted records never count.
    txn({ id: 'old', linkedVehicleLogId: null, amountLkr: 9999, businessDate: '2026-11-30' }),
    txn({ id: 'pre', linkedVehicleLogId: null, amountLkr: 8888, businessDate: '2026-12-09', includeInAccountsLedger: false }),
    txn({ id: 'gone', linkedVehicleLogId: null, amountLkr: 7777, businessDate: '2026-12-09', deletedAt: {} }),
  ]

  it('compares app totals with the sheet totals typed by the owner', () => {
    const result = sheetCompare({
      month: '2026-12',
      transactions: records,
      sheetIncome: 165500,
      sheetExpenses: 65000,
    })
    expect(result.appIncome).toBe(180000)
    expect(result.appExpenses).toBe(65000)
    expect(result.appNet).toBe(115000)
    expect(result.sheetNet).toBe(100500)
    expect(result.incomeDifference).toBe(14500)
    expect(result.expensesDifference).toBe(0)
    expect(result.netDifference).toBe(14500)
    expect(result.records.map((record) => record.id)).toEqual(['e2', 'e1', 'i2', 'i1'])
  })

  it('validates month keys', () => {
    expect(isMonthKey('2026-12')).toBe(true)
    expect(isMonthKey('2026-13')).toBe(false)
    expect(isMonthKey('2026-1')).toBe(false)
    expect(isMonthKey(null)).toBe(false)
  })
})

describe('sheetCompare loan proceeds', () => {
  it('income with loanId is Borrowed, excluded from app income', () => {
    const result = sheetCompare({
      month: '2026-12',
      transactions: [
        txn({ id: 'rent', amountLkr: 6000, businessDate: '2026-12-05' }),
        txn({
          id: 'proceeds', linkedVehicleLogId: null, amountLkr: 70000,
          businessDate: '2026-12-06', category: 'Other Income', loanId: 'loan1',
        }),
      ],
      sheetIncome: 6000,
      sheetExpenses: 0,
    })
    expect(result.appIncome).toBe(6000)
    expect(result.incomeDifference).toBe(0)
  })
})

describe('Phase 6 driver/loan/cash checks', () => {
  const vehicle = { id: 'KE0595', plateNumber: 'KE0595', securityDepositTargetLkr: 40000, isActive: true }
  it('flags deposit below target, old arrears, unlinked loan income, overpaid loan, negative cash', () => {
    const warnings = runDataChecks({
      logs: [log({ id: 'old', businessDate: '2026-12-01', status: 'pending', vehicleRentLkr: 6000, rentCashReceivedLkr: 0, rentOffsetLkr: 0, linkedTransactionId: 'old_tx' })],
      transactions: [
        txn({ id: 'old_tx', linkedVehicleLogId: 'old', businessDate: '2026-12-01', amountLkr: 6000, cashImpactLkr: 0 }),
        txn({ id: 'loaninc', linkedVehicleLogId: null, category: 'LOAN', amountLkr: 80000, accountId: 'loan-acct' }),
        txn({ id: 'pay', linkedVehicleLogId: null, type: 'expense', category: 'Loan', amountLkr: 80000, principalLkr: 80000, interestLkr: 0, loanId: 'loan1', accountId: 'cash' }),
      ],
      today: TODAY,
      vehicles: [vehicle],
      accounts: [
        { id: 'cash', name: 'Cash', type: 'cash' as const, openingBalanceLkr: 10000, openingBalanceDate: '2026-12-01' },
        { id: 'loan-acct', name: 'Loan', type: 'loan' as const, openingBalanceLkr: null, openingBalanceDate: null },
      ],
      loans: [{ id: 'loan1', name: 'Flex', amountBorrowedLkr: 70000, startDate: '2026-11-01', repaymentType: 'flexible' as const, interestType: 'none' as const, monthlyInstallmentLkr: null, dueDayOfMonth: null, termMonths: null, paidBeforeAppLkr: 0, isActive: true }],
      driverEntries: [{ id: 'd1', vehicleId: 'KE0595', kind: 'deposit_received' as const, amountLkr: 10000, businessDate: '2026-12-02', accountId: 'cash', appliedTo: null }],
    })
    expect(kinds(warnings)).toEqual(expect.arrayContaining([
      'deposit-below-target', 'driver-owes-old', 'loan-income-unlinked', 'loan-overpaid', 'negative-cash-balance',
    ]))
  })
  it('flags offset over owed, cash parts mismatch, deposit applied over, driver-paid inconsistent', () => {
    const warnings = runDataChecks({
      logs: [log({ id: 'a', vehicleRentLkr: 6000, rentCashReceivedLkr: 0, rentOffsetLkr: 6000, linkedTransactionId: 'a_tx' })],
      transactions: [
        txn({ id: 'a_tx', linkedVehicleLogId: 'a', amountLkr: 6000, cashImpactLkr: 0 }),
        txn({ id: 'rep', linkedVehicleLogId: null, type: 'expense', category: 'Maintenance', amountLkr: 10000, driverPaidLkr: 4000, cashImpactLkr: -1000 }),
        txn({ id: 'bad', linkedVehicleLogId: null, type: 'income', category: 'Other', amountLkr: 1000, driverPaidLkr: 500 }),
      ],
      today: TODAY,
      vehicles: [{ ...vehicle, securityDepositTargetLkr: null }],
      driverEntries: [
        { id: 'dep', vehicleId: 'KE0595', kind: 'deposit_received' as const, amountLkr: 10000, businessDate: '2026-12-02', accountId: 'cash', appliedTo: null },
        { id: 'app', vehicleId: 'KE0595', kind: 'deposit_applied' as const, amountLkr: 9000, businessDate: '2026-12-03', accountId: null, appliedTo: { kind: 'damage_expense' as const, refId: 'rep' } },
        { id: 'app2', vehicleId: 'KE0595', kind: 'deposit_applied' as const, amountLkr: 9000, businessDate: '2026-12-04', accountId: null, appliedTo: { kind: 'damage_expense' as const, refId: 'rep' } },
      ],
    })
    expect(kinds(warnings)).toEqual(expect.arrayContaining([
      'offset-exceeds-owed', 'cash-impact-mismatch', 'deposit-applied-over', 'driver-paid-inconsistent',
    ]))
  })
})
