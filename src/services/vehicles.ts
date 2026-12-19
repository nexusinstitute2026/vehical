import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore'
import { getDb } from '@/lib/firebase'
import { AppError } from '@/lib/errors'
import {
  driverStatus,
  isEntityActive,
  statusFields,
  vehicleReferenceNames,
  vehicleRemoveBlocker,
  vehicleStatus,
  type VehicleReferences,
  type VehicleStatus,
} from '@/domain/entityStatus'
import { serverNow } from '@/services/users'
import { writeAudit } from '@/services/audit'
import type { Vehicle } from '@/types/models'

const VEHICLES = 'vehicles'

/**
 * Modular CRUD Phase 2: vehicles service (split out of catalog.ts, which
 * re-exports these so existing imports keep working).
 * - create never silently overwrites an existing plate id (existence check)
 * - status active|inactive|hidden with isActive written in sync
 * - remove is soft delete only (deletedAt), blocked by live references
 * - every write is audited with before/after
 * - the legacy securityDepositTargetLkr is never written here; it stays on
 *   old docs as a read-only fallback (the driver profile target wins)
 */

function mapVehicle(id: string, data: Record<string, unknown>): Vehicle {
  return { id, ...(data as Omit<Vehicle, 'id'>) }
}

/** Plain snapshot for audit before/after (timestamps dropped by Firestore). */
function auditSnapshot(vehicle: Vehicle) {
  return {
    plateNumber: vehicle.plateNumber,
    accountId: vehicle.accountId,
    currentDriverId: vehicle.currentDriverId ?? null,
    driverName: vehicle.driverName,
    driverPhone: vehicle.driverPhone ?? null,
    status: vehicleStatus(vehicle),
    isActive: vehicleStatus(vehicle) === 'active',
    deletedAt: vehicle.deletedAt ? 'set' : null,
  }
}

export async function listVehicles(
  includeInactive = false,
  options: { includeRemoved?: boolean } = {},
): Promise<Vehicle[]> {
  const snap = await getDocs(query(collection(getDb(), VEHICLES), orderBy('plateNumber')))
  const rows = snap.docs
    .map((d) => mapVehicle(d.id, d.data()))
    .filter((v) => options.includeRemoved || !v.deletedAt)
  return includeInactive ? rows : rows.filter((v) => isEntityActive(v))
}

export function watchVehicles(
  onChange: (rows: Vehicle[]) => void,
  onError?: (error: unknown) => void,
): Unsubscribe {
  return onSnapshot(
    query(collection(getDb(), VEHICLES), orderBy('plateNumber')),
    (snap) => {
      onChange(
        snap.docs
          .map((d) => mapVehicle(d.id, d.data()))
          .filter((v) => isEntityActive(v)),
      )
    },
    (error) => onError?.(error),
  )
}

export async function getVehicle(id: string): Promise<Vehicle | null> {
  const snap = await getDoc(doc(getDb(), VEHICLES, id))
  if (!snap.exists()) return null
  return mapVehicle(snap.id, snap.data())
}

/** Plan v2 Phase 1: one driver drives at most one active vehicle. */
export function driverAlreadyAssigned(
  vehicles: { id: string; currentDriverId?: string | null; status?: string | null; isActive?: boolean | null; deletedAt?: unknown }[],
  driverId: string,
  exceptVehicleId?: string,
): boolean {
  return vehicles.some(
    (vehicle) =>
      vehicle.currentDriverId === driverId &&
      isEntityActive(vehicle) &&
      vehicle.id !== exceptVehicleId,
  )
}

async function assertDriverFree(driverId: string, exceptVehicleId?: string) {
  const vehicles = await listVehicles(true)
  if (driverAlreadyAssigned(vehicles, driverId, exceptVehicleId)) {
    throw new AppError('driver_already_assigned')
  }
}

/** Only an active driver profile may be newly assigned to a vehicle. */
async function assertDriverActive(driverId: string) {
  const snap = await getDoc(doc(getDb(), 'drivers', driverId))
  if (!snap.exists() || snap.data().deletedAt) throw new AppError('not_found')
  if (driverStatus(snap.data()) !== 'active') {
    throw new AppError('driver_not_active')
  }
  return snap.data() as { name: string; phone: string }
}

