import { describe, expect, it } from 'vitest'
import {
  categoryFields,
  categoryRemoveBlocker,
  categoryStatus,
  categoryUsage,
  deriveRepaymentCategories,
  filterCategories,
  findCategoryDuplicate,
  normalizedCategoryName,
  pickerCategories,
  planCategoryMigration,
  repaymentToggleImpact,
  type CategoryLike,
} from './categories'
import { trueProfit } from './ledger'

function cat(overrides: Partial<CategoryLike> & { id: string }): CategoryLike {
  return {
    name: overrides.id,
    kind: 'expense',
    isRepaymentCategory: false,
    status: 'active',
    isActive: true,
    deletedAt: null,
    ...overrides,
  }
}

describe('categoryStatus / normalized name', () => {
  it('derives status from legacy isActive and keeps the pair in sync', () => {
    expect(categoryStatus({})).toBe('active')
    expect(categoryStatus({ isActive: false })).toBe('inactive')
    expect(categoryStatus({ status: 'hidden', isActive: false })).toBe('hidden')
    expect(categoryFields({ name: ' Fuel ', kind: 'expense', status: 'inactive' })).toEqual({
      name: 'Fuel',
      normalizedName: 'fuel',
      kind: 'expense',
      isRepaymentCategory: false,
      status: 'inactive',
      isActive: false,
    })
  })

  it('normalizes case, spacing and known typos for duplicate checks', () => {
    expect(normalizedCategoryName('  FINANCE   lolc ')).toBe('finance lolc')
    expect(normalizedCategoryName('Maintance')).toBe('maintenance')
  })

  it('never lets an income category carry the repayment flag', () => {
    expect(
      categoryFields({
        name: 'Other Income',
        kind: 'income',
        isRepaymentCategory: true,
        status: 'active',
      }).isRepaymentCategory,
    ).toBe(false)
  })
})

describe('duplicate normalizedName', () => {
  const existing = [
    cat({ id: 'a', name: 'Fuel', normalizedName: 'fuel' }),
    cat({ id: 'b', name: 'Fuel', normalizedName: 'fuel', kind: 'income' }),
    cat({ id: 'c', name: 'Old', normalizedName: 'old', deletedAt: new Date() }),
  ]

  it('blocks a same-kind duplicate whatever the casing', () => {
    expect(findCategoryDuplicate(existing, 'expense', ' FUEL ')?.id).toBe('a')
    expect(findCategoryDuplicate(existing, 'expense', 'Maintance')).toBeNull()
  })

  it('allows the same name on the other kind and ignores removed rows', () => {
    expect(findCategoryDuplicate(existing, 'income', 'Fuel', 'b')).toBeNull()
    expect(findCategoryDuplicate(existing, 'expense', 'Old')).toBeNull()
  })

  it('rename to an existing name is a duplicate; renaming itself is not', () => {
    const rows = [...existing, cat({ id: 'd', name: 'Parking', normalizedName: 'parking' })]
    expect(findCategoryDuplicate(rows, 'expense', 'fuel', 'd')?.id).toBe('a')
    expect(findCategoryDuplicate(rows, 'expense', 'Parking', 'd')).toBeNull()
  })
})

