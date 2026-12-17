import type {
  Account,
  LedgerTotals,
  Transaction,
  VehicleLog,
} from '@/types/models'
import { round2 } from '@/domain/calc'
import { isWithinRange, type DateRange } from '@/lib/dates'

type TxnLike = Pick<
  Transaction,
  'type' | 'amountLkr' | 'netImpactLkr' | 'includeInAccountsLedger'
> & { deletedAt?: unknown }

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
  /** All expenses. Phase 7 later splits loan repayments into principal vs interest. */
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
    if (accountType === 'loan' || accountType === 'investment') borrowed += txn.amountLkr
    else earned += txn.amountLkr
  }
  return {
    earned: round2(earned),
    spent: round2(spent),
    profit: round2(earned - spent),
    borrowed: round2(borrowed),
  }
}

export interface AccountSummaryRow {
  accountId: string
  name: string
  type: Account['type']
  income: number
  expenses: number
  net: number
  count: number
  incomeSharePct: number
}

/** Per-account income / expense / net / count plus income share of the total. */
export function accountSummary(
  accounts: Pick<Account, 'id' | 'name' | 'type'>[],
  transactions: (TxnLike & { accountId: string })[],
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
    if (txn.type === 'income') {
      bucket.income += txn.amountLkr
      totalIncome += txn.amountLkr
    } else {
      bucket.expenses += txn.amountLkr
      totalExpenses += txn.amountLkr
    }
    bucket.count += 1
    byAccount.set(txn.accountId, bucket)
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
    if (accountType === 'loan') borrowed += txn.amountLkr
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
