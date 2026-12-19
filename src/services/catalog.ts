import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore'
import { getDb } from '@/lib/firebase'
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
  await setDoc(doc(getDb(), ACCOUNTS, input.id), {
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
}

/** Phase 5: set/clear an account opening balance (admin-only by rules). */
export async function updateAccountOpeningBalance(
  accountId: string,
  openingBalanceLkr: number | null,
  openingBalanceDate: string | null,
): Promise<void> {
  await updateDoc(doc(getDb(), ACCOUNTS, accountId), {
    openingBalanceLkr,
    openingBalanceDate,
    updatedAt: serverNow(),
  })
}

export async function setAccountActive(accountId: string, isActive: boolean): Promise<void> {
  await updateDoc(doc(getDb(), ACCOUNTS, accountId), { isActive, updatedAt: serverNow() })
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
  const id = input.plateNumber.replace(/\s+/g, '').toUpperCase()
  await setDoc(doc(getDb(), VEHICLES, id), {
    plateNumber: input.plateNumber.trim().toUpperCase(),
    accountId: input.accountId,
    driverName: input.driverName.trim(),
    driverPhone: input.driverPhone?.trim() ? input.driverPhone.trim() : null,
    securityDepositTargetLkr: input.securityDepositTargetLkr ?? null,
    isActive: true,
    createdAt: serverNow(),
    updatedAt: serverNow(),
    createdBy: input.actorUid,
    deletedAt: null,
  })
}

export async function setVehicleActive(vehicleId: string, isActive: boolean): Promise<void> {
  await updateDoc(doc(getDb(), VEHICLES, vehicleId), { isActive, updatedAt: serverNow() })
}

/** Phase 11: set/clear the driver's WhatsApp number on an existing vehicle. */
/** Phase 3: set/clear the security-deposit target on an existing vehicle. */
export async function updateVehicleDepositTarget(
  vehicleId: string,
  securityDepositTargetLkr: number | null,
): Promise<void> {
  await updateDoc(doc(getDb(), VEHICLES, vehicleId), {
    securityDepositTargetLkr,
    updatedAt: serverNow(),
  })
}

export async function updateVehicleDriverPhone(
  vehicleId: string,
  driverPhone: string,
): Promise<void> {
  await updateDoc(doc(getDb(), VEHICLES, vehicleId), {
    driverPhone: driverPhone.trim() ? driverPhone.trim() : null,
    updatedAt: serverNow(),
  })
}
