import { round2 } from '@/domain/calc'
import { addDays } from '@/lib/dates'
import { driverEntryCashEffect, type DriverEntryLike } from '@/domain/driverAccount'
import { cashEffect } from '@/domain/ledger'
import { loanProgress, type LoanPaymentLike } from '@/domain/loans'
import type { Account, Loan, Transaction } from '@/types/models'

/**
 * Phase 5 pure balances. Cash balance, business profit and money owed are
 * three separate numbers and are never derived from each other:
 * - cash balance = opening balance + actual cash movement since that date
 * - money owed = loans remaining + driver net (deposit included)
 * Profit stays in trueProfit() for the selected period.
 */

export type BalanceTxnLike = Pick<
  Transaction,
  | 'accountId'
  | 'businessDate'
  | 'type'
  | 'amountLkr'
  | 'netImpactLkr'
  | 'cashImpactLkr'
  | 'includeInAccountsLedger'
> & { deletedAt?: unknown }

export type BalanceAccountLike = Pick<
  Account,
  'id' | 'name' | 'type' | 'openingBalanceLkr' | 'openingBalanceDate' | 'isMain'
>

export interface AccountCashBalance {
  accountId: string
  name: string
  type: Account['type']
  isMain: boolean
  /** False when no opening balance was entered: balance is movement only. */
  hasOpeningBalance: boolean
  openingBalance: number
  openingBalanceDate: string | null
  /** Cash movement counted on top of the opening balance. */
  cashMovement: number
  balance: number
  /**
   * Ledger records in the 30 days before the opening date: visible in the
   * Ledger but NOT counted in this balance (opening balance is the real
   * balance at the start of that date). Surfaced so a backdated expense
   * just before the opening date does not silently "not deduct".
   */
  excludedRecentCount: number
  excludedRecentNet: number
  /** ALL ledger records before the opening date (not limited to 30 days). */
  excludedBeforeCount: number
  excludedBeforeNet: number
  earliestExcludedDate: string | null
  /** Future-dated ledger records: in the Ledger, not yet in the balance. */
  excludedFutureCount: number
  excludedFutureNet: number
}

export interface CashBalanceSummary {
  rows: AccountCashBalance[]
  total: number
  /** True only when every listed account has an opening balance. */
  complete: boolean
  accountsWithoutOpening: number
  /** Recent records excluded only because they predate an opening date. */
  excludedRecentCount: number
  excludedRecentNet: number
  excludedBeforeCount: number
  excludedBeforeNet: number
  earliestExcludedDate: string | null
  excludedFutureCount: number
  excludedFutureNet: number
}

/**
 * Opening balance semantics: the real balance at the START of
 * openingBalanceDate, before that day's records. Cash movement from that
 * date (inclusive) to asOfDate (inclusive) is added. Without an opening
 * balance, all ledger cash movement up to asOfDate is shown and flagged
 * incomplete — it must be labelled movement, never a bank balance.
 * Pre-ledger rows and soft-deleted rows never count.
 */
