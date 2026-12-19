import {
  DEFAULT_REPAYMENT_CATEGORIES,
  type Account,
  type LedgerTotals,
  type Transaction,
  type VehicleLog,
} from '@/types/models'
import { round2 } from '@/domain/calc'
import { normalizeCategory } from '@/domain/normalize'
import { isWithinRange, type DateRange } from '@/lib/dates'
import {
  driverEntryCashEffect,
  type DriverEntryLike,
} from '@/domain/driverAccount'

type TxnLike = Pick<
  Transaction,
  | 'type'
  | 'amountLkr'
  | 'netImpactLkr'
  | 'includeInAccountsLedger'
  | 'loanId'
  | 'cashImpactLkr'
  | 'driverPaidLkr'
  | 'loanFundedLkr'
  | 'fundedByLoanId'
> & { deletedAt?: unknown }

/**
 * Actual business-cash effect of a transaction. Old rows have no
 * cashImpactLkr, so they behave exactly as before (netImpactLkr).
 * A driver-paid repair has cashImpactLkr 0: the expense is real, but no
 * business cash moved. Profit maths always stay on amountLkr.
 */
export function cashEffect(
  txn: Pick<Transaction, 'netImpactLkr' | 'cashImpactLkr'>,
): number {
  return typeof txn.cashImpactLkr === 'number' && Number.isFinite(txn.cashImpactLkr)
    ? txn.cashImpactLkr
    : txn.netImpactLkr
}

/** Loan money received: Borrowed, never earned/headline income. */
export function isLoanProceeds(txn: Pick<Transaction, 'type' | 'loanId'>): boolean {
  return txn.type === 'income' && Boolean(txn.loanId)
}

type LogLike = Pick<
  VehicleLog,
  | 'dayKm'
  | 'petrolSpendLiters'
  | 'driverGrossIncomeLkr'
  | 'fuelCostLkr'
  | 'driverNetRemainLkr'
  | 'vehicleRentLkr'
  | 'status'
>

/**
 * Money totals everywhere count only ledger-included transactions.
 * Pre-ledger vehicle history is visible on the logs screens but never inflates balances.
 */
export function summarizeLedger(transactions: TxnLike[]): LedgerTotals {
  let income = 0
  let expenses = 0
  let count = 0
  for (const txn of transactions) {
    if (txn.deletedAt) continue
    if (!txn.includeInAccountsLedger) continue
    if (!Number.isFinite(txn.amountLkr) || txn.amountLkr <= 0) continue
    if (isLoanProceeds(txn)) continue
    count += 1
    if (txn.type === 'income') income += txn.amountLkr
    else expenses += txn.amountLkr
  }
  return {
    income: round2(income),
    expenses: round2(expenses),
    net: round2(income - expenses),
    count,
  }
}

export interface ProfitSplitTotals {
  /** Operating income: money the business earned (vehicle, cash and unknown accounts). */
  earned: number
  /** All expenses, loan repayments included (see trueProfit for the split). */
  spent: number
  /** Earned − Spent. Borrowed money never inflates this. */
  profit: number
  /** Financing income: money received into loan or investment accounts. */
  borrowed: number
}

/**
 * Splits ledger income into operating vs financing using the type of each
 * transaction's account, so borrowed money is never counted as profit.
 * Same inclusion rules as summarizeLedger (live, ledger-included, positive);
 * that function and the stored data are unchanged. An accountId with no
 * matching account is treated as operating, matching accountSummary's
 * fallback of typing unseen accounts as cash.
 */
export function profitSplit(
  accounts: Pick<Account, 'id' | 'type'>[],
  transactions: (TxnLike & { accountId: string })[],
): ProfitSplitTotals {
  const typeByAccount = new Map(accounts.map((account) => [account.id, account.type]))
  let earned = 0
  let borrowed = 0
  let spent = 0
  for (const txn of transactions) {
    if (txn.deletedAt) continue
    if (!txn.includeInAccountsLedger) continue
    if (!Number.isFinite(txn.amountLkr) || txn.amountLkr <= 0) continue
    if (txn.type === 'expense') {
      spent += txn.amountLkr
      continue
    }
    const accountType = typeByAccount.get(txn.accountId)
    if (isLoanProceeds(txn) || accountType === 'loan' || accountType === 'investment') {
      borrowed += txn.amountLkr
    } else earned += txn.amountLkr
  }
  return {
    earned: round2(earned),
    spent: round2(spent),
    profit: round2(earned - spent),
    borrowed: round2(borrowed),
  }
}

/* ------------------------------------------------------- Phase 7: true profit */

