import { describe, expect, it } from 'vitest'
import {
  accountReferenceNames,
  accountRemoveBlocker,
  accountStatus,
  accountTypeChange,
  driverHasHistory,
  driverRemoveBlocker,
  driverStatus,
  entityStatus,
  filterAccounts,
  filterDrivers,
  filterVehicles,
  isAccountActive,
  isDriverActive,
  isEntityActive,
  isVehicleActive,
  openingBalanceChange,
  pickerAccounts,
  pickerDrivers,
  pickerVehicles,
  statusFields,
  vehicleHasReferences,
  vehicleReferenceNames,
  vehicleRemoveBlocker,
  vehicleStatus,
  type AccountReferences,
  type DriverReferences,
  type VehicleReferences,
} from './entityStatus'
import { accountInputSchema, vehicleInputSchema } from './schemas'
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

describe('vehicleStatus (Modular CRUD Phase 2, old docs derive from isActive)', () => {
  it('explicit status wins; legacy boolean derives inactive/active', () => {
    expect(vehicleStatus({ status: 'hidden', isActive: false })).toBe('hidden')
    expect(vehicleStatus({ status: 'inactive', isActive: false })).toBe('inactive')
    expect(vehicleStatus({ status: 'active', isActive: true })).toBe('active')
    expect(vehicleStatus({ isActive: false })).toBe('inactive')
    expect(vehicleStatus({ isActive: true })).toBe('active')
    expect(vehicleStatus({})).toBe('active')
  })

  it('vehicles have no suspended: an unknown status falls back to isActive', () => {
    expect(vehicleStatus({ status: 'suspended', isActive: false })).toBe('inactive')
    expect(vehicleStatus({ status: 'banned', isActive: true })).toBe('active')
  })

  it('every status transition writes isActive in sync', () => {
    // active -> inactive -> hidden -> active (deactivate/hide/unhide).
    expect(statusFields('active')).toEqual({ status: 'active', isActive: true })
    expect(statusFields('inactive')).toEqual({ status: 'inactive', isActive: false })
    expect(statusFields('hidden')).toEqual({ status: 'hidden', isActive: false })
    for (const status of ['active', 'inactive', 'hidden'] as const) {
      const fields = statusFields(status)
      expect(vehicleStatus(fields)).toBe(status)
      expect(isVehicleActive({ ...fields, deletedAt: null })).toBe(status === 'active')
    }
  })

  it('removed (soft-deleted) vehicles are never active', () => {
    expect(
      isVehicleActive({ status: 'active', isActive: true, deletedAt: new Date() }),
    ).toBe(false)
  })

  it('schema rejects status/isActive mismatch', () => {
    const base = { plateNumber: 'KE0595', accountId: 'KE0595', driverName: '' }
    expect(vehicleInputSchema.safeParse({ ...base, status: 'inactive', isActive: true }).success).toBe(false)
    expect(vehicleInputSchema.safeParse({ ...base, status: 'active', isActive: false }).success).toBe(false)
    expect(vehicleInputSchema.safeParse({ ...base, status: 'hidden', isActive: false }).success).toBe(true)
    expect(vehicleInputSchema.safeParse(base).success).toBe(true)
  })
})

