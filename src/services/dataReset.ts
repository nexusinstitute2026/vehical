/**
 * "Remove old business data / Start fresh" (admin only, Settings → Backup).
 *
 * Soft-deletes every live business record so the owner can re-import the
 * Google Sheet onto clean data:
 *   vehicleLogs, transactions, loans, reminders, dataChecks,
 *   driverAccountEntries
 * Import batches that were committed are marked `rolled_back` (same status
 * the per-batch rollback uses) so import history stays honest.
 *
 * Kept untouched: vehicles, accounts, categories, rates, users,
 * settings/preferences and audit logs. A `data.reset` audit entry records
 * the counts. Proof files in Storage are left alone (soft delete model).
 *
 * Safety: the UI requires a full JSON backup download in the same session
 * plus a typed confirmation before this runs. Re-running is idempotent —
 * already soft-deleted documents are skipped, so a partial failure can
 * simply be retried. Firestore rules additionally require admin for any
 * write that sets `deletedBy` (the reset marker) and for the `data.reset`
 * audit action, so a manager/driver cannot perform a reset.
 */
import {
  addDoc,
  collection,
  getDocs,
  serverTimestamp,
  Timestamp,
  writeBatch,
  type DocumentReference,
  type Firestore,
} from 'firebase/firestore'
import { getDb } from '@/lib/firebase'

export const RESET_COLLECTIONS = [
  'vehicleLogs',
  'transactions',
  'loans',
  'reminders',
  'dataChecks',
  'driverAccountEntries',
] as const

export type ResetCollection = (typeof RESET_COLLECTIONS)[number]

export type ResetCounts = Record<ResetCollection, number>

/** Firestore allows 500 writes per batch; stay comfortably under it. */
export const RESET_BATCH_SIZE = 400

/** The word the admin must type to confirm the removal. */
export const RESET_CONFIRM_WORD = 'REMOVE'

export function emptyResetCounts(): ResetCounts {
  return {
    vehicleLogs: 0,
    transactions: 0,
    loans: 0,
    reminders: 0,
    dataChecks: 0,
    driverAccountEntries: 0,
  }
}

export function totalResetCounts(counts: ResetCounts): number {
  return RESET_COLLECTIONS.reduce((sum, name) => sum + counts[name], 0)
}

export function chunkArray<T>(items: readonly T[], size: number = RESET_BATCH_SIZE): T[][] {
  if (!Number.isInteger(size) || size < 1) throw new Error('chunk size must be a positive integer')
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

/** Typed confirmation check (surrounding spaces and letter case are forgiven). */
export function isResetConfirmation(text: string): boolean {
  return text.trim().toUpperCase() === RESET_CONFIRM_WORD
}

export interface ResetResult {
  /** Live documents soft-deleted per collection in this run. */
  removed: ResetCounts
  totalRemoved: number
  /** Committed import batches marked rolled_back in this run. */
  importBatchesMarked: number
  /** False only if the data was removed but the audit entry could not be written. */
  auditWritten: boolean
}

/** Thrown when a batch fails mid-reset; carries what was already removed. */
export class ResetPartialError extends Error {
  readonly removed: ResetCounts
  readonly totalRemoved: number

  constructor(removed: ResetCounts, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause))
    this.name = 'ResetPartialError'
    this.removed = removed
    this.totalRemoved = totalResetCounts(removed)
  }
}

interface LiveDoc {
  ref: DocumentReference
}

/** Live = not soft-deleted. Filtered client-side so a legacy doc missing
 *  the deletedAt field still counts (and is removed) exactly once. */
async function listLiveDocs(db: Firestore, collectionName: string): Promise<LiveDoc[]> {
  const snap = await getDocs(collection(db, collectionName))
  return snap.docs.filter((d) => !d.data().deletedAt).map((d) => ({ ref: d.ref }))
}

/** Live counts per business collection — what the reset would remove now. */
export async function countLiveBusinessData(
  db: Firestore = getDb(),
): Promise<ResetCounts> {
  const counts = emptyResetCounts()
  await Promise.all(
    RESET_COLLECTIONS.map(async (name) => {
      counts[name] = (await listLiveDocs(db, name)).length
    }),
  )
  return counts
}

export interface ResetProgress {
  removed: number
  total: number
}

/**
 * Soft-delete all live business data and mark committed import batches
 * rolled_back. Idempotent: a second run removes nothing.
 */
export async function removeOldBusinessData(
  actorUid: string,
  db: Firestore = getDb(),
  onProgress?: (progress: ResetProgress) => void,
  backupExportedAt?: string | null,
): Promise<ResetResult> {
  if (!actorUid) throw new Error('removeOldBusinessData needs the signed-in admin uid')

  // Snapshot the live set first so progress totals are honest and a doc
  // created mid-reset is left for the next run instead of half-counted.
  const liveByCollection = new Map<ResetCollection, LiveDoc[]>()
  for (const name of RESET_COLLECTIONS) {
    liveByCollection.set(name, await listLiveDocs(db, name))
  }
  const total = RESET_COLLECTIONS.reduce(
    (sum, name) => sum + (liveByCollection.get(name)?.length ?? 0),
    0,
  )

  const removed = emptyResetCounts()
  const now = Timestamp.now()
  onProgress?.({ removed: 0, total })

  try {
    for (const name of RESET_COLLECTIONS) {
      const docs = liveByCollection.get(name) ?? []
      for (const chunk of chunkArray(docs)) {
        const batch = writeBatch(db)
        for (const d of chunk) {
          batch.update(d.ref, { deletedAt: now, deletedBy: actorUid, updatedAt: now })
        }
        await batch.commit()
        removed[name] += chunk.length
        onProgress?.({ removed: totalResetCounts(removed), total })
      }
    }
  } catch (error) {
    throw new ResetPartialError({ ...removed }, error)
  }

  // Import history stays honest: batches whose records were just removed
  // are marked rolled_back, exactly like a per-batch rollback.
  let importBatchesMarked = 0
  try {
    const snap = await getDocs(collection(db, 'importBatches'))
    const committed = snap.docs.filter((d) => d.data().status === 'committed')
    for (const chunk of chunkArray(committed)) {
      const batch = writeBatch(db)
      for (const d of chunk) {
        batch.update(d.ref, {
          status: 'rolled_back',
          rolledBackAt: now,
          rolledBackBy: actorUid,
          updatedAt: now,
        })
      }
      await batch.commit()
      importBatchesMarked += chunk.length
    }
  } catch (error) {
    throw new ResetPartialError({ ...removed }, error)
  }

  let auditWritten = true
  try {
    await addDoc(collection(db, 'auditLogs'), {
      actorUid,
      action: 'data.reset',
      collection: 'businessData',
      docId: 'all',
      before: null,
      after: {
        removed,
        totalRemoved: totalResetCounts(removed),
        importBatchesMarked,
        backupExportedAt: backupExportedAt ?? null,
      },
      at: serverTimestamp(),
    })
  } catch (error) {
    // The removal already succeeded; surface the missing audit entry
    // instead of pretending the whole reset failed.
    auditWritten = false
    console.warn('data.reset audit write failed', error)
  }

  return {
    removed,
    totalRemoved: totalResetCounts(removed),
    importBatchesMarked,
    auditWritten,
  }
}