/**
 * The fields true profit needs from an expense. `loanId` arrives in Phase 8;
 * the logic already honours it so a repayment linked to a loan counts as a
 * repayment whatever its category.
 */
export type RepaymentTxnLike = TxnLike & {
  accountId: string
  category: string
  principalLkr?: number | null
  interestLkr?: number | null
  loanId?: string | null
}

/** Clean a stored/edited repayment-category list: normalized, deduped, sorted. */
export function sanitizeRepaymentCategories(values: unknown): string[] {
  if (!Array.isArray(values)) return [...DEFAULT_REPAYMENT_CATEGORIES]
  const set = new Set<string>()
  for (const value of values) {
    const category = normalizeCategory(value)
    if (category) set.add(category)
  }
  return [...set].sort((a, b) => a.localeCompare(b))
}

function repaymentCategorySet(categories: readonly string[]): Set<string> {
  return new Set(
    categories.map((category) => normalizeCategory(category).toLowerCase()).filter(Boolean),
  )
}

/** True when an expense category is configured as a loan/finance repayment. */
export function isRepaymentCategory(
  category: string,
  repaymentCategories: readonly string[] = DEFAULT_REPAYMENT_CATEGORIES,
): boolean {
  return repaymentCategorySet(repaymentCategories).has(
    normalizeCategory(category).toLowerCase(),
  )
}

/**
 * True when an expense is a loan repayment: its category is configured as a
 * repayment category, or (Phase 8) it is linked to a loan.
 */
export function isRepaymentTxn(
  txn: Pick<RepaymentTxnLike, 'type' | 'category' | 'loanId'>,
  repaymentCategories: readonly string[] = DEFAULT_REPAYMENT_CATEGORIES,
): boolean {
  if (txn.type !== 'expense') return false
  if (txn.loanId) return true
  return isRepaymentCategory(txn.category, repaymentCategories)
}

/**
 * A repayment whose interest part is known and usable. Anything else
 * (missing, not a number, outside 0..amount) is "incomplete": the split is
 * never guessed.
 */
export function repaymentInterestLkr(
  txn: Pick<RepaymentTxnLike, 'amountLkr' | 'interestLkr'>,
): number | null {
  const interest = txn.interestLkr
  if (typeof interest !== 'number' || !Number.isFinite(interest)) return null
  if (interest < 0 || interest > txn.amountLkr) return null
  return interest
}

/** A live repayment that still needs its interest amount entered. */
export function isIncompleteRepayment(
  txn: RepaymentTxnLike,
  repaymentCategories: readonly string[] = DEFAULT_REPAYMENT_CATEGORIES,
): boolean {
  if (txn.deletedAt || !txn.includeInAccountsLedger) return false
  if (!Number.isFinite(txn.amountLkr) || txn.amountLkr <= 0) return false
  return isRepaymentTxn(txn, repaymentCategories) && repaymentInterestLkr(txn) === null
}

export interface TrueProfitTotals {
  /** Operating income (same split as profitSplit). */
  earned: number
  /** Financing income: loan/investment accounts, shown separately. */
  borrowed: number
  /** All expenses, repayments included. */
  spent: number
  /** All expenses except loan repayments. */
  runningExpenses: number
  /** Loan repayments (principal + interest together). */
  repayments: number
  /** Known interest part of repayments — the only repayment cost. */
  interest: number
  /** Earned − running expenses − interest. */
  businessProfit: number
  /** Actual business cash in (cashEffect of every row). */
  cashIn: number
  /** Actual business cash out (driver/loan-funded parts excluded). */
  cashOut: number
  /** Cash in − cash out. */
  cashLeft: number
  /** Repayments with no interest entered; business profit is incomplete. */
  incompleteRepayments: number
}

/**
 * Phase 7 true profit. Repaying borrowed money is not a business cost; only
 * the interest is. So Home shows two numbers instead of one profit:
 *   Business profit = Earned − running expenses − interest
 *   Cash left       = all money in − all money out
 * A repayment with no interest entered is excluded from running expenses and
 * counted in incompleteRepayments — its interest is never guessed, so
 * business profit is understated-cost until the owner fills it in. Cash left
 * is always exact. Same inclusion rules as profitSplit.
 */
