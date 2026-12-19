import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  updateDoc,
  where,
  type QueryDocumentSnapshot,
} from 'firebase/firestore'
import { getDb } from '@/lib/firebase'
import { AppError } from '@/lib/errors'
import { round2 } from '@/domain/calc'
import { validateDriverEntry } from '@/domain/driverAccount'
import type { DriverEntryInput } from '@/domain/schemas'
import { serverNow } from '@/services/users'
import { writeAudit } from '@/services/audit'
import { listLedgerTransactions } from '@/services/transactions'
import { listVehicleLogs } from '@/services/vehicleLogs'
import type { DriverAccountEntry } from '@/types/models'

const ENTRIES = 'driverAccountEntries'

function mapEntry(snap: QueryDocumentSnapshot): DriverAccountEntry {
  return { id: snap.id, ...(snap.data() as Omit<DriverAccountEntry, 'id'>) }
}

function entryFields(input: DriverEntryInput) {
  return {
    vehicleId: input.vehicleId,
    kind: input.kind,
    amountLkr: round2(input.amountLkr),
    businessDate: input.businessDate,
    accountId: input.accountId?.trim() ? input.accountId.trim() : null,
    appliedTo:
      input.kind === 'deposit_applied' && input.appliedTo
        ? { kind: input.appliedTo.kind, refId: input.appliedTo.refId.trim() }
        : null,
    notes: input.notes.trim(),
  }
}

/** Live entries (soft-deleted excluded), newest first. */
export async function listDriverEntries(
  vehicleId: string | null = null,
): Promise<DriverAccountEntry[]> {
  const snap = await getDocs(
    query(collection(getDb(), ENTRIES), where('deletedAt', '==', null)),
  )
  return snap.docs
    .map(mapEntry)
    .filter((entry) => !vehicleId || entry.vehicleId === vehicleId)
    .sort(
      (a, b) =>
        b.businessDate.localeCompare(a.businessDate) || b.id.localeCompare(a.id),
    )
}

export async function getDriverEntry(id: string): Promise<DriverAccountEntry | null> {
  const snap = await getDoc(doc(getDb(), ENTRIES, id))
  if (!snap.exists()) return null
  return { id: snap.id, ...(snap.data() as Omit<DriverAccountEntry, 'id'>) }
}

/**
 * Ceiling validation against the real derived balance (plan B7): a cash
 * settlement cannot exceed repair/opening money owed to the driver, and a
 * deposit return/application cannot exceed the deposit held or the item it
 * is applied against. The entry being edited is excluded from the context.
 */
async function assertEntryAllowed(
  input: DriverEntryInput,
  excludeEntryId: string | null,
): Promise<void> {
  const [transactions, logs, entries] = await Promise.all([
    listLedgerTransactions({ from: null, to: null }),
    listVehicleLogs({ from: null, to: null }, input.vehicleId),
    listDriverEntries(input.vehicleId),
  ])
  const problem = validateDriverEntry(entryFields(input), {
    transactions,
    logs,
    entries: entries.filter((entry) => entry.id !== excludeEntryId),
  })
  if (!problem) return
  const code =
    problem.code === 'settlement_exceeds_owed'
      ? 'settlement_exceeds_owed'
      : problem.code === 'deposit_exceeds_held'
        ? 'deposit_exceeds_held'
        : 'invalid'
  throw new AppError(code, problem.code, { amountLkr: problem.ceilingLkr })
}

export async function createDriverEntry(
  input: DriverEntryInput,
  actorUid: string,
): Promise<string> {
  await assertEntryAllowed(input, null)
  const fields = entryFields(input)
  const ref = await addDoc(collection(getDb(), ENTRIES), {
    ...fields,
    createdAt: serverNow(),
    updatedAt: serverNow(),
    createdBy: actorUid,
    deletedAt: null,
  })
  await writeAudit({
    actorUid,
    action: 'driverAccount.create',
    collection: ENTRIES,
    docId: ref.id,
    after: fields,
  })
  return ref.id
}

export async function updateDriverEntry(
  id: string,
  input: DriverEntryInput,
  actorUid: string,
): Promise<void> {
  const existing = await getDriverEntry(id)
  if (!existing || existing.deletedAt) throw new AppError('not_found')
  await assertEntryAllowed(input, id)
  const fields = entryFields(input)
  await updateDoc(doc(getDb(), ENTRIES, id), {
    ...fields,
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: 'driverAccount.update',
    collection: ENTRIES,
    docId: id,
    before: existing,
    after: fields,
  })
}

/** Soft delete; every derived balance recalculates without the entry. */
export async function softDeleteDriverEntry(
  id: string,
  actorUid: string,
): Promise<void> {
  const existing = await getDriverEntry(id)
  if (!existing) throw new AppError('not_found')
  await updateDoc(doc(getDb(), ENTRIES, id), {
    deletedAt: serverNow(),
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: 'driverAccount.delete',
    collection: ENTRIES,
    docId: id,
    before: existing,
  })
}
