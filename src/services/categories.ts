import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore'
import { getDb } from '@/lib/firebase'
import { AppError } from '@/lib/errors'
import type { CategoryInput } from '@/domain/schemas'
import {
  categoryFields,
  categoryRemoveBlocker,
  categoryStatus,
  categoryUsage,
  findCategoryDuplicate,
  normalizedCategoryName,
  planCategoryMigration,
  repaymentToggleImpact,
  type CategoryMigrationPlan,
  type CategoryUsageTxn,
} from '@/domain/categories'
import { statusFields } from '@/domain/entityStatus'
import { serverNow } from '@/services/users'
import { writeAudit } from '@/services/audit'
import { getLegacyRepaymentCategories } from '@/services/settings'
import type { Category, CategoryStatus, TxnType } from '@/types/models'

const CATEGORIES = 'categories'
const TXNS = 'transactions'
/** Marker that the one-time migration ran; repayment names then come from the collection. */
export const CATEGORIES_MIGRATION_DOC = 'categoriesMigration'

function mapCategory(snap: QueryDocumentSnapshot): Category {
  return { id: snap.id, ...(snap.data() as Omit<Category, 'id'>) }
}

function auditSnapshot(category: Category) {
  return {
    name: category.name,
    normalizedName: category.normalizedName,
    kind: category.kind,
    isRepaymentCategory: category.isRepaymentCategory === true,
    status: categoryStatus(category),
    isActive: categoryStatus(category) === 'active',
    deletedAt: category.deletedAt ? 'set' : null,
  }
}

/**
 * Category master data, name order. Manager read / admin write only
 * (rules); driver logins get no access. Removed (soft-deleted) rows are
 * filtered client-side unless `includeRemoved` (Backup uses that).
 */
export async function listCategories(
  includeInactive = false,
  options: { includeRemoved?: boolean } = {},
): Promise<Category[]> {
  const snap = await getDocs(query(collection(getDb(), CATEGORIES), orderBy('name')))
  const rows = snap.docs
    .map(mapCategory)
    .filter((row) => options.includeRemoved || !row.deletedAt)
  return includeInactive
    ? rows
    : rows.filter((row) => categoryStatus(row) === 'active')
}

export async function getCategory(id: string): Promise<Category | null> {
  const snap = await getDoc(doc(getDb(), CATEGORIES, id))
  if (!snap.exists()) return null
  return { id: snap.id, ...(snap.data() as Omit<Category, 'id'>) }
}

/**
 * Duplicate guard (existence check before every create/rename): a live
 * category with the same kind + normalizedName blocks the write, so a
 * create can never silently shadow an existing category.
 */
async function assertNoDuplicate(
  kind: CategoryInput['kind'],
  name: string,
  excludeId?: string,
): Promise<void> {
  const snap = await getDocs(
    query(
      collection(getDb(), CATEGORIES),
      where('kind', '==', kind),
      where('normalizedName', '==', normalizedCategoryName(name)),
    ),
  )
  const rows = snap.docs.map(mapCategory)
  if (findCategoryDuplicate(rows, kind, name, excludeId)) {
    throw new AppError('category_duplicate', undefined, { kind, name })
  }
}

export async function createCategory(
  input: CategoryInput,
  actorUid: string,
): Promise<string> {
  const status: CategoryStatus =
    input.status ?? (input.isActive === false ? 'inactive' : 'active')
  const fields = categoryFields({ ...input, status })
  await assertNoDuplicate(fields.kind, fields.name)
  const ref = await addDoc(collection(getDb(), CATEGORIES), {
    ...fields,
    createdAt: serverNow(),
    updatedAt: serverNow(),
    createdBy: actorUid,
    deletedAt: null,
  })
  await writeAudit({
    actorUid,
    action: 'category.create',
    collection: CATEGORIES,
    docId: ref.id,
    before: null,
    after: fields,
  })
  return ref.id
}

/**
 * Rename / edit. Only the category document changes — past transactions
 * keep the old category name (history-safe) and are never rewritten here.
 * Kind is fixed after creation so history and duplicate rules stay stable.
 */
