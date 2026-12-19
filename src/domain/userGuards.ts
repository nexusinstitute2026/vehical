import type { AppUser, Role } from '@/types/models'

export type UserPatch = Partial<Pick<AppUser, 'role' | 'isActive' | 'displayName' | 'vehicleId'>>

/**
 * Settings-Fix Phase 1 lock-out guards (pure, so they are unit-tested):
 * - an admin cannot change their own role or deactivate themselves
 * - the last active admin can never be demoted or deactivated
 * - an active driver login must be linked to a vehicle
 * Returns the blocking reason, or null when the patch is safe.
 */
export function userPatchBlocker(
  users: (Pick<AppUser, 'uid' | 'role' | 'isActive'> & {
    vehicleId?: string | null
  })[],
  actorUid: string,
  targetUid: string,
  patch: UserPatch,
): 'self_change' | 'last_admin' | 'driver_vehicle_required' | null {
  const target = users.find((user) => user.uid === targetUid)
  if (!target) return null
  const roleChanges = patch.role !== undefined && patch.role !== target.role
  const deactivates = patch.isActive === false && target.isActive !== false
  if (actorUid === targetUid && (roleChanges || deactivates)) {
    return 'self_change'
  }
  const losesAdmin =
    target.role === 'admin' &&
    target.isActive !== false &&
    ((patch.role !== undefined && patch.role !== 'admin') || deactivates)
  if (losesAdmin) {
    const otherActiveAdmins = users.filter(
      (user) =>
        user.uid !== targetUid && user.role === 'admin' && user.isActive !== false,
    )
    if (otherActiveAdmins.length === 0) return 'last_admin'
  }
  // An active driver login must be linked to a vehicle (Add day / My
  // earnings are scoped by it). Only checked when the patch touches
  // role/active/vehicle, so a display-name edit is never blocked by a
  // pre-existing unlinked driver.
  if (
    patch.role !== undefined ||
    patch.isActive !== undefined ||
    patch.vehicleId !== undefined
  ) {
    const nextRole = patch.role ?? target.role
    const nextActive = patch.isActive ?? target.isActive !== false
    const nextVehicleId =
      patch.vehicleId !== undefined ? patch.vehicleId : target.vehicleId
    if (nextRole === 'driver' && nextActive && !nextVehicleId) {
      return 'driver_vehicle_required'
    }
  }
  return null
}

export type { Role }
