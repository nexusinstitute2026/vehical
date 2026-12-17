import {
  addDoc,
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
} from 'firebase/firestore'
import { getDb } from '@/lib/firebase'
import { toAppError } from '@/lib/errors'
import type { AuditLog } from '@/types/models'

const AUDIT = 'auditLogs'

/** Rate changes, imports, rollbacks and deletes are recorded here. */
export async function writeAudit(entry: {
  actorUid: string
  action: string
  collection: string
  docId: string
  before?: unknown
  after?: unknown
}): Promise<void> {
  try {
    await addDoc(collection(getDb(), AUDIT), {
      actorUid: entry.actorUid,
      action: entry.action,
      collection: entry.collection,
      docId: entry.docId,
      before: entry.before ?? null,
      after: entry.after ?? null,
      at: serverTimestamp(),
    })
  } catch (error) {
    // Audit failures must not break the business write that already succeeded.
    console.warn('audit write failed', toAppError(error))
  }
}

export async function listRecentAudit(max = 50): Promise<AuditLog[]> {
  const snap = await getDocs(
    query(collection(getDb(), AUDIT), orderBy('at', 'desc'), limit(max)),
  )
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }))
}
