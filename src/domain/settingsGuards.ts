import { AppError } from '@/lib/errors'
import type { AppUser } from '@/types/models'

export function normalizeVehicleId(plateNumber: string): string {
  return plateNumber.replace(/\s+/g, '').toUpperCase()
}

export function isActiveAdmin(user: Pick<AppUser, 'role' | 'isActive'>): boolean {
  return user.role === 'admin' && user.isActive !== false
}

export function countActiveAdmins(users: readonly Pick<AppUser, 'role' | 'isActive'>[]): number {
  return users.filter(isActiveAdmin).length
}

/**
 * Prevents an admin from locking themselves out or removing the last active
 * admin from the app. Pure check so both UI and services share the same rules.
 */
export function checkUserUpdateGuard(
  targetUid: string,
  patch: Partial<Pick<AppUser, 'role' | 'isActive'>>,
  actorUid: string,
  users: readonly Pick<AppUser, 'uid' | 'role' | 'isActive'>[],
): 'ok' | 'self_lockout' | 'last_admin' {
  const target = users.find((u) => u.uid === targetUid)
  if (!target) return 'ok'

  const roleChanging = patch.role !== undefined && patch.role !== target.role
  const activeChanging =
    patch.isActive !== undefined && (patch.isActive !== false) !== (target.isActive !== false)

  if (targetUid === actorUid && (roleChanging || activeChanging)) {
    return 'self_lockout'
  }

  const nextRole = patch.role ?? target.role
  const nextActive = patch.isActive ?? target.isActive
  const wasActiveAdmin = isActiveAdmin(target)
  const willBeActiveAdmin = isActiveAdmin({ role: nextRole, isActive: nextActive })

  if (wasActiveAdmin && !willBeActiveAdmin && countActiveAdmins(users) <= 1) {
    return 'last_admin'
  }

  return 'ok'
}

export function assertCanUpdateUser(
  targetUid: string,
  patch: Partial<Pick<AppUser, 'role' | 'isActive'>>,
  actorUid: string,
  users: readonly Pick<AppUser, 'uid' | 'role' | 'isActive'>[],
): void {
  const result = checkUserUpdateGuard(targetUid, patch, actorUid, users)
  if (result === 'self_lockout') {
    throw new AppError('self_lockout', 'You cannot change your own role or active status.')
  }
  if (result === 'last_admin') {
    throw new AppError('last_admin', 'At least one active admin is required.')
  }
}
