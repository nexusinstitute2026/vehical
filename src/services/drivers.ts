import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore'
import { getDb } from '@/lib/firebase'
import { AppError } from '@/lib/errors'
import type { DriverProfileInput } from '@/domain/schemas'
import { serverNow } from '@/services/users'
import { writeAudit } from '@/services/audit'
import type { DriverProfile } from '@/types/models'

const DRIVERS = 'drivers'

function mapDriver(snap: QueryDocumentSnapshot): DriverProfile {
  return { id: snap.id, ...(snap.data() as Omit<DriverProfile, 'id'>) }
}

function driverFields(input: DriverProfileInput) {
  return {
    name: input.name.trim(),
    phone: input.phone?.trim() ?? '',
    notes: input.notes?.trim() ?? '',
    securityDepositTargetLkr: input.securityDepositTargetLkr ?? null,
    isActive: input.isActive !== false,
  }
}

/** Live driver profiles, name order. Manager read / admin write only (rules). */
export async function listDrivers(includeInactive = false): Promise<DriverProfile[]> {
  // orderBy only (no where) so no composite index is needed; soft-deleted
  // profiles are filtered in memory, like the catalog collections.
  const snap = await getDocs(query(collection(getDb(), DRIVERS), orderBy('name')))
  const rows = snap.docs.map(mapDriver).filter((row) => !row.deletedAt)
  return includeInactive ? rows : rows.filter((row) => row.isActive !== false)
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
  const fields = driverFields(input)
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
  const fields = driverFields(input)
  const db = getDb()
  const batch = writeBatch(db)
  batch.update(doc(db, DRIVERS, id), { ...fields, updatedAt: serverNow() })
  // Keep the legacy display name/phone on assigned vehicles in sync.
  const vehicles = await getDocs(
    query(collection(db, 'vehicles'), where('currentDriverId', '==', id)),
  )
  for (const vehicle of vehicles.docs) {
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
    before: existing,
    after: fields,
  })
}

/** Deactivate/reactivate. History and balances are never deleted. */
export async function setDriverActive(
  id: string,
  isActive: boolean,
  actorUid: string,
): Promise<void> {
  await updateDoc(doc(getDb(), DRIVERS, id), { isActive, updatedAt: serverNow() })
  await writeAudit({
    actorUid,
    action: isActive ? 'driver.activate' : 'driver.deactivate',
    collection: DRIVERS,
    docId: id,
    after: { isActive },
  })
}
