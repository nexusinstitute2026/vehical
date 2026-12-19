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
    expect(userPatchBlocker(users, 'admin1', 'manager1', { role: 'driver' })).toBeNull()
    expect(userPatchBlocker(users, 'admin1', 'driver1', { isActive: false })).toBeNull()
  })
})
