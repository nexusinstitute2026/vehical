import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore'
import { getDb } from '@/lib/firebase'
import { AppError } from '@/lib/errors'
import { driverStatus, isEntityActive } from '@/domain/entityStatus'
import { serverNow } from '@/services/users'
import { writeAudit } from '@/services/audit'
import type { Account, AccountType, Vehicle } from '@/types/models'

const ACCOUNTS = 'accounts'
const VEHICLES = 'vehicles'

/**
 * Catalog safety (Settings-Fix Phase 1 pieces that touch Phase 1):
 * - create never silently overwrites an existing id (existence check first)
 * - every write is audited with before/after when the actor is known
 * - list/watch filter soft-deleted rows client-side (old docs may lack
 *   the deletedAt field)
 */

export async function listAccounts(includeInactive = false): Promise<Account[]> {
  const snap = await getDocs(query(collection(getDb(), ACCOUNTS), orderBy('name')))
  const rows = snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<Account, 'id'>) }))
    .filter((a) => !a.deletedAt)
  return includeInactive ? rows : rows.filter((a) => isEntityActive(a))
}

export function watchAccounts(
  onChange: (rows: Account[]) => void,
  onError?: (error: unknown) => void,
): Unsubscribe {
  return onSnapshot(
    query(collection(getDb(), ACCOUNTS), orderBy('name')),
    (snap) => {
      onChange(
        snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Account, 'id'>) }))
          .filter((a) => isEntityActive(a)),
      )
    },
    (error) => onError?.(error),
  )
}

export async function createAccount(input: {
  id: string
  name: string
  type: AccountType
  openingBalanceLkr?: number | null
  openingBalanceDate?: string | null
  actorUid: string
}): Promise<void> {
  const ref = doc(getDb(), ACCOUNTS, input.id)
  const existing = await getDoc(ref)
  if (existing.exists()) throw new AppError('already_exists')
  const fields = {
    name: input.name,
    type: input.type,
    openingBalanceLkr: input.openingBalanceLkr ?? null,
    openingBalanceDate: input.openingBalanceDate ?? null,
    isActive: true,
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
    action: 'account.create',
    collection: ACCOUNTS,
    docId: input.id,
    before: null,
    after: fields,
  })
}

/** Phase 5: set/clear an account opening balance (admin-only by rules). */
export async function updateAccountOpeningBalance(
  accountId: string,
  openingBalanceLkr: number | null,
  openingBalanceDate: string | null,
  actorUid: string,
): Promise<void> {
  const ref = doc(getDb(), ACCOUNTS, accountId)
  const before = await getDoc(ref)
  if (!before.exists()) throw new AppError('not_found')
  await updateDoc(ref, {
    openingBalanceLkr,
    openingBalanceDate,
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: 'account.openingBalance',
    collection: ACCOUNTS,
    docId: accountId,
    before: {
      openingBalanceLkr: before.data().openingBalanceLkr ?? null,
      openingBalanceDate: before.data().openingBalanceDate ?? null,
    },
    after: { openingBalanceLkr, openingBalanceDate },
  })
}

export async function setAccountActive(
  accountId: string,
  isActive: boolean,
  actorUid: string,
): Promise<void> {
  const ref = doc(getDb(), ACCOUNTS, accountId)
  const before = await getDoc(ref)
  if (!before.exists()) throw new AppError('not_found')
  await updateDoc(ref, { isActive, updatedAt: serverNow() })
  await writeAudit({
    actorUid,
    action: isActive ? 'account.activate' : 'account.deactivate',
    collection: ACCOUNTS,
    docId: accountId,
    before: { isActive: before.data().isActive !== false },
    after: { isActive },
  })
}

export async function listVehicles(includeInactive = false): Promise<Vehicle[]> {
  const snap = await getDocs(query(collection(getDb(), VEHICLES), orderBy('plateNumber')))
  const rows = snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<Vehicle, 'id'>) }))
    .filter((v) => !v.deletedAt)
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
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Vehicle, 'id'>) }))
          .filter((v) => isEntityActive(v)),
      )
    },
    (error) => onError?.(error),
  )
}

/** Plan v2 Phase 1: one driver drives at most one active vehicle. */
export function driverAlreadyAssigned(
  vehicles: Pick<Vehicle, 'id' | 'currentDriverId' | 'isActive'>[],
  driverId: string,
  exceptVehicleId?: string,
): boolean {
  return vehicles.some(
    (vehicle) =>
      vehicle.currentDriverId === driverId &&
      vehicle.isActive !== false &&
      vehicle.id !== exceptVehicleId,
  )
}

