import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore'
import { getDb } from '@/lib/firebase'
import { AppError } from '@/lib/errors'
import { normalizeVehicleId } from '@/domain/settingsGuards'
import { writeAudit } from '@/services/audit'
import { serverNow } from '@/services/users'
import type { Account, AccountType, Vehicle } from '@/types/models'

const ACCOUNTS = 'accounts'
const VEHICLES = 'vehicles'

export async function listAccounts(includeInactive = false): Promise<Account[]> {
  const snap = await getDocs(query(collection(getDb(), ACCOUNTS), orderBy('name')))
  const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Account, 'id'>) }))
  return includeInactive ? rows : rows.filter((a) => a.isActive !== false)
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
          .filter((a) => a.isActive !== false),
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
  const db = getDb()
  const ref = doc(db, ACCOUNTS, input.id)
  await runTransaction(db, async (tx) => {
    const existing = await tx.get(ref)
    if (existing.exists()) {
      throw new AppError('already_exists', `Account "${input.id}" already exists.`, {
        collection: ACCOUNTS,
        docId: input.id,
      })
    }
    tx.set(ref, {
      name: input.name,
      type: input.type,
      openingBalanceLkr: input.openingBalanceLkr ?? null,
      openingBalanceDate: input.openingBalanceDate ?? null,
      isActive: true,
      createdAt: serverNow(),
      updatedAt: serverNow(),
      createdBy: input.actorUid,
      deletedAt: null,
    })
  })
  await writeAudit({
    actorUid: input.actorUid,
    action: 'account.create',
    collection: ACCOUNTS,
    docId: input.id,
    before: null,
    after: {
      name: input.name,
      type: input.type,
      openingBalanceLkr: input.openingBalanceLkr ?? null,
      openingBalanceDate: input.openingBalanceDate ?? null,
      isActive: true,
    },
  })
}

/** Phase 5: set/clear an account opening balance (admin-only by rules). */
export async function updateAccountOpeningBalance(
  accountId: string,
  openingBalanceLkr: number | null,
  openingBalanceDate: string | null,
  actorUid?: string,
): Promise<void> {
  const ref = doc(getDb(), ACCOUNTS, accountId)
  const snap = await getDoc(ref)
  const before = snap.exists()
    ? {
        openingBalanceLkr: (snap.data() as Partial<Account>).openingBalanceLkr ?? null,
        openingBalanceDate: (snap.data() as Partial<Account>).openingBalanceDate ?? null,
      }
    : null
  await updateDoc(ref, {
    openingBalanceLkr,
    openingBalanceDate,
    updatedAt: serverNow(),
  })
  if (actorUid) {
    await writeAudit({
      actorUid,
      action: 'account.openingBalance',
      collection: ACCOUNTS,
      docId: accountId,
      before,
      after: { openingBalanceLkr, openingBalanceDate },
    })
  }
}

export async function updateAccount(
  accountId: string,
  patch: Partial<Pick<Account, 'name' | 'type'>>,
  actorUid: string,
): Promise<void> {
  const ref = doc(getDb(), ACCOUNTS, accountId)
  const snap = await getDoc(ref)
  if (!snap.exists()) {
    throw new AppError('not_found', `Account "${accountId}" was not found.`)
  }
  const prev = snap.data() as Partial<Account>
  const update: Partial<Pick<Account, 'name' | 'type'>> = {}
  const before: Record<string, unknown> = {}
  const after: Record<string, unknown> = {}
  if (patch.name !== undefined) {
    const trimmed = patch.name.trim()
    update.name = trimmed
    before.name = prev.name ?? null
    after.name = trimmed
  }
  if (patch.type !== undefined) {
    update.type = patch.type
    before.type = prev.type ?? null
    after.type = patch.type
  }
  if (Object.keys(update).length === 0) return
  await updateDoc(ref, { ...update, updatedAt: serverNow() })
  await writeAudit({
    actorUid,
    action: 'account.update',
    collection: ACCOUNTS,
    docId: accountId,
    before,
    after,
  })
}

export async function setAccountActive(
  accountId: string,
  isActive: boolean,
  actorUid?: string,
): Promise<void> {
  const ref = doc(getDb(), ACCOUNTS, accountId)
  const snap = await getDoc(ref)
  const before = snap.exists() ? { isActive: (snap.data() as Partial<Account>).isActive !== false } : null
  await updateDoc(ref, { isActive, updatedAt: serverNow() })
  if (actorUid) {
    await writeAudit({
      actorUid,
      action: 'account.update',
      collection: ACCOUNTS,
      docId: accountId,
      before,
      after: { isActive },
    })
  }
}

export async function listVehicles(includeInactive = false): Promise<Vehicle[]> {
  const snap = await getDocs(query(collection(getDb(), VEHICLES), orderBy('plateNumber')))
  const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Vehicle, 'id'>) }))
  return includeInactive ? rows : rows.filter((v) => v.isActive !== false)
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
          .filter((v) => v.isActive !== false),
      )
    },
    (error) => onError?.(error),
  )
}

