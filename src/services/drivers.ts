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
  where,
  writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore'
import { getDb } from '@/lib/firebase'
import { AppError } from '@/lib/errors'
import type { DriverProfileInput } from '@/domain/schemas'
import {
  driverRemoveBlocker,
  driverStatus,
  isEntityActive,
  statusFields,
  type DriverReferences,
  type DriverStatus,
} from '@/domain/entityStatus'
import { serverNow } from '@/services/users'
import { writeAudit } from '@/services/audit'
import type { DriverProfile, Vehicle } from '@/types/models'

const DRIVERS = 'drivers'

function mapDriver(snap: QueryDocumentSnapshot): DriverProfile {
  return { id: snap.id, ...(snap.data() as Omit<DriverProfile, 'id'>) }
}

/** Plain snapshot for audit before/after (timestamps dropped by Firestore). */
function auditSnapshot(driver: DriverProfile) {
  return {
    name: driver.name,
    phone: driver.phone,
    notes: driver.notes,
    securityDepositTargetLkr: driver.securityDepositTargetLkr ?? null,
    status: driverStatus(driver),
    isActive: driverStatus(driver) === 'active',
    deletedAt: driver.deletedAt ? 'set' : null,
  }
}

function driverFields(input: DriverProfileInput, status: DriverStatus) {
  return {
    name: input.name.trim(),
    phone: input.phone?.trim() ?? '',
    notes: input.notes?.trim() ?? '',
    securityDepositTargetLkr: input.securityDepositTargetLkr ?? null,
    ...statusFields(status),
  }
}

/**
 * Driver profiles, name order. Manager read / admin write only (rules).
 * Removed (soft-deleted) profiles are filtered client-side unless
 * `includeRemoved` is set — Driver Account uses that so a removed driver
 * with a balance still appears, labelled, and money never disappears.
 */
export async function listDrivers(
  includeInactive = false,
  options: { includeRemoved?: boolean } = {},
): Promise<DriverProfile[]> {
  // orderBy only (no where) so no composite index is needed; soft-deleted
  // profiles are filtered in memory, like the catalog collections.
  const snap = await getDocs(query(collection(getDb(), DRIVERS), orderBy('name')))
  const rows = snap.docs
    .map(mapDriver)
    .filter((row) => options.includeRemoved || !row.deletedAt)
  return includeInactive
    ? rows
    : rows.filter((row) => driverStatus(row) === 'active')
}

export async function getDriver(id: string): Promise<DriverProfile | null> {
  const snap = await getDoc(doc(getDb(), DRIVERS, id))
  if (!snap.exists()) return null
  return { id: snap.id, ...(snap.data() as Omit<DriverProfile, 'id'>) }
}

export async function createDriver(
  input: DriverProfileInput,
  actorUid: string,
): Promise<string> {
  const status: DriverStatus =
    input.status ?? (input.isActive === false ? 'suspended' : 'active')
  const fields = driverFields(input, status)
  // addDoc always mints a fresh id: a create can never silently overwrite
  // an existing profile.
  const ref = await addDoc(collection(getDb(), DRIVERS), {
    ...fields,
    createdAt: serverNow(),
    updatedAt: serverNow(),
    createdBy: actorUid,
    deletedAt: null,
  })
  await writeAudit({
    actorUid,
    action: 'driver.create',
    collection: DRIVERS,
    docId: ref.id,
    before: null,
    after: fields,
  })
  return ref.id
}

export async function updateDriver(
  id: string,
  input: DriverProfileInput,
  actorUid: string,
): Promise<void> {
  const existing = await getDriver(id)
  if (!existing || existing.deletedAt) throw new AppError('not_found')
  // Editing details never changes status by accident: an explicit status in
  // the input wins, otherwise the current status is preserved (and written
  // back, which backfills `status` on legacy docs).
  const status: DriverStatus = input.status ?? driverStatus(existing)
  const fields = driverFields(input, status)
  const db = getDb()
  const batch = writeBatch(db)
  batch.update(doc(db, DRIVERS, id), { ...fields, updatedAt: serverNow() })
  // Keep the legacy display name/phone on assigned vehicles in sync.
  const vehicles = await getDocs(
    query(collection(db, 'vehicles'), where('currentDriverId', '==', id)),
  )
  for (const vehicle of vehicles.docs) {
    if (vehicle.data().deletedAt) continue
    batch.update(vehicle.ref, {
      driverName: fields.name,
      driverPhone: fields.phone ? fields.phone : null,
      updatedAt: serverNow(),
    })
  }
  await batch.commit()
  await writeAudit({
    actorUid,
    action: 'driver.update',
    collection: DRIVERS,
    docId: id,
    before: auditSnapshot(existing),
    after: fields,
  })
}

/** Vehicles (live) whose currentDriverId points at this driver. */
async function assignedVehicles(driverId: string): Promise<Vehicle[]> {
  const snap = await getDocs(
    query(collection(getDb(), 'vehicles'), where('currentDriverId', '==', driverId)),
  )
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<Vehicle, 'id'>) }))
    .filter((vehicle) => !vehicle.deletedAt)
}