export function trueProfit(
  accounts: Pick<Account, 'id' | 'type'>[],
  transactions: RepaymentTxnLike[],
  repaymentCategories: readonly string[] = DEFAULT_REPAYMENT_CATEGORIES,
  driverEntries: DriverEntryLike[] = [],
): TrueProfitTotals {
  const typeByAccount = new Map(accounts.map((account) => [account.id, account.type]))
  const repaymentSet = repaymentCategorySet(repaymentCategories)
  let earned = 0
  let borrowed = 0
  let runningExpenses = 0
  let repayments = 0
  let interest = 0
  let incompleteRepayments = 0
  let cashInTotal = 0
  let cashOutTotal = 0

  for (const txn of transactions) {
    if (txn.deletedAt) continue
    if (!txn.includeInAccountsLedger) continue
    if (!Number.isFinite(txn.amountLkr) || txn.amountLkr <= 0) continue
    const cash = cashEffect(txn)
    if (cash >= 0) cashInTotal += cash
    else cashOutTotal += -cash
    if (txn.type === 'income') {
      const accountType = typeByAccount.get(txn.accountId)
      if (isLoanProceeds(txn) || accountType === 'loan' || accountType === 'investment') {
        borrowed += txn.amountLkr
      } else earned += txn.amountLkr
      continue
    }
    const isRepayment =
      Boolean(txn.loanId) ||
      repaymentSet.has(normalizeCategory(txn.category).toLowerCase())
    if (!isRepayment) {
      runningExpenses += txn.amountLkr
      continue
    }
    repayments += txn.amountLkr
    const knownInterest = repaymentInterestLkr(txn)
    if (knownInterest === null) incompleteRepayments += 1
    else interest += knownInterest
  }

  // Phase 3: deposit/settlement cash moves through driver entries directly
  // (no linked transaction), so it joins cash here and never touches profit.
  for (const entry of driverEntries) {
    const cash = driverEntryCashEffect(entry)
    if (cash >= 0) cashInTotal += cash
    else cashOutTotal += -cash
  }

  const spent = runningExpenses + repayments
  const cashIn = cashInTotal
  return {
    earned: round2(earned),
    borrowed: round2(borrowed),
    spent: round2(spent),
    runningExpenses: round2(runningExpenses),
    repayments: round2(repayments),
    interest: round2(interest),
    businessProfit: round2(earned - runningExpenses - interest),
    cashIn: round2(cashIn),
    cashOut: round2(cashOutTotal),
    cashLeft: round2(cashIn - cashOutTotal),
    incompleteRepayments,
  }
}

export interface AccountSummaryRow {
  accountId: string
  name: string
  type: Account['type']
  /** Cash in (kept name for existing screens). */
  income: number
  /** Cash out (kept name for existing screens). */
  expenses: number
  /** Cash net: income − expenses using cashEffect. */
  net: number
  cashIn: number
  cashOut: number
  cashNet: number
  count: number
  incomeSharePct: number
}

/** Per-account income / expense / net / count plus income share of the total. */
export function accountSummary(
  accounts: Pick<Account, 'id' | 'name' | 'type'>[],
  transactions: (TxnLike & { accountId: string })[],
  driverEntries: DriverEntryLike[] = [],
): AccountSummaryRow[] {
  const byAccount = new Map<string, { income: number; expenses: number; count: number }>()
  for (const account of accounts) {
    byAccount.set(account.id, { income: 0, expenses: 0, count: 0 })
  }

  let totalIncome = 0
  let totalExpenses = 0
  for (const txn of transactions) {
    if (txn.deletedAt) continue
    if (!txn.includeInAccountsLedger) continue
    if (!Number.isFinite(txn.amountLkr) || txn.amountLkr <= 0) continue
    const bucket = byAccount.get(txn.accountId) ?? { income: 0, expenses: 0, count: 0 }
    const cash = cashEffect(txn)
    if (cash >= 0) {
      bucket.income += cash
      totalIncome += cash
    } else {
      bucket.expenses += -cash
      totalExpenses += -cash
    }
    bucket.count += 1
    byAccount.set(txn.accountId, bucket)
  }

  for (const entry of driverEntries) {
    if (entry.deletedAt || !entry.accountId) continue
    const cash = driverEntryCashEffect(entry)
    if (cash === 0) continue
    const bucket = byAccount.get(entry.accountId) ?? { income: 0, expenses: 0, count: 0 }
    if (cash > 0) {
      bucket.income += cash
      totalIncome += cash
    } else {
      bucket.expenses += -cash
      totalExpenses += -cash
    }
    bucket.count += 1
    byAccount.set(entry.accountId, bucket)
  }

  const rows: AccountSummaryRow[] = []
  const seenAccounts = new Set<string>()
  for (const account of accounts) {
    seenAccounts.add(account.id)
    const bucket = byAccount.get(account.id) ?? { income: 0, expenses: 0, count: 0 }
    const income = round2(bucket.income)
    const expenses = round2(bucket.expenses)
    rows.push({
      accountId: account.id,
      name: account.name,
      type: account.type,
      income,
      expenses,
      net: round2(income - expenses),
      cashIn: income,
      cashOut: expenses,
      cashNet: round2(income - expenses),
      count: bucket.count,
      incomeSharePct: totalIncome > 0 ? round2((bucket.income / totalIncome) * 100) : 0,
    })
  }

  for (const [accountId, bucket] of byAccount.entries()) {
    if (seenAccounts.has(accountId)) continue
    const income = round2(bucket.income)
    const expenses = round2(bucket.expenses)
    rows.push({
      accountId,
      name: accountId,
      type: 'cash',
      income,
      expenses,
      net: round2(income - expenses),
      cashIn: income,
      cashOut: expenses,
      cashNet: round2(income - expenses),
      count: bucket.count,
      incomeSharePct: totalIncome > 0 ? round2((bucket.income / totalIncome) * 100) : 0,
    })
  }

  const totalRow: AccountSummaryRow = {
    accountId: '__total__',
    name: 'Total',
    type: 'cash',
    income: round2(totalIncome),
    expenses: round2(totalExpenses),
    net: round2(totalIncome - totalExpenses),
    cashIn: round2(totalIncome),
    cashOut: round2(totalExpenses),
    cashNet: round2(totalIncome - totalExpenses),
    count: rows.reduce((s, r) => s + r.count, 0),
    incomeSharePct: rows.some((r) => r.income > 0) ? 100 : 0,
  }

  return [...rows, totalRow]
}

