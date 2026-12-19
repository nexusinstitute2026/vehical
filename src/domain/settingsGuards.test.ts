import { describe, expect, it } from 'vitest'
import {
  assertCanUpdateUser,
  checkUserUpdateGuard,
  countActiveAdmins,
  normalizeVehicleId,
} from '@/domain/settingsGuards'

const ADMIN_A = { uid: 'a', role: 'admin' as const, isActive: true }
const ADMIN_B = { uid: 'b', role: 'admin' as const, isActive: true }
const ADMIN_INACTIVE = { uid: 'c', role: 'admin' as const, isActive: false }
const MANAGER = { uid: 'm', role: 'manager' as const, isActive: true }
const DRIVER = { uid: 'd', role: 'driver' as const, isActive: true }

describe('settingsGuards', () => {
  it('normalizes vehicle ids by removing spaces and uppercasing', () => {
    expect(normalizeVehicleId(' ke 0595 ')).toBe('KE0595')
    expect(normalizeVehicleId('WP CAA-1234')).toBe('WPCAA-1234')
  })

  it('counts only active admins', () => {
    expect(countActiveAdmins([ADMIN_A, ADMIN_B, ADMIN_INACTIVE, MANAGER, DRIVER])).toBe(2)
    expect(countActiveAdmins([ADMIN_A, ADMIN_INACTIVE, MANAGER])).toBe(1)
  })

  it('blocks an admin from changing their own role or active flag', () => {
    expect(checkUserUpdateGuard('a', { role: 'manager' }, 'a', [ADMIN_A, ADMIN_B])).toBe(
      'self_lockout',
    )
    expect(checkUserUpdateGuard('a', { isActive: false }, 'a', [ADMIN_A, ADMIN_B])).toBe(
      'self_lockout',
    )
    expect(() => assertCanUpdateUser('a', { role: 'driver' }, 'a', [ADMIN_A, ADMIN_B])).toThrow(
      /own role/i,
    )
  })

  it('allows no-op self updates (e.g., same role)', () => {
    expect(checkUserUpdateGuard('a', { role: 'admin' }, 'a', [ADMIN_A])).toBe('ok')
    expect(checkUserUpdateGuard('a', { isActive: true }, 'a', [ADMIN_A])).toBe('ok')
  })

  it('blocks demoting or deactivating the last active admin', () => {
    expect(checkUserUpdateGuard('a', { role: 'manager' }, 'other', [ADMIN_A, ADMIN_INACTIVE])).toBe(
      'last_admin',
    )
    expect(checkUserUpdateGuard('a', { isActive: false }, 'other', [ADMIN_A, MANAGER])).toBe(
      'last_admin',
    )
    expect(() => assertCanUpdateUser('a', { isActive: false }, 'other', [ADMIN_A])).toThrow(
      /last|active admin/i,
    )
  })

  it('allows demoting/deactivating another admin when at least two active admins exist', () => {
    expect(checkUserUpdateGuard('b', { role: 'manager' }, 'a', [ADMIN_A, ADMIN_B])).toBe('ok')
    expect(checkUserUpdateGuard('b', { isActive: false }, 'a', [ADMIN_A, ADMIN_B])).toBe('ok')
  })
})
