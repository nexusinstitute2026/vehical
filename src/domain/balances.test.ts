import { describe, expect, it } from 'vitest'
import { accountCashBalances, moneyOwedSummary, type BalanceTxnLike } from './balances'
import { driverAccountSummary } from './driverAccount'
import { summarizeLedger, trueProfit } from './ledger'

const txn = (over: Partial<BalanceTxnLike>): BalanceTxnLike => ({
  accountId: 'CASH',
  businessDate: '2026-12-19',
  type: 'income',
  amountLkr: 0,
  netImpactLkr: 0,
  cashImpactLkr: null,
  includeInAccountsLedger: true,
  ...over,
})

describe('accountCashBalances (Phase 5)', () => {
  it('opening cash 10,000 stays 10,000 while 4,000 is owed; settlement makes it 6,000', () => {
    const accounts = [
      {
        id: 'CASH',
        name: 'Cash',
        type: 'cash' as const,
        openingBalanceLkr: 10_000,
        openingBalanceDate: '2026-12-19',
      },
    ]
    // Driver-paid repair 10,000 (cash 0) + rent 6,000 fully offset (cash 0).
    const txns = [
      txn({ type: 'expense', amountLkr: 10_000, netImpactLkr: -10_000, cashImpactLkr: 0 }),
      txn({ type: 'income', amountLkr: 6_000, netImpactLkr: 6_000, cashImpactLkr: 0 }),
    ]
    const driver = driverAccountSummary({
      transactions: [
        {
          type: 'expense',
          amountLkr: 10_000,
          includeInAccountsLedger: true,
          driverPaidLkr: 10_000,
        },
      ],
      logs: [
        {
          status: 'received',
          vehicleRentLkr: 6_000,
          rentCashReceivedLkr: 0,
          rentOffsetLkr: 6_000,
        },
      ],
    })
    expect(driver.payableOwed).toBe(4_000)
    expect(accountCashBalances(accounts, txns, [], '2026-12-19').total).toBe(10_000)

    const settled = accountCashBalances(
      accounts,
      txns,
      [
        {
          kind: 'cash_settlement',
          amountLkr: 4_000,
          businessDate: '2026-12-19',
          accountId: 'CASH',
        },
      ],
      '2026-12-19',
    )
    expect(settled.total).toBe(6_000)
    expect(settled.complete).toBe(true)
  })

  it('counts movement from the opening date, excludes earlier, pre-ledger and future rows', () => {
    const accounts = [
      {
        id: 'CASH',
        name: 'Cash',
        type: 'cash' as const,
        openingBalanceLkr: 10_000,
        openingBalanceDate: '2026-12-10',
      },
    ]
    const result = accountCashBalances(
      accounts,
      [
        txn({ businessDate: '2026-12-09', amountLkr: 5_000, netImpactLkr: 5_000 }),
        txn({ businessDate: '2026-12-10', amountLkr: 1_000, netImpactLkr: 1_000 }),
        txn({
          businessDate: '2026-12-11',
          amountLkr: 9_999,
          netImpactLkr: 9_999,
          includeInAccountsLedger: false,
        }),
        txn({ businessDate: '2027-01-01', amountLkr: 7_000, netImpactLkr: 7_000 }),
      ],
      [],
      '2026-12-19',
    )
    expect(result.rows[0].cashMovement).toBe(1_000)
    expect(result.total).toBe(11_000)
  })

  it('deposit is cash in the balance, never income or profit', () => {
    const accounts = [
      {
        id: 'CASH',
        name: 'Cash',
        type: 'cash' as const,
        openingBalanceLkr: 0,
        openingBalanceDate: '2026-12-01',
      },
    ]
    const entries = [
      {
        kind: 'deposit_received' as const,
        amountLkr: 10_000,
        businessDate: '2026-12-19',
        accountId: 'CASH',
      },
    ]
    expect(accountCashBalances(accounts, [], entries, '2026-12-19').total).toBe(10_000)
    const profit = trueProfit(accounts, [], undefined, entries)
    expect(profit.earned).toBe(0)
    expect(profit.businessProfit).toBe(0)
    expect(profit.cashLeft).toBe(10_000)
  })

  it('without an opening balance the figure is movement only and incomplete', () => {
    const result = accountCashBalances(
      [{ id: 'CASH', name: 'Cash', type: 'cash' }],
      [txn({ amountLkr: 2_500, netImpactLkr: 2_500 })],
      [],
      '2026-12-19',
    )
    expect(result.total).toBe(2_500)
    expect(result.complete).toBe(false)
    expect(result.accountsWithoutOpening).toBe(1)
    expect(result.rows[0].hasOpeningBalance).toBe(false)
  })
})

