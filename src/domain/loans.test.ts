import { describe, expect, it } from 'vitest'
import { filterLoans, loanPayments, loanProgress, nextDueDate } from '@/domain/loans'
import type { Loan, Transaction } from '@/types/models'

function loan(partial: Partial<Loan> = {}): Loan {
  return {
    id: 'loan-1',
    name: 'Vehicle finance',
    lender: 'LOLC',
    amountBorrowedLkr: 1_000_000,
    startDate: '2026-01-15',
    monthlyInstallmentLkr: 45_000,
    dueDayOfMonth: 15,
    termMonths: 36,
    paidBeforeAppLkr: 100_000,
    category: 'Finance Lolc',
    notes: '',
    isActive: true,
    createdAt: null,
    updatedAt: null,
    createdBy: 'admin',
    deletedAt: null,
    ...partial,
  }
}

function payment(partial: Partial<Transaction> = {}): Transaction {
  return {
    id: 'p1',
    businessDate: '2026-12-15',
    accountId: 'KE0595',
    type: 'expense',
    category: 'Finance Lolc',
    amountLkr: 45_000,
    netImpactLkr: -45_000,
    principalLkr: 35_000,
    interestLkr: 10_000,
    loanId: 'loan-1',
    notes: '',
    proofUrl: null,
    proofStoragePath: null,
    includeInAccountsLedger: true,
    linkedVehicleLogId: null,
    source: 'app',
    importRef: null,
    createdAt: null,
    updatedAt: null,
    createdBy: 'admin',
    deletedAt: null,
    ...partial,
  }
}

const TODAY = '2026-12-17'

describe('loanProgress (Phase 8)', () => {
  it('remaining = borrowed − paid before app − sum of linked principal', () => {
    const rows = [
      payment({ id: 'p1', businessDate: '2026-11-15' }),
      payment({ id: 'p2', businessDate: '2026-12-15' }),
      // Not linked to this loan, and an income row: both ignored.
      payment({ id: 'p3', loanId: 'other-loan' }),
      payment({ id: 'p4', type: 'income', netImpactLkr: 45_000 }),
    ]
    const progress = loanProgress(loan(), rows, TODAY)
    expect(progress.principalPaid).toBe(70_000)
    expect(progress.paid).toBe(170_000)
    expect(progress.remaining).toBe(830_000)
    expect(progress.progressPct).toBe(17)
    expect(progress.paymentCount).toBe(2)
    expect(progress.incompletePayments).toBe(0)
    // ceil(830,000 / 45,000) = 19 installments still to pay.
    expect(progress.monthsLeft).toBe(19)
  })

  it('editing or deleting a payment stays correct by construction', () => {
    const before = loanProgress(loan(), [payment()], TODAY)
    expect(before.remaining).toBe(865_000)

    const edited = loanProgress(
      loan(),
      [payment({ amountLkr: 50_000, principalLkr: 40_000, interestLkr: 10_000 })],
      TODAY,
    )
    expect(edited.remaining).toBe(860_000)

    const deleted = loanProgress(
      loan(),
      [payment({ deletedAt: {} as Transaction['deletedAt'] })],
      TODAY,
    )
    expect(deleted.remaining).toBe(900_000)
    expect(deleted.paymentCount).toBe(0)
  })

  it('a linked payment with unknown interest contributes no principal and is flagged', () => {
    const rows = [payment({ principalLkr: null, interestLkr: null })]
    const progress = loanProgress(loan(), rows, TODAY)
    expect(progress.principalPaid).toBe(0)
    expect(progress.remaining).toBe(900_000)
    expect(progress.incompletePayments).toBe(1)
  })

  it('pre-ledger linked payments still count toward remaining (spec: live linked)', () => {
    const rows = [payment({ includeInAccountsLedger: false })]
    expect(loanProgress(loan(), rows, TODAY).remaining).toBe(865_000)
  })

  it('paid off loan: remaining 0, no months left, no next due date', () => {
    const progress = loanProgress(
      loan({ amountBorrowedLkr: 135_000 }),
      [payment()],
      TODAY,
    )
    expect(progress.remaining).toBe(0)
    expect(progress.progressPct).toBe(100)
    expect(progress.monthsLeft).toBe(0)
    expect(progress.nextDueDate).toBeNull()
    expect(progress.overdue).toBe(false)
  })

  it('overpayment shows negative remaining and clamps progress to 100', () => {
    const progress = loanProgress(
      loan({ amountBorrowedLkr: 120_000 }),
      [payment()],
      TODAY,
    )
    expect(progress.remaining).toBe(-15_000)
    expect(progress.progressPct).toBe(100)
  })

  it('months left is unknown when the installment amount is not entered', () => {
    const progress = loanProgress(loan({ monthlyInstallmentLkr: 0 }), [], TODAY)
    expect(progress.monthsLeft).toBeNull()
  })

  it('loanPayments returns live linked payments newest first', () => {
    const rows = [
      payment({ id: 'old', businessDate: '2026-10-15' }),
      payment({ id: 'new', businessDate: '2026-12-15' }),
      payment({ id: 'gone', businessDate: '2026-12-16', deletedAt: {} as Transaction['deletedAt'] }),
    ]
    expect(loanPayments('loan-1', rows).map((row) => row.id)).toEqual(['new', 'old'])
  })
})

