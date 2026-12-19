/**
 * Modular CRUD Phase 4: pure category logic.
 *
 * Categories become a real `categories` collection (plan v2 correction 8).
 * Transactions KEEP the category NAME as the history-safe field;
 * `categoryId` is only an optional stamp on new/edited records. Renaming a
 * category therefore never rewrites past rows — old transactions keep the
 * old name (and, for a repayment category, stop matching the repayment
 * list until edited; the UI warns about this).
 *
 * Duplicate rule: `normalizedName` (lowercase, typo-fixed) must be unique
 * per kind — the same name may exist once as income and once as expense,
 * because history can use a name on both sides.
 */
import { round2 } from '@/domain/calc'
import { normalizeCategory } from '@/domain/normalize'
import { statusFields } from '@/domain/entityStatus'
import { SEED_CATEGORIES, type CategoryKind, type CategoryStatus } from '@/types/models'

export const CATEGORY_STATUSES: CategoryStatus[] = ['active', 'inactive', 'hidden']

export interface CategoryLike {
  id: string
  name: string
  normalizedName?: string | null
  kind: CategoryKind
  isRepaymentCategory?: boolean | null
  status?: string | null
  isActive?: boolean | null
  deletedAt?: unknown
}

/** Lowercase duplicate-check key, with the same typo fixes as transactions. */
export function normalizedCategoryName(name: string): string {
  return normalizeCategory(name).toLowerCase()
}

export function categoryKey(kind: CategoryKind, name: string): string {
  return `${kind}:${normalizedCategoryName(name)}`
}

/** Categories have no 'suspended': legacy isActive=false reads 'inactive'. */
export function categoryStatus(doc: {
  status?: string | null
  isActive?: boolean | null
}): CategoryStatus {
  if (doc.status && (CATEGORY_STATUSES as readonly string[]).includes(doc.status)) {
    return doc.status as CategoryStatus
  }
  return doc.isActive === false ? 'inactive' : 'active'
}

export function isCategoryActive(doc: CategoryLike): boolean {
  return !doc.deletedAt && categoryStatus(doc) === 'active'
}

/** Live duplicate of (kind, name), ignoring `excludeId` (the row being renamed). */
export function findCategoryDuplicate<T extends CategoryLike>(
  categories: T[],
  kind: CategoryKind,
  name: string,
  excludeId?: string | null,
): T | null {
  const key = categoryKey(kind, name)
  return (
    categories.find(
      (category) =>
        !category.deletedAt &&
        category.id !== excludeId &&
        categoryKey(category.kind, category.normalizedName ?? category.name) === key,
    ) ?? null
  )
}

/**
 * Repayment name list for ledger/dataChecks/dashboard (string[] signature
 * kept, so no domain code changes). Once the migration has run — or any
 * live expense category is flagged, e.g. created by hand — the collection
 * is the source of truth, even when the flagged list is empty. Before
 * that, the old settings/repaymentCategories list (or its default) is the
 * fallback, so profit numbers cannot change pre-migration.
 */
export function deriveRepaymentCategories(
  categories: CategoryLike[],
  legacy: readonly string[],
  migrated: boolean,
): string[] {
  const flagged = categories
    .filter(
      (category) =>
        !category.deletedAt &&
        category.kind === 'expense' &&
        category.isRepaymentCategory === true,
    )
    .map((category) => normalizeCategory(category.name))
    .filter(Boolean)
  if (!migrated && flagged.length === 0) return [...legacy]
  return [...new Set(flagged)].sort((a, b) => a.localeCompare(b))
}

/**
 * Transaction-form picker rows for one kind: active categories only, plus
 * the currently selected one (matched by id or name) when editing, so an
 * inactive/hidden category already on the record stays visible and can be
 * labelled with its status. Removed categories never appear.
 */
