import { round2 } from '@/domain/calc'
import type { Loan, Transaction } from '@/types/models'

/**
 * Phase 8 loan maths. Remaining is always calculated, never stored:
 *   remaining = borrowed − paid before the app − Σ principalLkr of live
 *   transactions linked to the loan
 * so editing or deleting a payment is correct by construction. A linked
 * payment whose principal is unknown (interest not entered yet) contributes
 * 0 and is counted in incompletePayments — never guessed.
 */

type LoanLike = Pick<
  Loan,
  | 'id'
  | 'amountBorrowedLkr'
  | 'startDate'
  | 'repaymentType'
  | 'interestType'
  | 'monthlyInstallmentLkr'
  | 'dueDayOfMonth'
  | 'termMonths'
  | 'paidBeforeAppLkr'
  | 'isActive'
>

/** Old loans have no repaymentType: they are fixed installment loans. */
export function loanRepaymentType(loan: Pick<Loan, 'repaymentType'>) {
  return loan.repaymentType ?? 'fixed'
}

export type LoanPaymentLike = Pick<
  Transaction,
  | 'id'
  | 'businessDate'
  | 'type'
  | 'category'
  | 'amountLkr'
  | 'principalLkr'
  | 'interestLkr'
  | 'loanId'
  | 'loanFundedLkr'
  | 'fundedByLoanId'
> & { deletedAt?: unknown }

/** Money received from the lender (income with loanId = Borrowed, not earned). */
export function loanProceeds<T extends LoanPaymentLike>(loanId: string, transactions: T[]): T[] {
  return transactions
    .filter((txn) => !txn.deletedAt && txn.type === 'income' && txn.loanId === loanId)
    .sort((a, b) => (a.businessDate < b.businessDate ? 1 : -1))
}

/** Live payments linked to a loan, newest first. */
export function loanPayments<T extends LoanPaymentLike>(loanId: string, transactions: T[]): T[] {
  return transactions
    .filter((txn) => !txn.deletedAt && txn.type === 'expense' && txn.loanId === loanId)
    .sort((a, b) =>
      a.businessDate === b.businessDate
        ? b.id.localeCompare(a.id)
        : a.businessDate < b.businessDate
          ? 1
          : -1,
    )
}

function daysInMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
}

function dueDateInMonth(year: number, monthIndex: number, dueDay: number): string {
  const day = Math.min(Math.max(1, dueDay), daysInMonth(year, monthIndex))
  const mm = String(monthIndex + 1).padStart(2, '0')
  const dd = String(day).padStart(2, '0')
  return `${year}-${mm}-${dd}`
}

function addMonths(year: number, monthIndex: number, delta: number): [number, number] {
  const total = year * 12 + monthIndex + delta
  return [Math.floor(total / 12), total % 12]
}

/**
 * Next installment due date. If a payment was already made this calendar
 * month, the next due date is next month's; otherwise it is this month's
 * due date, which may be in the past (overdue — the caller flags it).
 * A loan that starts in the future is first due in its start month.
 */
export function nextDueDate(
  loan: Pick<LoanLike, 'startDate' | 'repaymentType' | 'dueDayOfMonth' | 'isActive'>,
  today: string,
  paymentDates: string[],
): string | null {
  if (!loan.isActive) return null
  // Flexible / one-time loans have no due day; never invent one.
  if (loanRepaymentType(loan) !== 'fixed' || loan.dueDayOfMonth === null) return null
  const dueDay = loan.dueDayOfMonth
  const todayYear = Number(today.slice(0, 4))
  const todayMonth = Number(today.slice(5, 7)) - 1
  const startYear = Number(loan.startDate.slice(0, 4))
  const startMonth = Number(loan.startDate.slice(5, 7)) - 1

  // Future loan: first due date in the start month (or the month after if
  // the due day already passed before the start date).
  if (startYear * 12 + startMonth > todayYear * 12 + todayMonth) {
    const first = dueDateInMonth(startYear, startMonth, dueDay)
    if (first >= loan.startDate) return first
    const [y, m] = addMonths(startYear, startMonth, 1)
    return dueDateInMonth(y, m, dueDay)
  }

  const paidThisMonth = paymentDates.some((date) => date.slice(0, 7) === today.slice(0, 7))
  if (paidThisMonth) {
    const [y, m] = addMonths(todayYear, todayMonth, 1)
    return dueDateInMonth(y, m, dueDay)
  }
  return dueDateInMonth(todayYear, todayMonth, dueDay)
}