describe('nextDueDate', () => {
  it('due later this month when the due day has not passed', () => {
    expect(nextDueDate(loan(), '2026-12-10', [])).toBe('2026-12-15')
  })

  it('due date in the past (overdue) when the due day passed with no payment', () => {
    const progress = loanProgress(loan(), [], TODAY)
    expect(progress.nextDueDate).toBe('2026-12-15')
    expect(progress.overdue).toBe(true)
  })

  it('payment this month moves the next due date to next month', () => {
    expect(nextDueDate(loan(), TODAY, ['2026-12-15'])).toBe('2027-01-15')
    const progress = loanProgress(loan(), [payment()], TODAY)
    expect(progress.nextDueDate).toBe('2027-01-15')
    expect(progress.overdue).toBe(false)
  })

  it('due day 31 clamps to the last day of a short month', () => {
    expect(nextDueDate(loan({ dueDayOfMonth: 31 }), '2027-02-10', [])).toBe('2027-02-28')
    expect(nextDueDate(loan({ dueDayOfMonth: 31 }), '2026-12-10', [])).toBe('2026-12-31')
  })

  it('inactive loan has no next due date', () => {
    expect(nextDueDate(loan({ isActive: false }), TODAY, [])).toBeNull()
  })

  it('future loan is first due in its start month', () => {
    const future = loan({ startDate: '2027-02-01', dueDayOfMonth: 15 })
    expect(nextDueDate(future, TODAY, [])).toBe('2027-02-15')
    const afterDueDay = loan({ startDate: '2027-02-20', dueDayOfMonth: 15 })
    expect(nextDueDate(afterDueDay, TODAY, [])).toBe('2027-03-15')
  })
})


describe('flexible loans (Phase 4)', () => {
  const flexible = (partial: Partial<Loan> = {}) =>
    loan({
      amountBorrowedLkr: 70_000,
      paidBeforeAppLkr: 0,
      repaymentType: 'flexible',
      interestType: 'none',
      monthlyInstallmentLkr: null,
      dueDayOfMonth: null,
      termMonths: null,
      ...partial,
    })
  const pay = (id: string, amount: number, interest = 0) =>
    payment({
      id,
      amountLkr: amount,
      netImpactLkr: -amount,
      principalLkr: amount - interest,
      interestLkr: interest,
    })

  it('no-interest flexible loan 70,000 repaid 5,000 + 5,000 leaves 60,000, no due date', () => {
    const progress = loanProgress(flexible(), [pay('a', 5000), pay('b', 5000)], TODAY)
    expect(progress.remaining).toBe(60_000)
    expect(progress.interestPaid).toBe(0)
    expect(progress.nextDueDate).toBeNull()
    expect(progress.monthsLeft).toBeNull()
    expect(progress.overdue).toBe(false)
  })

  it('interest payment 12,000 with interest 2,000: principal 10,000, interest paid 2,000', () => {
    const progress = loanProgress(
      flexible({ interestType: 'per_payment' }),
      [pay('a', 12_000, 2000)],
      TODAY,
    )
    expect(progress.principalPaid).toBe(10_000)
    expect(progress.interestPaid).toBe(2000)
    expect(progress.remaining).toBe(60_000)
  })

  it('one-time loan settles in one payment and overpayment is exposed', () => {
    const once = flexible({ repaymentType: 'one_time' })
    expect(loanProgress(once, [pay('a', 70_000)], TODAY).remaining).toBe(0)
    const over = loanProgress(once, [pay('a', 75_000)], TODAY)
    expect(over.remaining).toBe(-5000)
    expect(over.overpaidBy).toBe(5000)
  })

  it('split repair: loan-funded 70,000 is not a repayment; remaining stays 70,000', () => {
    const repair = payment({
      id: 'repair',
      category: 'Maintenance',
      amountLkr: 80_000,
      netImpactLkr: -80_000,
      principalLkr: null,
      interestLkr: null,
      loanId: null,
      driverPaidLkr: 10_000,
      loanFundedLkr: 70_000,
      fundedByLoanId: 'loan-1',
      cashImpactLkr: 0,
    })
    const progress = loanProgress(flexible(), [repair], TODAY)
    expect(progress.remaining).toBe(70_000)
    expect(progress.fundedDirectly).toBe(70_000)
    expect(progress.paymentCount).toBe(0)
  })

  it('money received (income with loanId) is proceeds, not a payment', () => {
    const received = payment({
      id: 'recv',
      type: 'income',
      category: 'LOAN',
      amountLkr: 70_000,
      netImpactLkr: 70_000,
      principalLkr: null,
      interestLkr: null,
    })
    const progress = loanProgress(flexible(), [received], TODAY)
    expect(progress.proceedsReceived).toBe(70_000)
    expect(progress.remaining).toBe(70_000)
    expect(progress.paymentCount).toBe(0)
  })

  it('old fixed loan without repaymentType keeps due date and months left', () => {
    const progress = loanProgress(loan(), [], TODAY)
    expect(progress.nextDueDate).toBe('2026-12-15')
    expect(progress.monthsLeft).toBe(20)
  })
})

describe('filterLoans (CRUD Phase 5 search/filter)', () => {
  const loans = [
    loan({ id: 'a', name: 'Vehicle finance', lender: 'LOLC', isActive: true }),
    loan({ id: 'b', name: 'Garage loan', lender: 'Bank', category: 'Garage', notes: 'roof repair', isActive: false }),
  ]
  it('searches name, lender and notes case-insensitively', () => {
    expect(filterLoans(loans, 'lolc', 'all').map((l) => l.id)).toEqual(['a'])
    expect(filterLoans(loans, 'ROOF', 'all').map((l) => l.id)).toEqual(['b'])
    expect(filterLoans(loans, '', 'all')).toHaveLength(2)
    expect(filterLoans(loans, 'zzz', 'all')).toEqual([])
  })
  it('filters by active status', () => {
    expect(filterLoans(loans, '', 'active').map((l) => l.id)).toEqual(['a'])
    expect(filterLoans(loans, '', 'inactive').map((l) => l.id)).toEqual(['b'])
  })
})