/**
 * Live history references for the remove guard. Each check is a limit(1)
 * query on (driverId, deletedAt) — composite indexes in
 * firestore.indexes.json. Soft-deleted history does not block.
 */
export async function driverReferences(driverId: string): Promise<DriverReferences> {
  const db = getDb()
  const hasLive = async (collectionName: string) => {
    const snap = await getDocs(
      query(
        collection(db, collectionName),
        where('driverId', '==', driverId),
        where('deletedAt', '==', null),
        limit(1),
      ),
    )
    return !snap.empty
  }
  const [vehicles, hasVehicleLogs, hasTransactions, hasDriverAccountEntries] =
    await Promise.all([
      assignedVehicles(driverId),
      hasLive('vehicleLogs'),
      hasLive('transactions'),
      hasLive('driverAccountEntries'),
    ])
  return {
    vehicleIds: vehicles.map((vehicle) => vehicle.id),
    hasVehicleLogs,
    hasTransactions,
    hasDriverAccountEntries,
  }
}

function assignedError(vehicles: Vehicle[]): AppError {
  return new AppError('driver_assigned', undefined, {
    vehicles: vehicles.map((vehicle) => ({
      id: vehicle.id,
      plateNumber: vehicle.plateNumber,
      active: isEntityActive(vehicle),
    })),
  })
}

/**
 * Suspend / reactivate / hide / unhide. Suspending or hiding a driver who
 * is assigned to an ACTIVE vehicle is blocked until the owner confirms
 * unassigning (`unassign: true` clears currentDriverId in the same batch;
 * history and balances are untouched).
 */
export async function setDriverStatus(
  id: string,
  status: DriverStatus,
  actorUid: string,
  options: { unassign?: boolean } = {},
): Promise<void> {
  const existing = await getDriver(id)
  if (!existing || existing.deletedAt) throw new AppError('not_found')
  const db = getDb()
  const batch = writeBatch(db)
  let unassignedVehicleIds: string[] = []
  if (status !== 'active') {
    const vehicles = await assignedVehicles(id)
    const activeVehicles = vehicles.filter((vehicle) => isEntityActive(vehicle))
    if (activeVehicles.length > 0 && !options.unassign) {
      throw assignedError(activeVehicles)
    }
    if (options.unassign) {
      unassignedVehicleIds = activeVehicles.map((vehicle) => vehicle.id)
      for (const vehicle of activeVehicles) {
        batch.update(doc(db, 'vehicles', vehicle.id), {
          currentDriverId: null,
          updatedAt: serverNow(),
        })
      }
    }
  }
  const fields = statusFields(status)
  batch.update(doc(db, DRIVERS, id), { ...fields, updatedAt: serverNow() })
  await batch.commit()
  await writeAudit({
    actorUid,
    action: `driver.status.${status}`,
    collection: DRIVERS,
    docId: id,
    before: auditSnapshot(existing),
    after: { ...fields, unassignedVehicleIds },
  })
}

/** Legacy toggle kept for compatibility: deactivate = suspend. */
export async function setDriverActive(
  id: string,
  isActive: boolean,
  actorUid: string,
): Promise<void> {
  await setDriverStatus(id, isActive ? 'active' : 'suspended', actorUid)
}

/**
 * Remove = soft delete only (deletedAt set, never deleteDoc; rules also
 * refuse a client hard delete). Blocked when live history references the
 * driver — suspend/hide instead so money stays visible. A vehicle
 * assignment blocks until unassign is confirmed.
 */
export async function removeDriver(
  id: string,
  actorUid: string,
  options: { unassign?: boolean } = {},
): Promise<void> {
  const existing = await getDriver(id)
  if (!existing || existing.deletedAt) throw new AppError('not_found')
  const refs = await driverReferences(id)
  const blocker = driverRemoveBlocker(refs, options)
  if (blocker === 'history') {
    throw new AppError('driver_has_history', undefined, {
      references: [
        ...(refs.hasVehicleLogs ? ['vehicleLogs'] : []),
        ...(refs.hasTransactions ? ['transactions'] : []),
        ...(refs.hasDriverAccountEntries ? ['driverAccountEntries'] : []),
      ],
    })
  }
  if (blocker === 'assigned') {
    throw assignedError(await assignedVehicles(id))
  }
  const db = getDb()
  const batch = writeBatch(db)
  if (options.unassign) {
    for (const vehicleId of refs.vehicleIds) {
      batch.update(doc(db, 'vehicles', vehicleId), {
        currentDriverId: null,
        updatedAt: serverNow(),
      })
    }
  }
  batch.update(doc(db, DRIVERS, id), {
    deletedAt: serverTimestamp(),
    updatedAt: serverNow(),
  })
  await batch.commit()
  await writeAudit({
    actorUid,
    action: 'driver.remove',
    collection: DRIVERS,
    docId: id,
    before: auditSnapshot(existing),
    after: { deletedAt: 'set', unassignedVehicleIds: options.unassign ? refs.vehicleIds : [] },
  })
}
