import type { Transaction, TxnType } from '@/types/models'

/**
 * Accounts page filtering (Phase 6, spec 5.6). The page loads every
 * transaction in the selected period once (listTransactionsInRange), so
 * search covers the whole period — never only the visible page of rows.
 */

type TxnLike = Pick<
  Transaction,
  | 'id'
  | 'businessDate'
  | 'accountId'
  | 'type'
  | 'category'
  | 'amountLkr'
  | 'notes'
  | 'proofUrl'
  | 'includeInAccountsLedger'
  | 'linkedVehicleLogId'
> & { deletedAt?: unknown }

export interface AccountTxnFilters {
  accountId: string | null
  type: TxnType | null
  category: string | null
  search: string
  includePreLedger: boolean
  /** Only entries without proof (Home's Needs attention deep-link). */
  proofOnly: boolean
  accountNames: ReadonlyMap<string, string>
}

export function filterAccountTransactions<T extends TxnLike>(
  rows: T[],
  filters: AccountTxnFilters,
): T[] {
  const term = filters.search.trim().toLowerCase()
  return rows.filter((row) => {
    if (row.deletedAt) return false
    if (!filters.includePreLedger && !row.includeInAccountsLedger) return false
    if (filters.accountId && row.accountId !== filters.accountId) return false
    if (filters.type && row.type !== filters.type) return false
    if (filters.category && row.category !== filters.category) return false
    if (filters.proofOnly && row.proofUrl) return false
    if (!term) return true
    const accountName = filters.accountNames.get(row.accountId) ?? row.accountId
    return (
      (row.notes ?? '').toLowerCase().includes(term) ||
      row.category.toLowerCase().includes(term) ||
      accountName.toLowerCase().includes(term) ||
      row.businessDate.includes(term) ||
      String(row.amountLkr).includes(term)
    )
  })
}
