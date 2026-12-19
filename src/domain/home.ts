import { round2 } from '@/domain/calc'
import { missingDays } from '@/domain/dailyIncome'
import { enumerateDates, isWithinRange, type DateRange } from '@/lib/dates'
import type { Account, Transaction, VehicleLog } from '@/types/models'

/**
 * Home page derivations (Phase 5, spec 5.1). Pure functions over records the
 * page already loads; no new collection and no stored data changes.
 */

type TxnLike = Pick<
  Transaction,
  | 'id'
  | 'businessDate'
  | 'accountId'
  | 'type'
  | 'category'
  | 'amountLkr'
  | 'includeInAccountsLedger'
  | 'linkedVehicleLogId'
  | 'proofUrl'
  | 'loanId'
> & { deletedAt?: unknown }

type LogLike = Pick<
  VehicleLog,
  'id' | 'businessDate' | 'vehicleId' | 'status' | 'vehicleRentLkr' | 'proofUrl'
> & { deletedAt?: unknown }

export interface NeedsAttention {
  /** Days this month (up to today) with no log, across active vehicles. */
  missingThisMonth: number
  /** Days in the selected period whose rent is still pending. */
  pendingDays: number
  /**
   * Entries in the selected period without proof: daily logs without a proof
   * link, plus transactions that are not linked to a log (a linked rent
   * transaction's proof lives on its log, so it is never double-counted).
   */
  withoutProof: number
  withoutProofLogs: number
  withoutProofTxns: number
  total: number
}

export function needsAttention(input: {
  /** Logs in the selected period. */
  logs: LogLike[]
  /** Logs in the current month (for the not-entered line). */
  currentMonthLogs: LogLike[]
  /** Ledger transactions in the selected period. */
  transactions: TxnLike[]
  activeVehicleIds: string[]
  currentMonthRange: DateRange
  today: string
}): NeedsAttention {
  const missingThisMonth = missingDays(
    input.currentMonthRange,
    input.today,
    input.currentMonthLogs,
    input.activeVehicleIds,
  ).length
  const pendingDays = input.logs.filter(
    (log) => !log.deletedAt && log.status === 'pending',
  ).length
  const withoutProofLogs = input.logs.filter((log) => !log.deletedAt && !log.proofUrl).length
  const withoutProofTxns = input.transactions.filter(
    (txn) =>
      !txn.deletedAt &&
      txn.includeInAccountsLedger &&
      !txn.linkedVehicleLogId &&
      !txn.proofUrl,
  ).length
  const withoutProof = withoutProofLogs + withoutProofTxns
  return {
    missingThisMonth,
    pendingDays,
    withoutProof,
    withoutProofLogs,
    withoutProofTxns,
    total: missingThisMonth + pendingDays + withoutProof,
  }
}

export interface EarnedSpentPoint {
  date: string
  earned: number
  spent: number
}

/**
 * Earned (operating income only, same split as profitSplit) vs spent per day.
 * A bounded range up to 92 days is zero-filled so quiet days show as gaps in
 * the month, not as missing points; All Time lists only days with money.
 */
export function earnedSpentSeries(
  accounts: Pick<Account, 'id' | 'type'>[],
  transactions: TxnLike[],
  range: DateRange,
): EarnedSpentPoint[] {
  const typeByAccount = new Map(accounts.map((account) => [account.id, account.type]))
  const map = new Map<string, EarnedSpentPoint>()
  const get = (date: string): EarnedSpentPoint => {
    let point = map.get(date)
    if (!point) {
      point = { date, earned: 0, spent: 0 }
      map.set(date, point)
    }
    return point
  }

  if (range.from && range.to) {
    const dates = enumerateDates(range.from, range.to)
    if (dates.length > 0 && dates.length <= 92) {
      for (const date of dates) get(date)
    }
  }

  for (const txn of transactions) {
    if (txn.deletedAt || !txn.includeInAccountsLedger) continue
    if (!isWithinRange(txn.businessDate, range)) continue
    if (!Number.isFinite(txn.amountLkr) || txn.amountLkr <= 0) continue
    if (txn.type === 'expense') {
      get(txn.businessDate).spent += txn.amountLkr
      continue
    }
    const accountType = typeByAccount.get(txn.accountId)
    if (txn.loanId || accountType === 'loan' || accountType === 'investment') continue
    get(txn.businessDate).earned += txn.amountLkr
  }

  return [...map.values()]
    .map((point) => ({
      date: point.date,
      earned: round2(point.earned),
      spent: round2(point.spent),
    }))
    .sort((a, b) => (a.date < b.date ? -1 : 1))
}

export type HomeRecord =
  | {
      kind: 'log'
      id: string
      businessDate: string
      vehicleId: string
      status: VehicleLog['status']
      /** Signed money amount: rent received/pending is positive. */
      amountLkr: number
    }
  | {
      kind: 'txn'
      id: string
      businessDate: string
      category: string
      type: Transaction['type']
      /** True when the money sits on a loan/investment account. */
      financing: boolean
      amountLkr: number
    }

/**
 * The most recent records in the period: daily logs plus transactions that
 * are not linked to a log (linked rent is the log itself, shown once).
 * Newest business date first; id breaks ties deterministically.
 */
export function lastRecords(
  accounts: Pick<Account, 'id' | 'type'>[],
  logs: LogLike[],
  transactions: TxnLike[],
  limit = 5,
): HomeRecord[] {
  const typeByAccount = new Map(accounts.map((account) => [account.id, account.type]))
  const records: HomeRecord[] = []

  for (const log of logs) {
    if (log.deletedAt) continue
    records.push({
      kind: 'log',
      id: log.id,
      businessDate: log.businessDate,
      vehicleId: log.vehicleId,
      status: log.status,
      amountLkr: round2(log.vehicleRentLkr),
    })
  }
  for (const txn of transactions) {
    if (txn.deletedAt || !txn.includeInAccountsLedger) continue
    if (txn.linkedVehicleLogId) continue
    if (!Number.isFinite(txn.amountLkr) || txn.amountLkr <= 0) continue
    const accountType = typeByAccount.get(txn.accountId)
    records.push({
      kind: 'txn',
      id: txn.id,
      businessDate: txn.businessDate,
      category: txn.category,
      type: txn.type,
      financing:
        txn.type === 'income' &&
        (Boolean(txn.loanId) || accountType === 'loan' || accountType === 'investment'),
      amountLkr: round2(txn.type === 'income' ? txn.amountLkr : -txn.amountLkr),
    })
  }

  records.sort((a, b) =>
    a.businessDate === b.businessDate
      ? b.id.localeCompare(a.id)
      : a.businessDate < b.businessDate
        ? 1
        : -1,
  )
  return records.slice(0, Math.max(0, limit))
}
