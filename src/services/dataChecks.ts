import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
  type QueryDocumentSnapshot,
} from 'firebase/firestore'
import { getDb } from '@/lib/firebase'
import { round2 } from '@/domain/calc'
import { serverNow } from '@/services/users'
import { writeAudit } from '@/services/audit'
import type { DataCheck } from '@/types/models'

const DATA_CHECKS = 'dataChecks'

function mapDataCheck(snap: QueryDocumentSnapshot): DataCheck {
  return { id: snap.id, ...(snap.data() as Omit<DataCheck, 'id'>) }
}

/** Live check state (dismissed warnings + checked months). */
export async function listDataChecks(): Promise<DataCheck[]> {
  const snap = await getDocs(
    query(collection(getDb(), DATA_CHECKS), where('deletedAt', '==', null)),
  )
  return snap.docs.map(mapDataCheck)
}

export function warningCheckId(warningId: string): string {
  return `w_${warningId}`
}

export function monthCheckId(month: string): string {
  return `month_${month}`
}

async function upsertCheck(
  id: string,
  fields: Omit<DataCheck, 'id' | 'createdAt' | 'updatedAt' | 'createdBy' | 'deletedAt'>,
  actorUid: string,
  action: string,
): Promise<void> {
  const ref = doc(getDb(), DATA_CHECKS, id)
  const existing = await getDoc(ref)
  await setDoc(ref, {
    ...fields,
    createdAt: existing.exists()
      ? ((existing.data() as DataCheck).createdAt ?? serverNow())
      : serverNow(),
    updatedAt: serverNow(),
    createdBy: existing.exists()
      ? ((existing.data() as DataCheck).createdBy ?? actorUid)
      : actorUid,
    deletedAt: null,
  })
  await writeAudit({
    actorUid,
    action,
    collection: DATA_CHECKS,
    docId: id,
    after: fields,
  })
}

async function softDeleteCheck(
  id: string,
  actorUid: string,
  action: string,
): Promise<void> {
  await updateDoc(doc(getDb(), DATA_CHECKS, id), {
    deletedAt: serverNow(),
    updatedAt: serverNow(),
  })
  await writeAudit({ actorUid, action, collection: DATA_CHECKS, docId: id })
}

/** Mark a warning "This is correct" — it stays dismissed. */
export async function dismissWarning(
  warningId: string,
  actorUid: string,
): Promise<void> {
  await upsertCheck(
    warningCheckId(warningId),
    {
      kind: 'warning',
      warningId,
      month: null,
      sheetIncomeLkr: null,
      sheetExpensesLkr: null,
      appIncomeLkr: null,
      appExpensesLkr: null,
      checkedDate: null,
    },
    actorUid,
    'dataCheck.dismissWarning',
  )
}

/** Undo a dismissal; the warning shows again if it still applies. */
export async function undismissWarning(
  warningId: string,
  actorUid: string,
): Promise<void> {
  await softDeleteCheck(
    warningCheckId(warningId),
    actorUid,
    'dataCheck.undismissWarning',
  )
}

/** Mark a month "Checked", keeping the sheet and app totals compared. */
export async function markMonthChecked(
  input: {
    month: string
    sheetIncomeLkr: number
    sheetExpensesLkr: number
    appIncomeLkr: number
    appExpensesLkr: number
    checkedDate: string
  },
  actorUid: string,
): Promise<void> {
  await upsertCheck(
    monthCheckId(input.month),
    {
      kind: 'month',
      warningId: null,
      month: input.month,
      sheetIncomeLkr: round2(input.sheetIncomeLkr),
      sheetExpensesLkr: round2(input.sheetExpensesLkr),
      appIncomeLkr: round2(input.appIncomeLkr),
      appExpensesLkr: round2(input.appExpensesLkr),
      checkedDate: input.checkedDate,
    },
    actorUid,
    'dataCheck.markMonthChecked',
  )
}

export async function unmarkMonthChecked(
  month: string,
  actorUid: string,
): Promise<void> {
  await softDeleteCheck(monthCheckId(month), actorUid, 'dataCheck.unmarkMonthChecked')
}