export interface LoanProgress {
  borrowed: number
  paidBeforeApp: number
  /** Principal repaid through linked transactions in the app. */
  principalPaid: number
  /** Paid before app + principal paid in app. */
  paid: number
  /** Borrowed − paid. Negative means overpaid. */
  remaining: number
  /** Paid as a percentage of borrowed, clamped 0-100 for the progress bar. */
  progressPct: number
  paymentCount: number
  /** Interest actually paid in linked payments (known splits only). */
  interestPaid: number
  /** Money received from this lender recorded as income with loanId. */
  proceedsReceived: number
  /** Repair/expense parts this lender paid directly to a supplier. */
  fundedDirectly: number
  /** Principal paid beyond the amount borrowed (0 when not overpaid). */
  overpaidBy: number
  /** Linked payments with no principal/interest split entered yet. */
  incompletePayments: number
  /** Installments still to pay; null when the installment amount is unknown. */
  monthsLeft: number | null
  nextDueDate: string | null
  overdue: boolean
}

export function loanProgress(
  loan: LoanLike,
  transactions: LoanPaymentLike[],
  today: string,
): LoanProgress {
  const payments = loanPayments(loan.id, transactions)
  let principalPaid = 0
  let interestPaid = 0
  let incompletePayments = 0
  for (const payment of payments) {
    const principal = payment.principalLkr
    if (typeof principal === 'number' && Number.isFinite(principal) && principal >= 0) {
      principalPaid += principal
    } else {
      incompletePayments += 1
    }
    if (typeof payment.interestLkr === 'number' && Number.isFinite(payment.interestLkr)) {
      interestPaid += payment.interestLkr
    }
  }
  const proceedsReceived = loanProceeds(loan.id, transactions).reduce(
    (sum, txn) => sum + txn.amountLkr,
    0,
  )
  // A loan-funded expense is money the lender paid a supplier directly.
  // It is NOT a repayment and must never reduce remaining (H6).
  const fundedDirectly = transactions
    .filter((txn) => !txn.deletedAt && txn.type === 'expense' && txn.fundedByLoanId === loan.id)
    .reduce((sum, txn) => sum + (txn.loanFundedLkr ?? 0), 0)
  const borrowed = loan.amountBorrowedLkr
  const paidBeforeApp = loan.paidBeforeAppLkr
  const paid = paidBeforeApp + principalPaid
  const remaining = borrowed - paid
  const due =
    remaining > 0
      ? nextDueDate(
          loan,
          today,
          payments.map((payment) => payment.businessDate),
        )
      : null
  return {
    borrowed: round2(borrowed),
    paidBeforeApp: round2(paidBeforeApp),
    principalPaid: round2(principalPaid),
    paid: round2(paid),
    remaining: round2(remaining),
    progressPct:
      borrowed > 0 ? Math.min(100, Math.max(0, round2((paid / borrowed) * 100))) : 0,
    paymentCount: payments.length,
    interestPaid: round2(interestPaid),
    proceedsReceived: round2(proceedsReceived),
    fundedDirectly: round2(fundedDirectly),
    overpaidBy: round2(Math.max(0, -remaining)),
    incompletePayments,
    monthsLeft:
      remaining <= 0
        ? 0
        : loanRepaymentType(loan) === 'fixed' &&
            loan.monthlyInstallmentLkr !== null &&
            loan.monthlyInstallmentLkr > 0
          ? Math.ceil(remaining / loan.monthlyInstallmentLkr)
          : null,
    nextDueDate: due,
    overdue: due !== null && due < today,
  }
}

/* ------------------------------------------- CRUD Phase 5: search/filter */

export type LoanStatusFilter = 'all' | 'active' | 'inactive'

/** Search name/lender/category/notes + active filter. Totals never use this. */
export function filterLoans<T extends Pick<Loan, 'name' | 'lender' | 'category' | 'notes' | 'isActive'>>(
  loans: T[],
  search: string,
  status: LoanStatusFilter,
): T[] {
  const term = search.trim().toLowerCase()
  return loans.filter((loan) => {
    if (status === 'active' && loan.isActive === false) return false
    if (status === 'inactive' && loan.isActive !== false) return false
    if (!term) return true
    return [loan.name, loan.lender, loan.category, loan.notes]
      .some((value) => value?.toLowerCase().includes(term))
  })
}
