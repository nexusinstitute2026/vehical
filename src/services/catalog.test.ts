import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { driverAlreadyAssigned } from './catalog'

describe('one active vehicle per driver (Plan v2 Phase 1)', () => {
  const vehicles = [
    { id: 'KE0595', currentDriverId: 'driverA', isActive: true },
    { id: 'KE9999', currentDriverId: 'driverB', isActive: false },
    { id: 'KE1111', currentDriverId: null, isActive: true },
  ]
  it('blocks assigning a driver who already drives an active vehicle', () => {
    expect(driverAlreadyAssigned(vehicles, 'driverA')).toBe(true)
    expect(driverAlreadyAssigned(vehicles, 'driverA', 'KE0595')).toBe(false)
  })
  it('inactive vehicle assignment does not block', () => {
    expect(driverAlreadyAssigned(vehicles, 'driverB')).toBe(false)
  })
  it('unassigned driver is free', () => {
    expect(driverAlreadyAssigned(vehicles, 'driverC')).toBe(false)
  })
})

describe('one active vehicle per driver with status (Phase 2)', () => {
  it('hidden/inactive/removed vehicles do not block assignment', () => {
    const rows = [
      { id: 'KE0595', currentDriverId: 'driverA', isActive: false, status: 'hidden' as const, deletedAt: null },
      { id: 'KE9999', currentDriverId: 'driverB', isActive: false, status: 'inactive' as const, deletedAt: null },
      { id: 'KE1111', currentDriverId: 'driverC', isActive: true, status: 'active' as const, deletedAt: new Date() },
    ]
    expect(driverAlreadyAssigned(rows, 'driverA')).toBe(false)
    expect(driverAlreadyAssigned(rows, 'driverB')).toBe(false)
    expect(driverAlreadyAssigned(rows, 'driverC')).toBe(false)
  })

  it('an active vehicle still blocks, except itself when editing/reactivating', () => {
    const rows = [
      { id: 'KE0595', currentDriverId: 'driverA', isActive: true, status: 'active' as const, deletedAt: null },
    ]
    expect(driverAlreadyAssigned(rows, 'driverA')).toBe(true)
    expect(driverAlreadyAssigned(rows, 'driverA', 'KE0595')).toBe(false)
  })
})

describe('vehicle remove is soft delete only (Phase 2)', () => {
  it('vehicles service never hard-deletes; remove sets deletedAt', () => {
    const source = readFileSync(new URL('./vehicles.ts', import.meta.url), 'utf8')
    expect(source).not.toContain('deleteDoc(')
    expect(source).toContain('deletedAt: serverTimestamp()')
  })

  it('rules refuse a client hard delete for vehicles', () => {
    const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8')
    const vehiclesBlock = rules.slice(rules.indexOf('match /vehicles/{vehicleId}'))
    expect(vehiclesBlock.slice(0, 600)).toContain('allow delete: if false;')
  })
})