export interface VehicleWriteInput {
  accountId: string
  currentDriverId?: string | null
  /** Display name (legacy driverName field), kept in sync from the profile. */
  driverName: string
  driverPhone?: string | null
  status?: VehicleStatus
  actorUid: string
}

export async function createVehicle(
  input: VehicleWriteInput & { plateNumber: string },
): Promise<string> {
  const id = input.plateNumber.replace(/\s+/g, '').toUpperCase()
  const ref = doc(getDb(), VEHICLES, id)
  const existing = await getDoc(ref)
  if (existing.exists()) throw new AppError('already_exists')
  const status: VehicleStatus = input.status ?? 'active'
  let driverName = input.driverName.trim()
  let driverPhone = input.driverPhone?.trim() ? input.driverPhone.trim() : null
  if (input.currentDriverId) {
    const profile = await assertDriverActive(input.currentDriverId)
    if (status === 'active') await assertDriverFree(input.currentDriverId, id)
    driverName = profile.name
    driverPhone = profile.phone ? profile.phone : null
  }
  const fields = {
    plateNumber: input.plateNumber.trim().toUpperCase(),
    accountId: input.accountId,
    currentDriverId: input.currentDriverId ?? null,
    driverName,
    driverPhone,
    ...statusFields(status),
  }
  await setDoc(ref, {
    ...fields,
    createdAt: serverNow(),
    updatedAt: serverNow(),
    createdBy: input.actorUid,
    deletedAt: null,
  })
  await writeAudit({
    actorUid: input.actorUid,
    action: 'vehicle.create',
    collection: VEHICLES,
    docId: id,
    before: null,
    after: fields,
  })
  return id
}

/**
 * Edit plate-independent fields: income account (old logs keep the account
 * stamped on them), current driver (active profiles only when newly
 * assigned), display name/phone and status. The plate (document id) never
 * changes, and the legacy deposit target is never written.
 */
export async function updateVehicle(
  vehicleId: string,
  input: VehicleWriteInput,
): Promise<void> {
  const existing = await getVehicle(vehicleId)
  if (!existing || existing.deletedAt) throw new AppError('not_found')
  const status: VehicleStatus = input.status ?? vehicleStatus(existing)
  const nextDriverId = input.currentDriverId ?? null
  let driverName = input.driverName.trim()
  let driverPhone = input.driverPhone?.trim() ? input.driverPhone.trim() : null
  if (nextDriverId && nextDriverId !== (existing.currentDriverId ?? null)) {
    const profile = await assertDriverActive(nextDriverId)
    driverName = profile.name
    driverPhone = profile.phone ? profile.phone : null
  }
  if (nextDriverId && status === 'active') {
    // One active vehicle per driver, also when reactivating via edit.
    await assertDriverFree(nextDriverId, vehicleId)
  }
  const fields = {
    accountId: input.accountId,
    currentDriverId: nextDriverId,
    driverName,
    driverPhone,
    ...statusFields(status),
  }
  await updateDoc(doc(getDb(), VEHICLES, vehicleId), {
    ...fields,
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid: input.actorUid,
    action: 'vehicle.update',
    collection: VEHICLES,
    docId: vehicleId,
    before: auditSnapshot(existing),
    after: fields,
  })
}

/** Deactivate / reactivate / hide / unhide, isActive kept in sync. */
export async function setVehicleStatus(
  vehicleId: string,
  status: VehicleStatus,
  actorUid: string,
): Promise<void> {
  const existing = await getVehicle(vehicleId)
  if (!existing || existing.deletedAt) throw new AppError('not_found')
  if (status === 'active' && existing.currentDriverId) {
    await assertDriverFree(existing.currentDriverId, vehicleId)
  }
  const fields = statusFields(status)
  await updateDoc(doc(getDb(), VEHICLES, vehicleId), {
    ...fields,
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: `vehicle.status.${status}`,
    collection: VEHICLES,
    docId: vehicleId,
    before: auditSnapshot(existing),
    after: fields,
  })
}

/** Legacy toggle kept for compatibility: deactivate = inactive. */
export async function setVehicleActive(
  vehicleId: string,
  isActive: boolean,
  actorUid: string,
): Promise<void> {
  await setVehicleStatus(vehicleId, isActive ? 'active' : 'inactive', actorUid)
}