export function pickerCategories<T extends CategoryLike>(
  categories: T[],
  kind: CategoryKind,
  selected?: { id?: string | null; name?: string | null },
): T[] {
  const selectedKey = selected?.name ? normalizedCategoryName(selected.name) : null
  return categories
    .filter((category) => {
      if (category.deletedAt || category.kind !== kind) return false
      if (categoryStatus(category) === 'active') return true
      return (
        (selected?.id != null && category.id === selected.id) ||
        (selectedKey !== null &&
          normalizedCategoryName(category.normalizedName ?? category.name) === selectedKey)
      )
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

export type CategoryStatusFilter = 'all' | CategoryStatus

/** Categories page filtering (same shape as filterDrivers). */
export function filterCategories<T extends CategoryLike>(
  categories: T[],
  options: {
    search?: string
    filter?: CategoryStatusFilter
    showHidden?: boolean
    kind?: CategoryKind | 'all'
  },
): T[] {
  const filter = options.filter ?? 'all'
  const kind = options.kind ?? 'all'
  const search = (options.search ?? '').trim().toLowerCase()
  return categories.filter((category) => {
    if (category.deletedAt) return false
    if (kind !== 'all' && category.kind !== kind) return false
    const status = categoryStatus(category)
    if (filter === 'all') {
      if (status === 'hidden' && !options.showHidden) return false
    } else if (status !== filter) {
      return false
    }
    if (!search) return true
    return category.name.toLowerCase().includes(search)
  })
}

/* ------------------------------------------------------------ migration */

export interface CategoryMigrationCreate {
  name: string
  normalizedName: string
  kind: CategoryKind
  isRepaymentCategory: boolean
  sources: ('seed' | 'transactions' | 'repayment')[]
}

export interface CategoryMigrationPlan {
  toCreate: CategoryMigrationCreate[]
  /** Existing live categories that only need the repayment flag switched on. */
  toFlag: { id: string; name: string }[]
  alreadyExisting: number
  counts: {
    seed: number
    transactions: number
    repayment: number
    distinct: number
    repaymentFlagged: number
  }
}

/**
 * One-time migration plan (pure, so idempotency is testable): seed
 * categories + every distinct category in ALL transactions + the saved
 * repayment list, deduped by (kind, normalizedName). Anything already in
 * the collection (live) is skipped, so running it twice creates nothing.
 */
export function planCategoryMigration(input: {
  existing: CategoryLike[]
  transactionCategories: { kind: CategoryKind; name: string }[]
  repaymentNames: readonly string[]
  seed?: { income: readonly string[]; expense: readonly string[] }
}): CategoryMigrationPlan {
  const seed = input.seed ?? SEED_CATEGORIES
  const wanted = new Map<string, CategoryMigrationCreate>()
  const add = (
    kind: CategoryKind,
    rawName: string,
    source: CategoryMigrationCreate['sources'][number],
  ) => {
    const name = normalizeCategory(rawName)
    if (!name) return
    const key = categoryKey(kind, name)
    const row = wanted.get(key)
    if (row) {
      if (!row.sources.includes(source)) row.sources.push(source)
      if (source === 'repayment') row.isRepaymentCategory = true
    } else {
      wanted.set(key, {
        name,
        normalizedName: normalizedCategoryName(name),
        kind,
        isRepaymentCategory: source === 'repayment',
        sources: [source],
      })
    }
  }
  for (const name of seed.income) add('income', name, 'seed')
  for (const name of seed.expense) add('expense', name, 'seed')
  const txnKeys = new Set<string>()
  for (const row of input.transactionCategories) {
    if (normalizeCategory(row.name)) txnKeys.add(categoryKey(row.kind, row.name))
    add(row.kind, row.name, 'transactions')
  }
  for (const name of input.repaymentNames) add('expense', name, 'repayment')

  const liveByKey = new Map<string, CategoryLike>()
  for (const category of input.existing) {
    if (category.deletedAt) continue
    liveByKey.set(
      categoryKey(category.kind, category.normalizedName ?? category.name),
      category,
    )
  }

  const toCreate: CategoryMigrationCreate[] = []
  const toFlag: { id: string; name: string }[] = []
  let alreadyExisting = 0
  for (const row of wanted.values()) {
    const existing = liveByKey.get(categoryKey(row.kind, row.name))
    if (!existing) {
      toCreate.push(row)
    } else {
      alreadyExisting += 1
      if (row.isRepaymentCategory && existing.isRepaymentCategory !== true) {
        toFlag.push({ id: existing.id, name: existing.name })
      }
    }
  }
  toCreate.sort(
    (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name),
  )
  return {
    toCreate,
    toFlag,
    alreadyExisting,
    counts: {
      seed: seed.income.length + seed.expense.length,
      transactions: txnKeys.size,
      repayment: new Set(
        input.repaymentNames
          .map((name) => normalizedCategoryName(name))
          .filter(Boolean),
      ).size,
      distinct: wanted.size,
      repaymentFlagged: [...wanted.values()].filter((row) => row.isRepaymentCategory)
        .length,
    },
  }
}

/* ------------------------------------------------- usage / impact preview */

export interface CategoryUsageTxn {
  type: string
  category: string
  categoryId?: string | null
  amountLkr: number
  interestLkr?: number | null
  loanId?: string | null
  includeInAccountsLedger?: boolean
  deletedAt?: unknown
}

/** Live transactions using this category name (same kind) or its id. */
export function categoryUsage(
  transactions: CategoryUsageTxn[],
  category: { id: string; name: string; kind: CategoryKind },
): { count: number; totalLkr: number } {
  const key = normalizedCategoryName(category.name)
  let count = 0
  let total = 0
  for (const txn of transactions) {
    if (txn.deletedAt) continue
    const matches =
      txn.categoryId === category.id ||
      (txn.type === category.kind && normalizedCategoryName(txn.category) === key)
    if (!matches) continue
    count += 1
    if (Number.isFinite(txn.amountLkr)) total += txn.amountLkr
  }
  return { count, totalLkr: round2(total) }
}

/** Remove is blocked while any live transaction uses the category name. */
export function categoryRemoveBlocker(usageCount: number): 'in_use' | null {
  return usageCount > 0 ? 'in_use' : null
}

/**
 * What flipping the repayment flag does to true profit, for the confirm
 * preview. Marking a category as repayment moves its expenses out of
 * running expenses; only the known interest stays a cost, so profit rises
 * by (amount − known interest). Unmarking reverses it. Loan-linked rows
 * are repayments whatever the category, so they never change and are
 * excluded from the delta (but reported). Unknown interest is never
 * guessed: it counts as 0 here, exactly as trueProfit treats it.
 */
export function repaymentToggleImpact(
  transactions: CategoryUsageTxn[],
  categoryName: string,
  turningOn: boolean,
): {
  count: number
  totalLkr: number
  knownInterestLkr: number
  loanLinkedCount: number
  profitDeltaLkr: number
} {
  const key = normalizedCategoryName(categoryName)
  let count = 0
  let total = 0
  let knownInterest = 0
  let loanLinkedCount = 0
  let delta = 0
  for (const txn of transactions) {
    if (txn.deletedAt || txn.type !== 'expense') continue
    if (txn.includeInAccountsLedger === false) continue
    if (normalizedCategoryName(txn.category) !== key) continue
    if (!Number.isFinite(txn.amountLkr) || txn.amountLkr <= 0) continue
    count += 1
    total += txn.amountLkr
    const interest =
      typeof txn.interestLkr === 'number' &&
      Number.isFinite(txn.interestLkr) &&
      txn.interestLkr >= 0 &&
      txn.interestLkr <= txn.amountLkr
        ? txn.interestLkr
        : 0
    knownInterest += interest
    if (txn.loanId) {
      loanLinkedCount += 1
    } else {
      delta += txn.amountLkr - interest
    }
  }
  return {
    count,
    totalLkr: round2(total),
    knownInterestLkr: round2(knownInterest),
    loanLinkedCount,
    profitDeltaLkr: round2(turningOn ? delta : -delta),
  }
}

/** Fields every category write stores (status/isActive always in sync). */
export function categoryFields(input: {
  name: string
  kind: CategoryKind
  isRepaymentCategory?: boolean
  status: CategoryStatus
}) {
  const name = normalizeCategory(input.name)
  return {
    name,
    normalizedName: normalizedCategoryName(name),
    kind: input.kind,
    // Repayment is an expense concept; income can never carry the flag.
    isRepaymentCategory: input.kind === 'expense' && input.isRepaymentCategory === true,
    ...statusFields(input.status),
  }
}
