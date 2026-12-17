import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore'
import { getDb } from '@/lib/firebase'
import type { AppUser, Role } from '@/types/models'

const USERS = 'users'

export function serverNow(): Timestamp {
  return serverTimestamp() as unknown as Timestamp
}

export async function fetchProfile(uid: string): Promise<AppUser | null> {
  const snap = await getDoc(doc(getDb(), USERS, uid))
  if (!snap.exists()) return null
  const data = snap.data() as Omit<AppUser, 'uid'>
  return { uid, ...data }
}

export function watchProfile(
  uid: string,
  onChange: (profile: AppUser | null) => void,
  onError?: (error: unknown) => void,
): Unsubscribe {
  return onSnapshot(
    doc(getDb(), USERS, uid),
    (snap) => {
      if (!snap.exists()) {
        onChange(null)
        return
      }
      onChange({ uid, ...(snap.data() as Omit<AppUser, 'uid'>) })
    },
    (error) => onError?.(error),
  )
}

export async function listUsers(): Promise<AppUser[]> {
  const snap = await getDocs(query(collection(getDb(), USERS), orderBy('displayName')))
  return snap.docs.map((d) => ({ uid: d.id, ...(d.data() as Omit<AppUser, 'uid'>) }))
}

export async function updateUserRole(uid: string, role: Role): Promise<void> {
  await updateDoc(doc(getDb(), USERS, uid), { role, updatedAt: serverNow() })
}

export async function updateUserFlags(
  uid: string,
  patch: Partial<Pick<AppUser, 'role' | 'isActive' | 'displayName' | 'vehicleId'>>,
): Promise<void> {
  await updateDoc(doc(getDb(), USERS, uid), { ...patch, updatedAt: serverNow() })
}

/** Used by the seed script; the UI never creates profiles (roles come from an admin). */
export async function createUserProfile(profile: AppUser): Promise<void> {
  const { uid, ...rest } = profile
  await setDoc(doc(getDb(), USERS, uid), {
    ...rest,
    createdAt: serverNow(),
    updatedAt: serverNow(),
    deletedAt: null,
  })
}