export async function updateCategory(
  id: string,
  input: CategoryInput,
  actorUid: string,
): Promise<void> {
  const existing = await getCategory(id)
  if (!existing || existing.deletedAt) throw new AppError('not_found')
  const status: CategoryStatus = input.status ?? categoryStatus(existing)
  const fields = categoryFields({ ...input, kind: existing.kind, status })
  await assertNoDuplicate(fields.kind, fields.name, id)
  await updateDoc(doc(getDb(), CATEGORIES, id), {
    ...fields,
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: 'category.update',
    collection: CATEGORIES,
    docId: id,
    before: auditSnapshot(existing),
    after: fields,
  })
}

/** Deactivate / reactivate / hide / unhide (status + isActive in sync). */
export async function setCategoryStatus(
  id: string,
  status: CategoryStatus,
  actorUid: string,
): Promise<void> {
  const existing = await getCategory(id)
  if (!existing || existing.deletedAt) throw new AppError('not_found')
  const fields = statusFields(status)
  await updateDoc(doc(getDb(), CATEGORIES, id), {
    ...fields,
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: `category.status.${status}`,
    collection: CATEGORIES,
    docId: id,
    before: auditSnapshot(existing),
    after: fields,
  })
}

/** Repayment flag toggle (expense only). UI shows the impact preview first. */
export async function setCategoryRepayment(
  id: string,
  isRepaymentCategory: boolean,
  actorUid: string,
): Promise<void> {
  const existing = await getCategory(id)
  if (!existing || existing.deletedAt) throw new AppError('not_found')
  if (existing.kind !== 'expense' && isRepaymentCategory) {
    throw new AppError('invalid', 'Only an expense category can be a loan repayment')
  }
  await updateDoc(doc(getDb(), CATEGORIES, id), {
    isRepaymentCategory,
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: isRepaymentCategory ? 'category.repayment.on' : 'category.repayment.off',
    collection: CATEGORIES,
    docId: id,
    before: auditSnapshot(existing),
    after: { isRepaymentCategory },
  })
}

async function transactionsUsingCategory(category: Category): Promise<CategoryUsageTxn[]> {
  const db = getDb()
  const [byName, byId] = await Promise.all([
    getDocs(query(collection(db, TXNS), where('category', '==', category.name))),
    getDocs(query(collection(db, TXNS), where('categoryId', '==', category.id))),
  ])
  const merged = new Map<string, CategoryUsageTxn>()
  for (const snap of [...byName.docs, ...byId.docs]) {
    merged.set(snap.id, snap.data() as CategoryUsageTxn)
  }
  return [...merged.values()]
}

/**
 * Usage + repayment-toggle impact preview for one category: how many live
 * transactions use it, their total, and the true-profit effect of flipping
 * the repayment flag either way.
 */
export async function getCategoryUsage(category: Category): Promise<{
  count: number
  totalLkr: number
  impactOn: ReturnType<typeof repaymentToggleImpact>
  impactOff: ReturnType<typeof repaymentToggleImpact>
}> {
  const txns = await transactionsUsingCategory(category)
  const usage = categoryUsage(txns, category)
  return {
    ...usage,
    impactOn: repaymentToggleImpact(txns, category.name, true),
    impactOff: repaymentToggleImpact(txns, category.name, false),
  }
}

/**
 * Remove = soft delete only (deletedAt set, never deleteDoc; rules also
 * refuse a client hard delete). Blocked while any live transaction uses
 * the category name (or its id stamp) — deactivate/hide instead so
 * history stays labelled.
 */