describe('pickerVehicles / filterVehicles (Phase 2)', () => {
  const vehicles = [
    { id: 'KE0595', plateNumber: 'KE0595', driverName: 'Nimal', driverPhone: '077 111 2222', status: 'active', isActive: true, deletedAt: null },
    { id: 'KE9999', plateNumber: 'KE9999', driverName: 'Saman', driverPhone: null, status: 'inactive', isActive: false, deletedAt: null },
    { id: 'KE1111', plateNumber: 'KE1111', driverName: '', driverPhone: null, status: 'hidden', isActive: false, deletedAt: null },
    { id: 'KE2222', plateNumber: 'KE2222', driverName: 'Old', driverPhone: null, isActive: false, deletedAt: null },
    { id: 'KE3333', plateNumber: 'KE3333', driverName: 'Gone', driverPhone: null, status: 'active', isActive: true, deletedAt: new Date() },
  ]

  it('new-entry picker shows active only, plus the selected one when editing', () => {
    expect(pickerVehicles(vehicles).map((v) => v.id)).toEqual(['KE0595'])
    expect(pickerVehicles(vehicles, 'KE9999').map((v) => v.id)).toEqual(['KE0595', 'KE9999'])
    // A removed vehicle never reappears, even when selected.
    expect(pickerVehicles(vehicles, 'KE3333').map((v) => v.id)).toEqual(['KE0595'])
  })

  it('list filter: all hides hidden unless showHidden; explicit filters work', () => {
    expect(filterVehicles(vehicles, {}).map((v) => v.id)).toEqual(['KE0595', 'KE9999', 'KE2222'])
    expect(filterVehicles(vehicles, { showHidden: true }).map((v) => v.id)).toContain('KE1111')
    expect(filterVehicles(vehicles, { filter: 'hidden' }).map((v) => v.id)).toEqual(['KE1111'])
    expect(filterVehicles(vehicles, { filter: 'inactive' }).map((v) => v.id)).toEqual(['KE9999', 'KE2222'])
    expect(filterVehicles(vehicles, { filter: 'active' }).map((v) => v.id)).toEqual(['KE0595'])
  })

  it('search matches plate, display name and phone; removed never listed', () => {
    expect(filterVehicles(vehicles, { search: 'ke0595' }).map((v) => v.id)).toEqual(['KE0595'])
    expect(filterVehicles(vehicles, { search: 'nimal' }).map((v) => v.id)).toEqual(['KE0595'])
    expect(filterVehicles(vehicles, { search: '077' }).map((v) => v.id)).toEqual(['KE0595'])
    expect(filterVehicles(vehicles, { search: 'gone', showHidden: true })).toEqual([])
  })
})

describe('vehicle remove guard (Phase 2: soft delete only, history blocks)', () => {
  const clean: VehicleReferences = {
    hasVehicleLogs: false,
    hasTransactions: false,
    hasDriverAccountEntries: false,
    hasReminders: false,
    hasLinkedUsers: false,
  }

  it('allows remove (soft) when nothing references the vehicle', () => {
    expect(vehicleRemoveBlocker(clean)).toBeNull()
    expect(vehicleHasReferences(clean)).toBe(false)
    expect(vehicleReferenceNames(clean)).toEqual([])
  })

  it('blocks remove with any live reference kind', () => {
    for (const key of [
      'hasVehicleLogs',
      'hasTransactions',
      'hasDriverAccountEntries',
      'hasReminders',
      'hasLinkedUsers',
    ] as const) {
      const refs = { ...clean, [key]: true }
      expect(vehicleRemoveBlocker(refs)).toBe('history')
      expect(vehicleHasReferences(refs)).toBe(true)
      expect(vehicleReferenceNames(refs)).toHaveLength(1)
    }
  })

  it('names every blocking reference for the deactivate/hide message', () => {
    expect(
      vehicleReferenceNames({ ...clean, hasVehicleLogs: true, hasLinkedUsers: true }),
    ).toEqual(['vehicleLogs', 'users'])
  })
})

describe('accountStatus (Phase 3: active|inactive|hidden)', () => {
  it('explicit status wins; legacy docs derive from isActive', () => {
    expect(accountStatus({ status: 'hidden', isActive: false })).toBe('hidden')
    expect(accountStatus({ status: 'inactive', isActive: false })).toBe('inactive')
    expect(accountStatus({ status: 'active', isActive: true })).toBe('active')
    expect(accountStatus({ isActive: false })).toBe('inactive')
    expect(accountStatus({ isActive: true })).toBe('active')
    expect(accountStatus({})).toBe('active')
    // Accounts have no 'suspended': an unknown value falls back to isActive.
    expect(accountStatus({ status: 'suspended', isActive: false })).toBe('inactive')
  })

  it('statusFields keeps isActive in sync for account statuses', () => {
    expect(statusFields('active')).toEqual({ status: 'active', isActive: true })
    expect(statusFields('inactive')).toEqual({ status: 'inactive', isActive: false })
    expect(statusFields('hidden')).toEqual({ status: 'hidden', isActive: false })
  })

  it('removed accounts are never active', () => {
    expect(isAccountActive({ status: 'active', isActive: true, deletedAt: new Date() })).toBe(false)
    expect(isAccountActive({ status: 'active', isActive: true, deletedAt: null })).toBe(true)
    expect(isAccountActive({ isActive: false, deletedAt: null })).toBe(false)
  })
})