export interface VehicleTotals {
  daysRecorded: number
  daysWorked: number
  distanceKm: number
  petrolLiters: number
  driverIncome: number
  fuelCost: number
  driverRemain: number
  vehicleRent: number
}

/** Vehicle/driver history includes every log, regardless of the ledger cutoff. */
export function vehicleTotals(logs: LogLike[]): VehicleTotals {
  let daysWorked = 0
  let distanceKm = 0
  let petrolLiters = 0
  let driverIncome = 0
  let fuelCost = 0
  let driverRemain = 0
  let vehicleRent = 0

  for (const log of logs) {
    if (log.status === 'received' || log.status === 'pending') daysWorked += 1
    if (log.dayKm !== null) distanceKm += log.dayKm
    if (log.petrolSpendLiters !== null) petrolLiters += log.petrolSpendLiters
    if (log.driverGrossIncomeLkr !== null) driverIncome += log.driverGrossIncomeLkr
    if (log.fuelCostLkr !== null) fuelCost += log.fuelCostLkr
    if (log.driverNetRemainLkr !== null) driverRemain += log.driverNetRemainLkr
    vehicleRent += log.vehicleRentLkr
  }

  return {
    daysRecorded: logs.length,
    daysWorked,
    distanceKm: round2(distanceKm),
    petrolLiters: round2(petrolLiters),
    driverIncome: round2(driverIncome),
    fuelCost: round2(fuelCost),
    driverRemain: round2(driverRemain),
    vehicleRent: round2(vehicleRent),
  }
}

export interface DailyPoint {
  date: string
  income: number
  expenses: number
  distanceKm: number
  petrolLiters: number
  driverIncome: number
  fuelCost: number
  driverRemain: number
}

/** One row per business date, for the dashboard trend and grouped bars. */
export function dailySeries(
  logs: (LogLike & { businessDate: string })[],
  transactions: (TxnLike & { businessDate: string })[],
  range: DateRange,
): DailyPoint[] {
  const map = new Map<string, DailyPoint>()
  const get = (date: string): DailyPoint => {
    let point = map.get(date)
    if (!point) {
      point = {
        date,
        income: 0,
        expenses: 0,
        distanceKm: 0,
        petrolLiters: 0,
        driverIncome: 0,
        fuelCost: 0,
        driverRemain: 0,
      }
      map.set(date, point)
    }
    return point
  }

  for (const txn of transactions) {
    if (txn.deletedAt || !txn.includeInAccountsLedger) continue
    if (!isWithinRange(txn.businessDate, range)) continue
    if (!Number.isFinite(txn.amountLkr)) continue
    if (isLoanProceeds(txn)) continue
    const point = get(txn.businessDate)
    if (txn.type === 'income') point.income += txn.amountLkr
    else point.expenses += txn.amountLkr
  }

  for (const log of logs) {
    if (!isWithinRange(log.businessDate, range)) continue
    const point = get(log.businessDate)
    if (log.dayKm !== null) point.distanceKm += log.dayKm
    if (log.petrolSpendLiters !== null) point.petrolLiters += log.petrolSpendLiters
    if (log.driverGrossIncomeLkr !== null) point.driverIncome += log.driverGrossIncomeLkr
    if (log.fuelCostLkr !== null) point.fuelCost += log.fuelCostLkr
    if (log.driverNetRemainLkr !== null) point.driverRemain += log.driverNetRemainLkr
  }

  return [...map.values()]
    .map((point) => ({
      ...point,
      income: round2(point.income),
      expenses: round2(point.expenses),
      distanceKm: round2(point.distanceKm),
      petrolLiters: round2(point.petrolLiters),
      driverIncome: round2(point.driverIncome),
      fuelCost: round2(point.fuelCost),
      driverRemain: round2(point.driverRemain),
    }))
    .sort((a, b) => (a.date < b.date ? -1 : 1))
}