describe('moneyOwedSummary (Phase 5)', () => {
  const loan = {
    id: 'L1',
    amountBorrowedLkr: 70_000,
    startDate: '2026-12-01',
    repaymentType: 'flexible' as const,
    interestType: 'none' as const,
    monthlyInstallmentLkr: null,
    dueDayOfMonth: null,
    termMonths: null,
    paidBeforeAppLkr: 0,
    isActive: true,
  }
  const payment = (id: string, principal: number) => ({
    id,
    businessDate: '2026-12-19',
    type: 'expense' as const,
    category: 'Loan',
    amountLkr: principal,
    principalLkr: principal,
    interestLkr: 0,
    loanId: 'L1',
    loanFundedLkr: null,
    fundedByLoanId: null,
  })

  it('loans remaining + driver net with deposit, parts shown', () => {
    const result = moneyOwedSummary({
      loans: [loan],
      transactions: [payment('p1', 5_000), payment('p2', 5_000)],
      today: '2026-12-19',
      driver: {
        netWithDeposit: 14_000,
        depositHeld: 10_000,
        payableOwed: 10_000,
        driverOwesBusiness: 6_000,
      },
    })
    expect(result.loansRemaining).toBe(60_000)
    expect(result.driverNetWithDeposit).toBe(14_000)
    expect(result.total).toBe(74_000)
  })

  it('overpaid loans and a driver who owes the business reduce the total honestly', () => {
    const result = moneyOwedSummary({
      loans: [loan],
      transactions: [payment('p1', 75_000)],
      today: '2026-12-19',
      driver: {
        netWithDeposit: -6_000,
        depositHeld: 0,
        payableOwed: 0,
        driverOwesBusiness: 6_000,
      },
    })
    expect(result.loansRemaining).toBe(0)
    expect(result.loansOverpaid).toBe(5_000)
    expect(result.total).toBe(-6_000)
  })

  it('period profit stays separate from the cash balance', () => {
    const accounts = [
      {
        id: 'CASH',
        name: 'Cash',
        type: 'cash' as const,
        openingBalanceLkr: 100_000,
        openingBalanceDate: '2026-12-01',
      },
    ]
    const txns = [
      {
        ...txn({ amountLkr: 6_000, netImpactLkr: 6_000, cashImpactLkr: 0 }),
        category: 'Vehicle rent',
        principalLkr: null,
        interestLkr: null,
        loanId: null,
      },
    ]
    expect(trueProfit(accounts, txns).businessProfit).toBe(6_000)
    expect(accountCashBalances(accounts, txns, [], '2026-12-19').total).toBe(100_000)
  })

  it('baseline totals are unchanged', () => {
    const rows = [
      txn({ amountLkr: 85_500, netImpactLkr: 85_500 }),
      txn({ amountLkr: 80_000, netImpactLkr: 80_000, accountId: 'LOAN' }),
      txn({ type: 'expense', amountLkr: 137_600, netImpactLkr: -137_600 }),
    ].map((row) => ({ ...row, loanId: null, driverPaidLkr: null, loanFundedLkr: null, fundedByLoanId: null }))
    // Imported loan income has no loanId, so headline baseline is as before.
    expect(summarizeLedger(rows)).toMatchObject({
      income: 165_500,
      expenses: 137_600,
      net: 27_900,
    })
  })
})