export function accountCashBalances(
  accounts: BalanceAccountLike[],
  transactions: BalanceTxnLike[],
  driverEntries: DriverEntryLike[] = [],
  asOfDate?: string,
): CashBalanceSummary {
  const byId = new Map<string, AccountCashBalance>()
  const ensure = (account: BalanceAccountLike): AccountCashBalance => {
    let row = byId.get(account.id)
    if (!row) {
      const hasOpening =
        typeof account.openingBalanceLkr === 'number' &&
        Number.isFinite(account.openingBalanceLkr) &&
        typeof account.openingBalanceDate === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(account.openingBalanceDate)
      row = {
        accountId: account.id,
        name: account.name,
        type: account.type,
        isMain: account.isMain === true,
        hasOpeningBalance: hasOpening,
        openingBalance: hasOpening ? round2(account.openingBalanceLkr ?? 0) : 0,
        openingBalanceDate: hasOpening ? (account.openingBalanceDate ?? null) : null,
        cashMovement: 0,
        balance: 0,
        excludedRecentCount: 0,
        excludedRecentNet: 0,
        excludedBeforeCount: 0,
        excludedBeforeNet: 0,
        earliestExcludedDate: null,
        excludedFutureCount: 0,
        excludedFutureNet: 0,
      }
      byId.set(account.id, row)
    }
    return row
  }
  for (const account of accounts) ensure(account)

  const counts = (
    accountId: string,
    businessDate: string | undefined,
    cash: number,
  ): boolean => {
    if (!businessDate) return false
    const row = byId.get(accountId)
    if (asOfDate && businessDate > asOfDate) {
      if (row && cash !== 0) {
        row.excludedFutureCount += 1
        row.excludedFutureNet += cash
      }
      return false
    }
    if (row?.openingBalanceDate && businessDate < row.openingBalanceDate) {
      if (cash !== 0) {
        row.excludedBeforeCount += 1
        row.excludedBeforeNet += cash
        if (!row.earliestExcludedDate || businessDate < row.earliestExcludedDate) {
          row.earliestExcludedDate = businessDate
        }
        if (businessDate >= addDays(row.openingBalanceDate, -30)) {
          row.excludedRecentCount += 1
          row.excludedRecentNet += cash
        }
      }
      return false
    }
    return true
  }

  for (const txn of transactions) {
    if (txn.deletedAt || !txn.includeInAccountsLedger) continue
    if (!Number.isFinite(txn.amountLkr) || txn.amountLkr <= 0) continue
    if (!byId.has(txn.accountId)) {
      ensure({ id: txn.accountId, name: txn.accountId, type: 'cash' })
    }
    const cash = cashEffect(txn)
    if (!counts(txn.accountId, txn.businessDate, cash)) continue
    const row = byId.get(txn.accountId)
    if (row) row.cashMovement += cash
  }

  for (const entry of driverEntries) {
    if (entry.deletedAt || !entry.accountId) continue
    const cash = driverEntryCashEffect(entry)
    if (cash === 0) continue
    if (!byId.has(entry.accountId)) {
      ensure({ id: entry.accountId, name: entry.accountId, type: 'cash' })
    }
    if (!counts(entry.accountId, entry.businessDate, cash)) continue
    const row = byId.get(entry.accountId)
    if (row) row.cashMovement += cash
  }

  const rows = [...byId.values()].map((row) => ({
    ...row,
    cashMovement: round2(row.cashMovement),
    balance: round2(row.openingBalance + row.cashMovement),
    excludedRecentNet: round2(row.excludedRecentNet),
    excludedBeforeNet: round2(row.excludedBeforeNet),
    excludedFutureNet: round2(row.excludedFutureNet),
  }))
  const accountsWithoutOpening = rows.filter((row) => !row.hasOpeningBalance).length
  const earliestDates = rows
    .map((r) => r.earliestExcludedDate)
    .filter((d): d is string => d !== null)
    .sort()
  return {
    rows,
    total: round2(rows.reduce((sum, row) => sum + row.balance, 0)),
    complete: rows.length > 0 && accountsWithoutOpening === 0,
    accountsWithoutOpening,
    excludedRecentCount: rows.reduce((sum, row) => sum + row.excludedRecentCount, 0),
    excludedRecentNet: round2(rows.reduce((sum, row) => sum + row.excludedRecentNet, 0)),
    excludedBeforeCount: rows.reduce((sum, row) => sum + row.excludedBeforeCount, 0),
    excludedBeforeNet: round2(rows.reduce((sum, row) => sum + row.excludedBeforeNet, 0)),
    earliestExcludedDate: earliestDates[0] ?? null,
    excludedFutureCount: rows.reduce((sum, row) => sum + row.excludedFutureCount, 0),
    excludedFutureNet: round2(rows.reduce((sum, row) => sum + row.excludedFutureNet, 0)),
  }
}

export function mainAccountBalance(summary: CashBalanceSummary): AccountCashBalance | null {
  return summary.rows.find((row) => row.isMain) ?? null
}

export interface MoneyOwedSummary {
  /** Sum of positive remaining amounts on active loans. */
  loansRemaining: number
  /** Principal overpaid on active loans (shown, never netted silently). */
  loansOverpaid: number
  /** Driver net including deposit held; negative = driver owes business. */
  driverNetWithDeposit: number
  depositHeld: number
  /** Repair/opening money owed to the driver, deposit excluded. */
  driverPayableOwed: number
  driverOwesBusiness: number
  /** loansRemaining + driverNetWithDeposit. */
  total: number
}

type MoneyOwedLoanLike = Pick<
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

export function moneyOwedSummary(input: {
  loans: MoneyOwedLoanLike[]
  transactions: LoanPaymentLike[]
  today: string
  driver: {
    netWithDeposit: number
    depositHeld: number
    payableOwed: number
    driverOwesBusiness: number
  }
}): MoneyOwedSummary {
  let loansRemaining = 0
  let loansOverpaid = 0
  for (const loan of input.loans) {
    if (loan.isActive === false) continue
    const progress = loanProgress(loan, input.transactions, input.today)
    if (progress.remaining > 0) loansRemaining += progress.remaining
    else loansOverpaid += progress.overpaidBy
  }
  const driverNetWithDeposit = round2(input.driver.netWithDeposit)
  return {
    loansRemaining: round2(loansRemaining),
    loansOverpaid: round2(loansOverpaid),
    driverNetWithDeposit,
    depositHeld: round2(input.driver.depositHeld),
    driverPayableOwed: round2(input.driver.payableOwed),
    driverOwesBusiness: round2(input.driver.driverOwesBusiness),
    total: round2(loansRemaining + driverNetWithDeposit),
  }
}