describe('pickerAccounts (active only + currently selected)', () => {
  const accounts = [
    { id: 'a', status: 'active', isActive: true, deletedAt: null },
    { id: 'b', status: 'inactive', isActive: false, deletedAt: null },
    { id: 'c', status: 'hidden', isActive: false, deletedAt: null },
    { id: 'd', isActive: false, deletedAt: null },
    { id: 'e', status: 'active', isActive: true, deletedAt: new Date() },
  ]
  it('new entries see active accounts only', () => {
    expect(pickerAccounts(accounts).map((row) => row.id)).toEqual(['a'])
  })
  it('editing keeps the selected inactive/hidden account, labelled by status', () => {
    expect(pickerAccounts(accounts, 'b').map((row) => row.id)).toEqual(['a', 'b'])
    expect(pickerAccounts(accounts, 'c').map((row) => row.id)).toEqual(['a', 'c'])
    expect(pickerAccounts(accounts, 'd').map((row) => row.id)).toEqual(['a', 'd'])
  })
  it('a removed account never appears, even when selected', () => {
    expect(pickerAccounts(accounts, 'e').map((row) => row.id)).toEqual(['a'])
  })
})

describe('filterAccounts (search + status filter + show hidden)', () => {
  const accounts = [
    { id: 'CASH01', name: 'Cash in hand', status: 'active', isActive: true, deletedAt: null },
    { id: 'KE0595', name: 'Vehicle KE0595', isActive: false, deletedAt: null },
    { id: 'OLD', name: 'Old loan', status: 'hidden', isActive: false, deletedAt: null },
    { id: 'GONE', name: 'Removed', status: 'active', isActive: true, deletedAt: new Date() },
  ]
  it('all hides hidden and removed unless showHidden is on', () => {
    expect(filterAccounts(accounts, {}).map((row) => row.id)).toEqual(['CASH01', 'KE0595'])
    expect(
      filterAccounts(accounts, { showHidden: true }).map((row) => row.id),
    ).toEqual(['CASH01', 'KE0595', 'OLD'])
  })
  it('explicit status filters match derived status too', () => {
    expect(filterAccounts(accounts, { filter: 'inactive' }).map((row) => row.id)).toEqual(['KE0595'])
    expect(filterAccounts(accounts, { filter: 'hidden' }).map((row) => row.id)).toEqual(['OLD'])
    expect(filterAccounts(accounts, { filter: 'active' }).map((row) => row.id)).toEqual(['CASH01'])
  })
  it('search matches name or id, case-insensitively', () => {
    expect(filterAccounts(accounts, { search: 'cash' }).map((row) => row.id)).toEqual(['CASH01'])
    expect(filterAccounts(accounts, { search: 'ke0595' }).map((row) => row.id)).toEqual(['KE0595'])
    expect(filterAccounts(accounts, { search: 'zzz' })).toEqual([])
  })
})

describe('account remove guard (blocked with history, allowed when empty)', () => {
  const clean: AccountReferences = {
    hasVehicle: false,
    hasVehicleLogs: false,
    hasTransactions: false,
    hasDriverAccountEntries: false,
    hasOpeningBalance: false,
  }
  it('an unused account with no opening balance can be removed', () => {
    expect(accountRemoveBlocker(clean)).toBeNull()
    expect(accountReferenceNames(clean)).toEqual([])
  })
  it('every live reference blocks remove on its own', () => {
    for (const key of Object.keys(clean) as (keyof AccountReferences)[]) {
      expect(accountRemoveBlocker({ ...clean, [key]: true })).toBe('history')
    }
  })
  it('reference names list what blocks, in display order', () => {
    expect(
      accountReferenceNames({ ...clean, hasTransactions: true, hasOpeningBalance: true }),
    ).toEqual(['transactions', 'openingBalance'])
    expect(
      accountReferenceNames({
        hasVehicle: true,
        hasVehicleLogs: true,
        hasTransactions: true,
        hasDriverAccountEntries: true,
        hasOpeningBalance: true,
      }),
    ).toEqual([
      'vehicles',
      'vehicleLogs',
      'transactions',
      'driverAccountEntries',
      'openingBalance',
    ])
  })
})

