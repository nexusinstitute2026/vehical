import { describe, expect, it } from 'vitest'
import {
  driverHasHistory,
  driverRemoveBlocker,
  driverStatus,
  entityStatus,
  filterDrivers,
  isDriverActive,
  isEntityActive,
  pickerDrivers,
  statusFields,
  type DriverReferences,
} from './entityStatus'
import { driverAccountSummary } from './driverAccount'
import { moneyOwedSummary } from './balances'

describe('entityStatus / driverStatus (old docs derive from isActive)', () => {
  it('explicit status wins over the legacy boolean', () => {
    expect(entityStatus({ status: 'hidden', isActive: false })).toBe('hidden')
    expect(driverStatus({ status: 'suspended', isActive: false })).toBe('suspended')
    expect(driverStatus({ status: 'active', isActive: true })).toBe('active')
  })

  it('old docs without status derive from isActive', () => {
    expect(entityStatus({ isActive: true })).toBe('active')
    expect(entityStatus({ isActive: false })).toBe('inactive')
    expect(entityStatus({})).toBe('active')
    // Drivers have no inactive: a legacy deactivated driver reads suspended.
    expect(driverStatus({ isActive: false })).toBe('suspended')
    expect(driverStatus({ isActive: true })).toBe('active')
    expect(driverStatus({})).toBe('active')
  })

  it('an unknown status value falls back to isActive', () => {
    expect(driverStatus({ status: 'banned', isActive: true })).toBe('active')
    expect(entityStatus({ status: 'banned', isActive: false })).toBe('inactive')
  })

  it('statusFields keeps isActive in sync', () => {
    expect(statusFields('active')).toEqual({ status: 'active', isActive: true })
    expect(statusFields('suspended')).toEqual({ status: 'suspended', isActive: false })
    expect(statusFields('hidden')).toEqual({ status: 'hidden', isActive: false })
    expect(statusFields('inactive')).toEqual({ status: 'inactive', isActive: false })
  })

  it('removed (soft-deleted) entities are never active', () => {
    const removed = { status: 'active', isActive: true, deletedAt: new Date() }
    expect(isEntityActive(removed)).toBe(false)
    expect(isDriverActive(removed)).toBe(false)
    expect(isDriverActive({ status: 'active', isActive: true, deletedAt: null })).toBe(true)
  })
})

describe('pickerDrivers (active only + currently selected)', () => {
  const drivers = [
    { id: 'a', status: 'active', isActive: true, deletedAt: null },
    { id: 'b', status: 'suspended', isActive: false, deletedAt: null },
    { id: 'c', status: 'hidden', isActive: false, deletedAt: null },
    { id: 'd', isActive: false, deletedAt: null },
    { id: 'e', status: 'active', isActive: true, deletedAt: new Date() },
  ]

  it('new-entry picker shows active drivers only', () => {
    expect(pickerDrivers(drivers).map((d) => d.id)).toEqual(['a'])
  })

  it('editing keeps the currently selected non-active driver', () => {
    expect(pickerDrivers(drivers, 'b').map((d) => d.id)).toEqual(['a', 'b'])
    expect(pickerDrivers(drivers, 'c').map((d) => d.id)).toEqual(['a', 'c'])
  })

  it('a removed driver never appears, even when selected', () => {
    expect(pickerDrivers(drivers, 'e').map((d) => d.id)).toEqual(['a'])
  })
})

describe('filterDrivers (search + status filter + show hidden)', () => {
  const drivers = [
    { id: 'a', name: 'Nimal Perera', phone: '0771234567', status: 'active', isActive: true, deletedAt: null },
    { id: 'b', name: 'Kamal Silva', phone: '0719876543', status: 'suspended', isActive: false, deletedAt: null },
    { id: 'c', name: 'Sunil Fernando', phone: '', status: 'hidden', isActive: false, deletedAt: null },
    { id: 'd', name: 'Old Driver', phone: '', isActive: false, deletedAt: null },
    { id: 'e', name: 'Removed Driver', phone: '', status: 'active', isActive: true, deletedAt: new Date() },
  ]

  it('All excludes hidden and removed by default', () => {
    expect(filterDrivers(drivers, { filter: 'all' }).map((d) => d.id)).toEqual(['a', 'b', 'd'])
  })

  it('Show hidden includes hidden in All', () => {
    expect(
      filterDrivers(drivers, { filter: 'all', showHidden: true }).map((d) => d.id),
    ).toEqual(['a', 'b', 'c', 'd'])
  })

  it('status filters match exactly; legacy inactive counts as suspended', () => {
    expect(filterDrivers(drivers, { filter: 'active' }).map((d) => d.id)).toEqual(['a'])
    expect(filterDrivers(drivers, { filter: 'suspended' }).map((d) => d.id)).toEqual(['b', 'd'])
    expect(filterDrivers(drivers, { filter: 'hidden' }).map((d) => d.id)).toEqual(['c'])
  })

  it('search matches name and phone, case-insensitively', () => {
    expect(filterDrivers(drivers, { search: 'nimal' }).map((d) => d.id)).toEqual(['a'])
    expect(filterDrivers(drivers, { search: '0719' }).map((d) => d.id)).toEqual(['b'])
    expect(filterDrivers(drivers, { search: 'zzz' })).toEqual([])
  })
})

describe('driver remove guards', () => {
  const clean: DriverReferences = {
    vehicleIds: [],
    hasVehicleLogs: false,
    hasTransactions: false,
    hasDriverAccountEntries: false,
  }

  it('allows remove when nothing references the driver', () => {
    expect(driverRemoveBlocker(clean)).toBeNull()
    expect(driverHasHistory(clean)).toBe(false)
  })

  it('blocks remove with any live history, even after unassign', () => {
    for (const patch of [
      { hasVehicleLogs: true },
      { hasTransactions: true },
      { hasDriverAccountEntries: true },
    ]) {
      const refs = { ...clean, ...patch }
      expect(driverHasHistory(refs)).toBe(true)
      expect(driverRemoveBlocker(refs)).toBe('history')
      expect(driverRemoveBlocker(refs, { unassign: true })).toBe('history')
    }
  })

  it('blocks remove while assigned until unassign is confirmed', () => {
    const refs = { ...clean, vehicleIds: ['KE0595'] }
    expect(driverRemoveBlocker(refs)).toBe('assigned')
    expect(driverRemoveBlocker(refs, { unassign: true })).toBeNull()
  })
})

describe('Home money-owed is unchanged by driver status', () => {
  it('suspended/hidden/removed drivers keep their balance in the total', () => {
    // Money owed is computed from records, never from the driver list, so a
    // status change (or soft remove) cannot make money disappear.
    const entries = [
      {
        id: 'e1',
        vehicleId: 'KE0595',
        driverId: 'driver-1',
        kind: 'deposit_received' as const,
        amountLkr: 10000,
        businessDate: '2026-12-01',
        accountId: 'KE0595',
        appliedTo: null,
        notes: '',
        createdAt: null,
        updatedAt: null,
        createdBy: 'admin',
        deletedAt: null,
      },
    ]
    const driver = driverAccountSummary({ entries })
    const owed = moneyOwedSummary({
      loans: [],
      transactions: [],
      today: '2026-12-20',
      driver,
    })
    expect(driver.depositHeld).toBe(10000)
    expect(owed.driverNetWithDeposit).toBe(driver.netWithDeposit)
    expect(owed.total).toBe(driver.netWithDeposit)
  })
})
