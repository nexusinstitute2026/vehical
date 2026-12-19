import { describe, expect, it } from 'vitest'
import { userPatchBlocker } from './userGuards'

const users = [
  { uid: 'admin1', role: 'admin' as const, isActive: true },
  { uid: 'manager1', role: 'manager' as const, isActive: true },
  { uid: 'driver1', role: 'driver' as const, isActive: true },
]

describe('userPatchBlocker (lock-out guards)', () => {
  it('blocks changing your own role or deactivating yourself', () => {
    expect(userPatchBlocker(users, 'admin1', 'admin1', { role: 'manager' })).toBe('self_change')
    expect(userPatchBlocker(users, 'admin1', 'admin1', { isActive: false })).toBe('self_change')
  })

  it('allows editing your own display name / vehicle link', () => {
    expect(userPatchBlocker(users, 'admin1', 'admin1', { displayName: 'Boss' })).toBeNull()
    expect(userPatchBlocker(users, 'admin1', 'admin1', { role: 'admin' })).toBeNull()
  })

  it('blocks demoting or deactivating the last active admin', () => {
    // Another actor (e.g. a second session) still cannot remove the last admin.
    expect(userPatchBlocker(users, 'manager1', 'admin1', { role: 'manager' })).toBe('last_admin')
    expect(userPatchBlocker(users, 'manager1', 'admin1', { isActive: false })).toBe('last_admin')
  })

  it('allows demoting an admin when another active admin remains', () => {
    const two = [...users, { uid: 'admin2', role: 'admin' as const, isActive: true }]
    expect(userPatchBlocker(two, 'admin2', 'admin1', { role: 'manager' })).toBeNull()
    const inactiveSecond = [
      ...users,
      { uid: 'admin2', role: 'admin' as const, isActive: false },
    ]
    expect(userPatchBlocker(inactiveSecond, 'manager1', 'admin1', { role: 'manager' })).toBe(
      'last_admin',
    )
  })

  it('allows ordinary role/active changes for non-admins', () => {
    expect(
      userPatchBlocker(users, 'admin1', 'manager1', { role: 'driver', vehicleId: 'KE0595' }),
    ).toBeNull()
    expect(userPatchBlocker(users, 'admin1', 'driver1', { isActive: false })).toBeNull()
  })

  it('requires a vehicle for an active driver login (CRUD Phase 5)', () => {
    const withVehicle = users.map((u) =>
      u.uid === 'driver1' ? { ...u, vehicleId: 'KE0595' } : { ...u, vehicleId: null },
    )
    // Promoting to driver without a vehicle is blocked; with one is fine.
    expect(userPatchBlocker(withVehicle, 'admin1', 'manager1', { role: 'driver' })).toBe(
      'driver_vehicle_required',
    )
    // Unlinking the vehicle of an active driver is blocked.
    expect(userPatchBlocker(withVehicle, 'admin1', 'driver1', { vehicleId: null })).toBe(
      'driver_vehicle_required',
    )
    // Deactivating first, or unlinking while inactive, is allowed.
    expect(
      userPatchBlocker(withVehicle, 'admin1', 'driver1', { isActive: false, vehicleId: null }),
    ).toBeNull()
    // A display-name edit is never blocked by a pre-existing unlinked driver.
    const unlinked = withVehicle.map((u) => ({ ...u, vehicleId: null }))
    expect(userPatchBlocker(unlinked, 'admin1', 'driver1', { displayName: 'Nimal' })).toBeNull()
    // Reactivating an unlinked driver is blocked.
    const inactiveUnlinked = unlinked.map((u) =>
      u.uid === 'driver1' ? { ...u, isActive: false } : u,
    )
    expect(userPatchBlocker(inactiveUnlinked, 'admin1', 'driver1', { isActive: true })).toBe(
      'driver_vehicle_required',
    )
  })
})