export interface CategoryTotal {
  category: string
  total: number
  count: number
  /** Share of the period total for this type, 0-100. */
  sharePct: number
}

/**
 * Totals by category for one transaction type, largest first.
 * Same inclusion rules as summarizeLedger (live, ledger-included, positive),
 * so the breakdown always adds up to the page total.
 */
export function categoryTotals(
  transactions: (TxnLike & { category: string })[],
  type: Transaction['type'],
): CategoryTotal[] {
  const map = new Map<string, { total: number; count: number }>()
  let grandTotal = 0
  for (const txn of transactions) {
    if (txn.deletedAt || !txn.includeInAccountsLedger) continue
    if (txn.type !== type) continue
    if (isLoanProceeds(txn)) continue
    if (!Number.isFinite(txn.amountLkr) || txn.amountLkr <= 0) continue
    const category = txn.category?.trim() ? txn.category : '—'
    const bucket = map.get(category) ?? { total: 0, count: 0 }
    bucket.total += txn.amountLkr
    bucket.count += 1
    map.set(category, bucket)
    grandTotal += txn.amountLkr
  }
  return [...map.entries()]
    .map(([category, bucket]) => ({
      category,
      total: round2(bucket.total),
      count: bucket.count,
      sharePct: grandTotal > 0 ? round2((bucket.total / grandTotal) * 100) : 0,
    }))
    .sort((a, b) => b.total - a.total || a.category.localeCompare(b.category))
}

export interface OtherIncomeSplit {
  /** All other income in the period (operating + borrowed + investment). */
  total: number
  /** Money the business actually earned outside daily rent. */
  operating: number
  /** Money received into loan accounts. */
  borrowed: number
  /** Money received into investment accounts. */
  investment: number
  count: number
}

/**
 * Splits Other Income into operating vs borrowed vs investment using the
 * account type. Rent transactions linked to a vehicle log are excluded —
 * they belong to Daily Income. Same inclusion rules as summarizeLedger;
 * an unknown account counts as operating, matching profitSplit.
 */
export function otherIncomeSplit(
  accounts: Pick<Account, 'id' | 'type'>[],
  transactions: (TxnLike & { accountId: string; linkedVehicleLogId?: string | null })[],
): OtherIncomeSplit {
  const typeByAccount = new Map(accounts.map((account) => [account.id, account.type]))
  let operating = 0
  let borrowed = 0
  let investment = 0
  let count = 0
  for (const txn of transactions) {
    if (txn.deletedAt || !txn.includeInAccountsLedger) continue
    if (txn.type !== 'income') continue
    if (txn.linkedVehicleLogId) continue
    if (!Number.isFinite(txn.amountLkr) || txn.amountLkr <= 0) continue
    count += 1
    const accountType = typeByAccount.get(txn.accountId)
    if (isLoanProceeds(txn) || accountType === 'loan') borrowed += txn.amountLkr
    else if (accountType === 'investment') investment += txn.amountLkr
    else operating += txn.amountLkr
  }
  return {
    total: round2(operating + borrowed + investment),
    operating: round2(operating),
    borrowed: round2(borrowed),
    investment: round2(investment),
    count,
  }
}

/** Expense breakdown by category, largest first. */
export function expenseByCategory(
  transactions: (TxnLike & { category: string })[],
): { category: string; amount: number }[] {
  const map = new Map<string, number>()
  for (const txn of transactions) {
    if (txn.deletedAt || !txn.includeInAccountsLedger) continue
    if (txn.type !== 'expense') continue
    if (!Number.isFinite(txn.amountLkr)) continue
    map.set(txn.category, (map.get(txn.category) ?? 0) + txn.amountLkr)
  }
  return [...map.entries()]
    .map(([category, amount]) => ({ category, amount: round2(amount) }))
    .sort((a, b) => b.amount - a.amount)
}