export async function removeCategory(id: string, actorUid: string): Promise<void> {
  const existing = await getCategory(id)
  if (!existing || existing.deletedAt) throw new AppError('not_found')
  const db = getDb()
  const [byName, byId] = await Promise.all([
    getDocs(
      query(
        collection(db, TXNS),
        where('category', '==', existing.name),
        where('deletedAt', '==', null),
        limit(1),
      ),
    ),
    getDocs(
      query(
        collection(db, TXNS),
        where('categoryId', '==', id),
        where('deletedAt', '==', null),
        limit(1),
      ),
    ),
  ])
  const usageCount = byName.size + byId.size
  if (categoryRemoveBlocker(usageCount) === 'in_use') {
    throw new AppError('category_in_use', undefined, { name: existing.name })
  }
  await updateDoc(doc(db, CATEGORIES, id), {
    deletedAt: serverTimestamp(),
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: 'category.remove',
    collection: CATEGORIES,
    docId: id,
    before: auditSnapshot(existing),
    after: { deletedAt: 'set' },
  })
}

/* ------------------------------------------------------------ migration */

export interface CategoryMigrationPreview extends CategoryMigrationPlan {
  alreadyMigrated: boolean
}

/**
 * Preview counts for the one-time migration confirm step: seed categories
 * + every distinct category in ALL transactions (soft-deleted included,
 * so no historical label is lost) + the saved repayment list.
 */
export async function previewCategoryMigration(): Promise<CategoryMigrationPreview> {
  const db = getDb()
  const [existing, txnSnap, repaymentNames, marker] = await Promise.all([
    listCategories(true),
    getDocs(collection(db, TXNS)),
    getLegacyRepaymentCategories(),
    getDoc(doc(db, 'settings', CATEGORIES_MIGRATION_DOC)),
  ])
  const transactionCategories = txnSnap.docs.flatMap((snap) => {
    const data = snap.data() as { type?: string; category?: string }
    if ((data.type !== 'income' && data.type !== 'expense') || !data.category) return []
    return [{ kind: data.type as TxnType, name: data.category }]
  })
  const plan = planCategoryMigration({ existing, transactionCategories, repaymentNames })
  return { ...plan, alreadyMigrated: marker.exists() }
}

export interface CategoryMigrationResult {
  created: number
  flagged: number
  alreadyExisting: number
  counts: CategoryMigrationPlan['counts']
}

/**
 * Run the migration. Re-plans from live data (never trusts a stale
 * preview), writes in chunks, stamps settings/categoriesMigration and
 * audits the counts. Idempotent: a second run creates/flags nothing.
 */
export async function runCategoryMigration(
  actorUid: string,
): Promise<CategoryMigrationResult> {
  const plan = await previewCategoryMigration()
  const db = getDb()
  const writes: ((batch: ReturnType<typeof writeBatch>) => void)[] = []
  for (const row of plan.toCreate) {
    const ref = doc(collection(db, CATEGORIES))
    writes.push((batch) =>
      batch.set(ref, {
        ...categoryFields({ ...row, status: 'active' }),
        createdAt: serverNow(),
        updatedAt: serverNow(),
        createdBy: actorUid,
        deletedAt: null,
      }),
    )
  }
  for (const row of plan.toFlag) {
    writes.push((batch) =>
      batch.update(doc(db, CATEGORIES, row.id), {
        isRepaymentCategory: true,
        updatedAt: serverNow(),
      }),
    )
  }
  const result: CategoryMigrationResult = {
    created: plan.toCreate.length,
    flagged: plan.toFlag.length,
    alreadyExisting: plan.alreadyExisting,
    counts: plan.counts,
  }
  writes.push((batch) =>
    batch.set(doc(db, 'settings', CATEGORIES_MIGRATION_DOC), {
      migratedAt: serverTimestamp(),
      migratedBy: actorUid,
      created: result.created,
      flagged: result.flagged,
      distinct: plan.counts.distinct,
    }),
  )
  for (let start = 0; start < writes.length; start += 400) {
    const batch = writeBatch(db)
    for (const write of writes.slice(start, start + 400)) write(batch)
    await batch.commit()
  }
  await writeAudit({
    actorUid,
    action: 'category.migrate',
    collection: CATEGORIES,
    docId: CATEGORIES_MIGRATION_DOC,
    before: null,
    after: result,
  })
  return result
}
