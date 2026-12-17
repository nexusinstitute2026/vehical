import { describe, expect, it } from 'vitest'
import { filterAccountTransactions, type AccountTxnFilters } from './accounts'

const names = new Map([
  ['cash', 'Cash in hand'],
  ['boc', 'BOC Loan'],
])

function txn(over: Record<string, unknown>) {
  return {
    id: 't1',
    businessDate: '2026-01-15',
    accountId: 'cash',
    type: 'expense' as const,
    category: 'Fuel',
    amountLkr: 12000,
    notes: 'petrol shed',
    proofUrl: 'https://example.test/p',
    includeInAccountsLedger: true,
    linkedVehicleLogId: null,
    deletedAt: null,
    ...over,
  }
}

const base: AccountTxnFilters = {
  accountId: null,
  type: null,
  category: null,
  search: '',
  includePreLedger: false,
  proofOnly: false,
  accountNames: names,
}

const rows = [
  txn({ id: 'old', businessDate: '2025-06-01', notes: 'old tyre repair', category: 'Maintenance' }),
  txn({ id: 'new', businessDate: '2026-12-01' }),
  txn({ id: 'pre', businessDate: '2026-11-01', includeInAccountsLedger: false, notes: 'pre ledger' }),
  txn({ id: 'noproof', businessDate: '2026-12-02', proofUrl: null, accountId: 'boc', type: 'income' }),
  txn({ id: 'gone', businessDate: '2026-12-03', deletedAt: '2026-12-04' }),
]

describe('filterAccountTransactions', () => {
  it('search finds an old record anywhere in the period, not just the first page', () => {
    const found = filterAccountTransactions(rows, { ...base, search: 'tyre' })
    expect(found.map((r) => r.id)).toEqual(['old'])
  })

  it('search matches category, account name, date and amount', () => {
    expect(filterAccountTransactions(rows, { ...base, search: 'maintenance' }).map((r) => r.id)).toEqual(['old'])
    expect(filterAccountTransactions(rows, { ...base, search: 'boc loan' }).map((r) => r.id)).toEqual(['noproof'])
    expect(filterAccountTransactions(rows, { ...base, search: '2026-12-01' }).map((r) => r.id)).toEqual(['new'])
    expect(filterAccountTransactions(rows, { ...base, search: '12000' }).length).toBeGreaterThan(0)
  })

  it('hides pre-ledger rows until the toggle, and always hides deleted rows', () => {
    expect(filterAccountTransactions(rows, base).map((r) => r.id)).not.toContain('pre')
    const shown = filterAccountTransactions(rows, { ...base, includePreLedger: true })
    expect(shown.map((r) => r.id)).toContain('pre')
    expect(shown.map((r) => r.id)).not.toContain('gone')
  })

  it('filters by account, type, category and missing proof', () => {
    expect(filterAccountTransactions(rows, { ...base, accountId: 'boc' }).map((r) => r.id)).toEqual(['noproof'])
    expect(filterAccountTransactions(rows, { ...base, type: 'income' }).map((r) => r.id)).toEqual(['noproof'])
    expect(filterAccountTransactions(rows, { ...base, proofOnly: true }).map((r) => r.id)).toEqual(['noproof'])
  })
})