export async function createVehicle(input: {
  plateNumber: string
  accountId: string
  driverName: string
  driverPhone?: string
  securityDepositTargetLkr?: number | null
  actorUid: string
}): Promise<void> {
  const id = normalizeVehicleId(input.plateNumber)
  const normalizedPlate = input.plateNumber.trim().toUpperCase()
  const normalizedDriverName = input.driverName.trim()
  const normalizedPhone = input.driverPhone?.trim() ? input.driverPhone.trim() : null
  const db = getDb()
  const ref = doc(db, VEHICLES, id)

  await runTransaction(db, async (tx) => {
    const existing = await tx.get(ref)
    if (existing.exists()) {
      throw new AppError('already_exists', `Vehicle "${normalizedPlate}" already exists.`, {
        collection: VEHICLES,
        docId: id,
      })
    }
    tx.set(ref, {
      plateNumber: normalizedPlate,
      accountId: input.accountId,
      driverName: normalizedDriverName,
      driverPhone: normalizedPhone,
      securityDepositTargetLkr: input.securityDepositTargetLkr ?? null,
      isActive: true,
      createdAt: serverNow(),
      updatedAt: serverNow(),
      createdBy: input.actorUid,
      deletedAt: null,
    })
  })
  await writeAudit({
    actorUid: input.actorUid,
    action: 'vehicle.create',
    collection: VEHICLES,
    docId: id,
    before: null,
    after: {
      plateNumber: normalizedPlate,
      accountId: input.accountId,
      driverName: normalizedDriverName,
      driverPhone: normalizedPhone,
      securityDepositTargetLkr: input.securityDepositTargetLkr ?? null,
      isActive: true,
    },
  })
}

export async function updateVehicle(
  vehicleId: string,
  patch: Partial<Pick<Vehicle, 'accountId' | 'driverName'>>,
  actorUid: string,
): Promise<void> {
  const ref = doc(getDb(), VEHICLES, vehicleId)
  const snap = await getDoc(ref)
  if (!snap.exists()) {
    throw new AppError('not_found', `Vehicle "${vehicleId}" was not found.`)
  }
  const prev = snap.data() as Partial<Vehicle>
  const update: Partial<Pick<Vehicle, 'accountId' | 'driverName'>> = {}
  const before: Record<string, unknown> = {}
  const after: Record<string, unknown> = {}
  if (patch.accountId !== undefined) {
    update.accountId = patch.accountId
    before.accountId = prev.accountId ?? null
    after.accountId = patch.accountId
  }
  if (patch.driverName !== undefined) {
    const trimmed = patch.driverName.trim()
    update.driverName = trimmed
    before.driverName = prev.driverName ?? null
    after.driverName = trimmed
  }
  if (Object.keys(update).length === 0) return
  await updateDoc(ref, { ...update, updatedAt: serverNow() })
  await writeAudit({
    actorUid,
    action: 'vehicle.update',
    collection: VEHICLES,
    docId: vehicleId,
    before,
    after,
  })
}

export async function setVehicleActive(
  vehicleId: string,
  isActive: boolean,
  actorUid?: string,
): Promise<void> {
  const ref = doc(getDb(), VEHICLES, vehicleId)
  const snap = await getDoc(ref)
  const before = snap.exists() ? { isActive: (snap.data() as Partial<Vehicle>).isActive !== false } : null
  await updateDoc(ref, { isActive, updatedAt: serverNow() })
  if (actorUid) {
    await writeAudit({
      actorUid,
      action: 'vehicle.update',
      collection: VEHICLES,
      docId: vehicleId,
      before,
      after: { isActive },
    })
  }
}

/** Phase 3: set/clear the security-deposit target on an existing vehicle. */
export async function updateVehicleDepositTarget(
  vehicleId: string,
  securityDepositTargetLkr: number | null,
  actorUid?: string,
): Promise<void> {
  const ref = doc(getDb(), VEHICLES, vehicleId)
  const snap = await getDoc(ref)
  const before = snap.exists()
    ? { securityDepositTargetLkr: (snap.data() as Partial<Vehicle>).securityDepositTargetLkr ?? null }
    : null
  await updateDoc(ref, {
    securityDepositTargetLkr,
    updatedAt: serverNow(),
  })
  if (actorUid) {
    await writeAudit({
      actorUid,
      action: 'vehicle.depositTarget',
      collection: VEHICLES,
      docId: vehicleId,
      before,
      after: { securityDepositTargetLkr },
    })
  }
}

/** Phase 11: set/clear the driver's WhatsApp number on an existing vehicle. */
export async function updateVehicleDriverPhone(
  vehicleId: string,
  driverPhone: string,
  actorUid?: string,
): Promise<void> {
  const normalized = driverPhone.trim() ? driverPhone.trim() : null
  const ref = doc(getDb(), VEHICLES, vehicleId)
  const snap = await getDoc(ref)
  const before = snap.exists() ? { driverPhone: (snap.data() as Partial<Vehicle>).driverPhone ?? null } : null
  await updateDoc(ref, {
    driverPhone: normalized,
    updatedAt: serverNow(),
  })
  if (actorUid) {
    await writeAudit({
      actorUid,
      action: 'vehicle.driverPhone',
      collection: VEHICLES,
      docId: vehicleId,
      before,
      after: { driverPhone: normalized },
    })
  }
}