describe('deriveRepaymentCategories', () => {
  const legacy = ['Finance Lolc', 'Loan (BOC)']

  it('falls back to the old settings list before migration', () => {
    expect(deriveRepaymentCategories([], legacy, false)).toEqual(legacy)
    expect(
      deriveRepaymentCategories([cat({ id: 'a', name: 'Fuel' })], legacy, false),
    ).toEqual(legacy)
  })

  it('derives from flagged expense categories after migration', () => {
    const rows = [
      cat({ id: 'a', name: 'Finance Lolc', isRepaymentCategory: true }),
      cat({ id: 'b', name: 'Fuel' }),
      cat({ id: 'c', name: 'Loan (BOC)', isRepaymentCategory: true, status: 'hidden', isActive: false }),
      cat({ id: 'd', name: 'Gone', isRepaymentCategory: true, deletedAt: new Date() }),
      cat({ id: 'e', name: 'Other Income', kind: 'income', isRepaymentCategory: true }),
    ]
    expect(deriveRepaymentCategories(rows, legacy, true)).toEqual([
      'Finance Lolc',
      'Loan (BOC)',
    ])
  })

  it('honours an explicitly empty flagged list after migration', () => {
    expect(deriveRepaymentCategories([cat({ id: 'a', name: 'Fuel' })], legacy, true)).toEqual([])
  })

  it('keeps true profit identical whether names come from legacy or collection', () => {
    const accounts = [{ id: 'KE0595', type: 'vehicle' as const }]
    const txns = [
      {
        accountId: 'KE0595', type: 'income' as const, category: 'KE0595 Income',
        amountLkr: 165500, netImpactLkr: 165500, includeInAccountsLedger: true, deletedAt: null,
      },
      {
        accountId: 'KE0595', type: 'expense' as const, category: 'Finance Lolc',
        amountLkr: 137600, netImpactLkr: -137600, interestLkr: 10000,
        includeInAccountsLedger: true, deletedAt: null,
      },
    ]
    const fromCollection = deriveRepaymentCategories(
      [cat({ id: 'a', name: 'Finance Lolc', isRepaymentCategory: true })],
      legacy,
      true,
    )
    expect(trueProfit(accounts, txns, fromCollection)).toEqual(
      trueProfit(accounts, txns, ['Finance Lolc']),
    )
  })
})

describe('pickerCategories / filterCategories', () => {
  const rows = [
    cat({ id: 'a', name: 'Fuel' }),
    cat({ id: 'b', name: 'Parking', status: 'inactive', isActive: false }),
    cat({ id: 'c', name: 'Secret', status: 'hidden', isActive: false }),
    cat({ id: 'd', name: 'Other Income', kind: 'income' }),
    cat({ id: 'e', name: 'Removed', deletedAt: new Date() }),
  ]

  it('shows active only for new entries', () => {
    expect(pickerCategories(rows, 'expense').map((row) => row.id)).toEqual(['a'])
  })

  it('keeps the currently selected inactive category when editing', () => {
    expect(
      pickerCategories(rows, 'expense', { name: 'parking' }).map((row) => row.id),
    ).toEqual(['a', 'b'])
    expect(
      pickerCategories(rows, 'expense', { id: 'c' }).map((row) => row.id),
    ).toEqual(['a', 'c'])
    expect(
      pickerCategories(rows, 'expense', { id: 'e', name: 'Removed' }).map((row) => row.id),
    ).toEqual(['a'])
  })

  it('filters by search, status, kind and show-hidden', () => {
    expect(filterCategories(rows, {}).map((row) => row.id)).toEqual(['a', 'b', 'd'])
    expect(filterCategories(rows, { showHidden: true }).map((row) => row.id)).toEqual([
      'a', 'b', 'c', 'd',
    ])
    expect(filterCategories(rows, { filter: 'hidden' }).map((row) => row.id)).toEqual(['c'])
    expect(filterCategories(rows, { kind: 'income' }).map((row) => row.id)).toEqual(['d'])
    expect(filterCategories(rows, { search: 'park' }).map((row) => row.id)).toEqual(['b'])
  })
})

describe('planCategoryMigration', () => {
  const transactionCategories = [
    { kind: 'expense' as const, name: 'Maintenance' },
    { kind: 'expense' as const, name: 'maintance' },
    { kind: 'expense' as const, name: 'Parking' },
    { kind: 'income' as const, name: 'Parking' },
    { kind: 'income' as const, name: 'KE0595 Income' },
  ]
  const repaymentNames = ['Finance Lolc', 'Loan (BOC)', 'Vehicle Loan']

  it('seeds from seed list, all transactions and the repayment list, deduped', () => {
    const plan = planCategoryMigration({
      existing: [],
      transactionCategories,
      repaymentNames,
    })
    const keys = plan.toCreate.map((row) => `${row.kind}:${row.normalizedName}`)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys).toContain('expense:maintenance')
    expect(keys).toContain('expense:parking')
    expect(keys).toContain('income:parking')
    expect(keys).toContain('expense:vehicle loan')
    expect(plan.toCreate.find((row) => row.name === 'Finance Lolc')).toMatchObject({
      isRepaymentCategory: true,
      sources: expect.arrayContaining(['seed', 'repayment']),
    })
    expect(plan.counts).toMatchObject({ repayment: 3, repaymentFlagged: 3 })
    expect(plan.alreadyExisting).toBe(0)
  })

  it('is idempotent: a second run creates and flags nothing', () => {
    const first = planCategoryMigration({
      existing: [],
      transactionCategories,
      repaymentNames,
    })
    const existing: CategoryLike[] = first.toCreate.map((row, index) => ({
      id: `cat-${index}`,
      name: row.name,
      normalizedName: row.normalizedName,
      kind: row.kind,
      isRepaymentCategory: row.isRepaymentCategory,
      status: 'active',
      isActive: true,
      deletedAt: null,
    }))
    const second = planCategoryMigration({
      existing,
      transactionCategories,
      repaymentNames,
    })
    expect(second.toCreate).toEqual([])
    expect(second.toFlag).toEqual([])
    expect(second.alreadyExisting).toBe(first.toCreate.length)
  })

  it('only flags an existing category that is missing the repayment flag', () => {
    const plan = planCategoryMigration({
      existing: [cat({ id: 'x', name: 'Finance Lolc', normalizedName: 'finance lolc' })],
      transactionCategories: [],
      repaymentNames,
    })
    expect(plan.toFlag).toEqual([{ id: 'x', name: 'Finance Lolc' }])
    expect(plan.toCreate.map((row) => row.name)).not.toContain('Finance Lolc')
  })
})

