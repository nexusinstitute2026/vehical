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
import { AppError } from '@/lib/errors'
import { userPatchBlocker, type UserPatch } from '@/domain/userGuards'
import { writeAudit } from '@/services/audit'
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

export async function updateUserRole(
  uid: string,
  role: Role,
  actorUid: string,
): Promise<void> {
  await updateUserFlags(uid, { role }, actorUid)
}

/**
 * Settings-Fix Phase 1: lock-out guards (no self role/active change, never
 * remove the last active admin) + audit before/after on every user write.
 */
export async function updateUserFlags(
  uid: string,
  patch: UserPatch,
  actorUid: string,
): Promise<void> {
  const users = await listUsers()
  const target = users.find((user) => user.uid === uid)
  if (!target) throw new AppError('not_found')
  const blocker = userPatchBlocker(users, actorUid, uid, patch)
  if (blocker) throw new AppError(blocker)
  await updateDoc(doc(getDb(), USERS, uid), { ...patch, updatedAt: serverNow() })
  await writeAudit({
    actorUid,
    action: 'user.update',
    collection: USERS,
    docId: uid,
    before: {
      role: target.role,
      isActive: target.isActive,
      displayName: target.displayName,
      vehicleId: target.vehicleId,
    },
    after: patch,
  })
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