async function assertDriverFree(driverId: string, exceptVehicleId?: string) {
  const vehicles = await listVehicles(true)
  if (driverAlreadyAssigned(vehicles, driverId, exceptVehicleId)) {
    throw new AppError('driver_already_assigned')
  }
}

/** Only an active driver profile may be assigned to a vehicle. */
async function assertDriverActive(driverId: string) {
  const snap = await getDoc(doc(getDb(), 'drivers', driverId))
  if (!snap.exists() || snap.data().deletedAt) throw new AppError('not_found')
  if (driverStatus(snap.data()) !== 'active') {
    throw new AppError('driver_not_active')
  }
}

export async function createVehicle(input: {
  plateNumber: string
  accountId: string
  currentDriverId?: string | null
  driverName: string
  driverPhone?: string
  securityDepositTargetLkr?: number | null
  actorUid: string
}): Promise<void> {
  const id = input.plateNumber.replace(/\s+/g, '').toUpperCase()
  const ref = doc(getDb(), VEHICLES, id)
  const existing = await getDoc(ref)
  if (existing.exists()) throw new AppError('already_exists')
  if (input.currentDriverId) {
    await assertDriverActive(input.currentDriverId)
    await assertDriverFree(input.currentDriverId, id)
  }
  const fields = {
    plateNumber: input.plateNumber.trim().toUpperCase(),
    accountId: input.accountId,
    currentDriverId: input.currentDriverId ?? null,
    driverName: input.driverName.trim(),
    driverPhone: input.driverPhone?.trim() ? input.driverPhone.trim() : null,
    securityDepositTargetLkr: input.securityDepositTargetLkr ?? null,
    isActive: true,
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
}

export async function setVehicleActive(
  vehicleId: string,
  isActive: boolean,
  actorUid: string,
): Promise<void> {
  const ref = doc(getDb(), VEHICLES, vehicleId)
  const before = await getDoc(ref)
  if (!before.exists()) throw new AppError('not_found')
  await updateDoc(ref, { isActive, updatedAt: serverNow() })
  await writeAudit({
    actorUid,
    action: isActive ? 'vehicle.activate' : 'vehicle.deactivate',
    collection: VEHICLES,
    docId: vehicleId,
    before: { isActive: before.data().isActive !== false },
    after: { isActive },
  })
}

/** Phase 3: set/clear the security-deposit target on an existing vehicle. */
export async function updateVehicleDepositTarget(
  vehicleId: string,
  securityDepositTargetLkr: number | null,
  actorUid: string,
): Promise<void> {
  const ref = doc(getDb(), VEHICLES, vehicleId)
  const before = await getDoc(ref)
  if (!before.exists()) throw new AppError('not_found')
  await updateDoc(ref, {
    securityDepositTargetLkr,
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: 'vehicle.depositTarget',
    collection: VEHICLES,
    docId: vehicleId,
    before: { securityDepositTargetLkr: before.data().securityDepositTargetLkr ?? null },
    after: { securityDepositTargetLkr },
  })
}

/** Phase 11: set/clear the driver's WhatsApp number on an existing vehicle. */
export async function updateVehicleDriverPhone(
  vehicleId: string,
  driverPhone: string,
  actorUid: string,
): Promise<void> {
  const ref = doc(getDb(), VEHICLES, vehicleId)
  const before = await getDoc(ref)
  if (!before.exists()) throw new AppError('not_found')
  const value = driverPhone.trim() ? driverPhone.trim() : null
  await updateDoc(ref, {
    driverPhone: value,
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: 'vehicle.driverPhone',
    collection: VEHICLES,
    docId: vehicleId,
    before: { driverPhone: before.data().driverPhone ?? null },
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
  const ref = doc(getDb(), VEHICLES, vehicleId)
  const before = await getDoc(ref)
  if (!before.exists()) throw new AppError('not_found')
  if (driver && driver.id !== before.data().currentDriverId) {
    await assertDriverActive(driver.id)
    await assertDriverFree(driver.id, vehicleId)
  }
  await updateDoc(ref, {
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
    before: { currentDriverId: before.data().currentDriverId ?? null },
    after: { currentDriverId: driver?.id ?? null },
  })
}