describe('usage, remove guard and repayment impact', () => {
  const txns = [
    { type: 'expense', category: 'Finance Lolc', amountLkr: 45000, interestLkr: 5000, includeInAccountsLedger: true, deletedAt: null },
    { type: 'expense', category: 'finance lolc', amountLkr: 10000, interestLkr: null, includeInAccountsLedger: true, deletedAt: null },
    { type: 'expense', category: 'Finance Lolc', amountLkr: 7000, interestLkr: 1000, loanId: 'loan-1', includeInAccountsLedger: true, deletedAt: null },
    { type: 'expense', category: 'Finance Lolc', amountLkr: 9999, includeInAccountsLedger: true, deletedAt: new Date() },
    { type: 'income', category: 'Finance Lolc', amountLkr: 1234, includeInAccountsLedger: true, deletedAt: null },
  ]

  it('counts live usage by name/kind or categoryId', () => {
    expect(
      categoryUsage(txns, { id: 'a', name: 'Finance Lolc', kind: 'expense' }),
    ).toEqual({ count: 3, totalLkr: 62000 })
    expect(
      categoryUsage(
        [{ type: 'expense', category: 'Old Name', categoryId: 'a', amountLkr: 500, deletedAt: null }],
        { id: 'a', name: 'New Name', kind: 'expense' },
      ),
    ).toEqual({ count: 1, totalLkr: 500 })
  })

  it('blocks remove while in use, allows it when unused', () => {
    expect(categoryRemoveBlocker(3)).toBe('in_use')
    expect(categoryRemoveBlocker(0)).toBeNull()
  })

  it('previews the profit effect of toggling the repayment flag', () => {
    // On: (45000-5000) + (10000-0) move out of running expenses; the
    // loan-linked row is already a repayment and does not change.
    expect(repaymentToggleImpact(txns, 'Finance Lolc', true)).toEqual({
      count: 3,
      totalLkr: 62000,
      knownInterestLkr: 6000,
      loanLinkedCount: 1,
      profitDeltaLkr: 50000,
    })
    expect(repaymentToggleImpact(txns, 'Finance Lolc', false).profitDeltaLkr).toBe(-50000)
  })

  it('rename does not rewrite history rows (name stays on the transaction)', () => {
    const history = [{ category: 'Finance Lolc', categoryId: 'a' }]
    const renamed = categoryFields({
      name: 'LOLC Finance',
      kind: 'expense',
      isRepaymentCategory: true,
      status: 'active',
    })
    expect(renamed.name).toBe('LOLC Finance')
    // The service writes only the category doc; past rows keep their name,
    // so usage by the new name finds nothing until rows are edited.
    expect(history[0].category).toBe('Finance Lolc')
    expect(
      categoryUsage(
        history.map((row) => ({ type: 'expense', amountLkr: 100, deletedAt: null, ...row })),
        { id: 'a', name: 'LOLC Finance', kind: 'expense' },
      ).count,
    ).toBe(1) // matched by categoryId stamp, not by rewritten name
  })
})