describe('account type change (Borrowed profit logic)', () => {
  it('loan/investment are Borrowed; vehicle/cash are not', () => {
    expect(accountTypeChange('cash', 'loan')).toMatchObject({
      changed: true,
      borrowedBefore: false,
      borrowedAfter: true,
      profitLogicChanges: true,
    })
    expect(accountTypeChange('investment', 'vehicle').profitLogicChanges).toBe(true)
    expect(accountTypeChange('loan', 'investment').profitLogicChanges).toBe(false)
    expect(accountTypeChange('cash', 'vehicle').profitLogicChanges).toBe(false)
    expect(accountTypeChange('cash', 'cash')).toMatchObject({
      changed: false,
      profitLogicChanges: false,
    })
  })
})

describe('opening balance change (old -> new + cash change)', () => {
  it('setting, editing and clearing report the cash delta', () => {
    expect(
      openingBalanceChange(
        { amountLkr: null, date: null },
        { amountLkr: 5000, date: '2026-12-01' },
      ),
    ).toEqual({ changed: true, cashDeltaLkr: 5000 })
    expect(
      openingBalanceChange(
        { amountLkr: 5000, date: '2026-12-01' },
        { amountLkr: 3500, date: '2026-12-01' },
      ),
    ).toEqual({ changed: true, cashDeltaLkr: -1500 })
    expect(
      openingBalanceChange(
        { amountLkr: 5000, date: '2026-12-01' },
        { amountLkr: null, date: null },
      ),
    ).toEqual({ changed: true, cashDeltaLkr: -5000 })
  })
  it('a date-only change moves no cash; no change is not a change', () => {
    expect(
      openingBalanceChange(
        { amountLkr: 5000, date: '2026-12-01' },
        { amountLkr: 5000, date: '2026-11-01' },
      ),
    ).toEqual({ changed: true, cashDeltaLkr: 0 })
    expect(
      openingBalanceChange(
        { amountLkr: 5000, date: '2026-12-01' },
        { amountLkr: 5000, date: '2026-12-01' },
      ),
    ).toEqual({ changed: false, cashDeltaLkr: 0 })
    expect(openingBalanceChange({}, {})).toEqual({ changed: false, cashDeltaLkr: 0 })
  })
})

describe('accountInputSchema (status/isActive + opening pair)', () => {
  const base = { id: 'CASH01', name: 'Cash', type: 'cash' as const }
  it('accepts a plain account and a consistent status pair', () => {
    expect(accountInputSchema.safeParse(base).success).toBe(true)
    expect(
      accountInputSchema.safeParse({ ...base, status: 'hidden', isActive: false }).success,
    ).toBe(true)
  })
  it('rejects status/isActive mismatch and unknown status', () => {
    expect(
      accountInputSchema.safeParse({ ...base, status: 'inactive', isActive: true }).success,
    ).toBe(false)
    expect(
      accountInputSchema.safeParse({ ...base, status: 'suspended', isActive: false }).success,
    ).toBe(false)
  })
  it('opening amount/date stay both-or-neither', () => {
    expect(
      accountInputSchema.safeParse({ ...base, openingBalanceLkr: 1000 }).success,
    ).toBe(false)
    expect(
      accountInputSchema.safeParse({ ...base, openingBalanceDate: '2026-12-01' }).success,
    ).toBe(false)
    expect(
      accountInputSchema.safeParse({
        ...base,
        openingBalanceLkr: 1000,
        openingBalanceDate: '2026-12-01',
      }).success,
    ).toBe(true)
    expect(
      accountInputSchema.safeParse({
        ...base,
        openingBalanceLkr: null,
        openingBalanceDate: null,
      }).success,
    ).toBe(true)
  })
})