/**
 * Live references for the remove guard. Each history check is a limit(1)
 * query on (vehicleId, deletedAt) — composite indexes in
 * firestore.indexes.json. Soft-deleted history does not block. Users have
 * no deletedAt; any login still linked to the vehicle blocks. Loans carry
 * no vehicleId field, so they never reference a vehicle.
 */
export async function vehicleReferences(vehicleId: string): Promise<VehicleReferences> {
  const db = getDb()
  const hasLive = async (collectionName: string) => {
    const snap = await getDocs(
      query(
        collection(db, collectionName),
        where('vehicleId', '==', vehicleId),
        where('deletedAt', '==', null),
        limit(1),
      ),
    )
    return !snap.empty
  }
  const hasLinkedUser = async () => {
    const snap = await getDocs(
      query(collection(db, 'users'), where('vehicleId', '==', vehicleId), limit(1)),
    )
    return !snap.empty
  }
  const [hasVehicleLogs, hasTransactions, hasDriverAccountEntries, hasReminders, hasLinkedUsers] =
    await Promise.all([
      hasLive('vehicleLogs'),
      hasLive('transactions'),
      hasLive('driverAccountEntries'),
      hasLive('reminders'),
      hasLinkedUser(),
    ])
  return {
    hasVehicleLogs,
    hasTransactions,
    hasDriverAccountEntries,
    hasReminders,
    hasLinkedUsers,
  }
}

/**
 * Remove = soft delete only (deletedAt set, never deleteDoc; rules also
 * refuse a client hard delete). Blocked when live records reference the
 * vehicle — deactivate/hide instead so history stays visible.
 */
export async function removeVehicle(vehicleId: string, actorUid: string): Promise<void> {
  const existing = await getVehicle(vehicleId)
  if (!existing || existing.deletedAt) throw new AppError('not_found')
  const refs = await vehicleReferences(vehicleId)
  if (vehicleRemoveBlocker(refs) === 'history') {
    throw new AppError('vehicle_has_history', undefined, {
      references: vehicleReferenceNames(refs),
    })
  }
  await updateDoc(doc(getDb(), VEHICLES, vehicleId), {
    deletedAt: serverTimestamp(),
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: 'vehicle.remove',
    collection: VEHICLES,
    docId: vehicleId,
    before: auditSnapshot(existing),
    after: { deletedAt: 'set' },
  })
}

/** Phase 11: set/clear the driver's WhatsApp number on an existing vehicle. */
export async function updateVehicleDriverPhone(
  vehicleId: string,
  driverPhone: string,
  actorUid: string,
): Promise<void> {
  const existing = await getVehicle(vehicleId)
  if (!existing || existing.deletedAt) throw new AppError('not_found')
  const value = driverPhone.trim() ? driverPhone.trim() : null
  await updateDoc(doc(getDb(), VEHICLES, vehicleId), {
    driverPhone: value,
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: 'vehicle.driverPhone',
    collection: VEHICLES,
    docId: vehicleId,
    before: { driverPhone: existing.driverPhone ?? null },
    after: { driverPhone: value },
  })
}

/**
 * Assign (or clear) the vehicle's current driver profile. The legacy
 * driverName/driverPhone display fields are synced from the profile so
 * Home WhatsApp reminders and old screens keep working. Only an active
 * driver may be newly assigned (picker rule, enforced here too).
 */
export async function updateVehicleDriver(
  vehicleId: string,
  driver: { id: string; name: string; phone: string } | null,
  actorUid: string,
): Promise<void> {
  const existing = await getVehicle(vehicleId)
  if (!existing || existing.deletedAt) throw new AppError('not_found')
  if (driver && driver.id !== existing.currentDriverId) {
    await assertDriverActive(driver.id)
    if (vehicleStatus(existing) === 'active') {
      await assertDriverFree(driver.id, vehicleId)
    }
  }
  await updateDoc(doc(getDb(), VEHICLES, vehicleId), {
    currentDriverId: driver?.id ?? null,
    ...(driver
      ? { driverName: driver.name, driverPhone: driver.phone ? driver.phone : null }
      : {}),
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: 'vehicle.currentDriver',
    collection: VEHICLES,
    docId: vehicleId,
    before: { currentDriverId: existing.currentDriverId ?? null },
    after: { currentDriverId: driver?.id ?? null },
  })
}
