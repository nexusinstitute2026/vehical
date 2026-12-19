import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  updateDoc,
  writeBatch,
  where,
  type QueryDocumentSnapshot,
} from 'firebase/firestore'
import { getDb } from '@/lib/firebase'
import { AppError } from '@/lib/errors'
import { round2 } from '@/domain/calc'
import { scopeDriverRecords, validateDriverEntry } from '@/domain/driverAccount'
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
    driverId: input.driverId?.trim() ? input.driverId.trim() : null,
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
  const [transactions, logs, entries, vehicleSnap] = await Promise.all([
    listLedgerTransactions({ from: null, to: null }),
    listVehicleLogs({ from: null, to: null }),
    listDriverEntries(),
    getDoc(doc(getDb(), 'vehicles', input.vehicleId)),
  ])
  const vehicleAccountId = vehicleSnap.exists()
    ? ((vehicleSnap.data() as { accountId?: string }).accountId ?? null)
    : null
  // Ceilings are per driver when a profile is stamped; a legacy (unstamped)
  // entry is checked against the vehicle's legacy slice only, so one
  // driver's deposit can never settle another driver's balance.
  const context = scopeDriverRecords(
    {
      transactions,
      logs,
      entries: entries.filter((entry) => entry.id !== excludeEntryId),
    },
    input.driverId
      ? { driverId: input.driverId }
      : { legacyVehicleId: input.vehicleId, legacyVehicleAccountId: vehicleAccountId },
  )
  const problem = validateDriverEntry(entryFields(input), context)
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
  // Plan v2 Phase 2: new entries must belong to a driver profile.
  if (!input.driverId) throw new AppError('invalid', 'driver_required')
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
  // Editing never silently assigns: keep the entry's driver unless the
  // caller explicitly passes one (Phase 4 assign is the explicit path).
  const effective = { ...input, driverId: input.driverId ?? existing.driverId ?? null }
  await assertEntryAllowed(effective, id)
  const fields = entryFields(effective)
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

export interface LegacyAssignCounts {
  entries: number
  logs: number
  transactions: number
  total: number
}

/**
 * Legacy (pre-profile) records of one vehicle that can be stamped with a
 * driver: unstamped entries/logs of the vehicle, plus unstamped
 * driver-paid expenses on the vehicle's account. Preview counts only —
 * nothing is assigned until assignLegacyToDriver is called explicitly.
 */
export async function countLegacyUnassigned(
  vehicleId: string,
  vehicleAccountId: string,
): Promise<LegacyAssignCounts> {
  const [entries, logs, transactions] = await Promise.all([
    listDriverEntries(vehicleId),
    listVehicleLogs({ from: null, to: null }, vehicleId),
    listLedgerTransactions({ from: null, to: null }),
  ])
  const entryCount = entries.filter((entry) => !entry.driverId).length
  const logCount = logs.filter((log) => !log.driverId).length
  const txnCount = transactions.filter(
    (txn) =>
      !txn.driverId &&
      txn.type === 'expense' &&
      (txn.driverPaidLkr ?? 0) > 0 &&
      (txn.vehicleId === vehicleId || (!txn.vehicleId && txn.accountId === vehicleAccountId)),
  ).length
  return {
    entries: entryCount,
    logs: logCount,
    transactions: txnCount,
    total: entryCount + logCount + txnCount,
  }
}

/**
 * Stamp every legacy record of the vehicle with the chosen driver profile.
 * Explicit admin/manager action only (UI confirms with counts first);
 * audited. Linked rent transactions follow their log's driver.
 */
export async function assignLegacyToDriver(
  vehicleId: string,
  vehicleAccountId: string,
  driverId: string,
  actorUid: string,
): Promise<LegacyAssignCounts> {
  const db = getDb()
  const [entries, logs, transactions] = await Promise.all([
    listDriverEntries(vehicleId),
    listVehicleLogs({ from: null, to: null }, vehicleId),
    listLedgerTransactions({ from: null, to: null }),
  ])
  const legacyEntries = entries.filter((entry) => !entry.driverId)
  const legacyLogs = logs.filter((log) => !log.driverId)
  const legacyTxns = transactions.filter(
    (txn) =>
      !txn.driverId &&
      ((txn.type === 'expense' &&
        (txn.driverPaidLkr ?? 0) > 0 &&
        (txn.vehicleId === vehicleId ||
          (!txn.vehicleId && txn.accountId === vehicleAccountId))) ||
        (txn.linkedVehicleLogId != null &&
          legacyLogs.some((log) => log.id === txn.linkedVehicleLogId))),
  )
  const counts: LegacyAssignCounts = {
    entries: legacyEntries.length,
    logs: legacyLogs.length,
    transactions: legacyTxns.filter((txn) => txn.type === 'expense').length,
    total: 0,
  }
  counts.total = counts.entries + counts.logs + counts.transactions

  const updates: { collection: string; id: string }[] = [
    ...legacyEntries.map((row) => ({ collection: ENTRIES, id: row.id })),
    ...legacyLogs.map((row) => ({ collection: 'vehicleLogs', id: row.id })),
    ...legacyTxns.map((row) => ({ collection: 'transactions', id: row.id })),
  ]
  for (let i = 0; i < updates.length; i += 400) {
    const batch = writeBatch(db)
    for (const row of updates.slice(i, i + 400)) {
      batch.update(doc(db, row.collection, row.id), {
        driverId,
        ...(row.collection === 'transactions' ? { vehicleId } : {}),
        updatedAt: serverNow(),
      })
    }
    await batch.commit()
  }
  await writeAudit({
    actorUid,
    action: 'driverAccount.assignLegacy',
    collection: ENTRIES,
    docId: vehicleId,
    after: { vehicleId, driverId, counts },
  })
  return counts
}
