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
