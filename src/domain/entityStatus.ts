/**
 * Modular CRUD (Phase 1): shared entity status model.
 *
 * Every master entity carries an optional `status` plus the legacy boolean
 * `isActive`, always written in sync: `isActive === (status === 'active')`.
 * Old documents without `status` derive it from `isActive`, so no migration
 * is needed. All pickers and filters must go through these helpers instead
 * of reading `isActive` directly.
 *
 * Drivers:  active | suspended | hidden
 * Vehicles / accounts / categories (later phases): active | inactive | hidden
 */

export type DriverStatus = 'active' | 'suspended' | 'hidden'
export type VehicleStatus = 'active' | 'inactive' | 'hidden'
export type EntityStatus = DriverStatus | 'inactive'

export const DRIVER_STATUSES: DriverStatus[] = ['active', 'suspended', 'hidden']
export const VEHICLE_STATUSES: VehicleStatus[] = ['active', 'inactive', 'hidden']

export interface StatusLike {
  status?: string | null
  isActive?: boolean | null
  deletedAt?: unknown
}

const KNOWN_STATUSES: readonly string[] = ['active', 'suspended', 'hidden', 'inactive']

/**
 * Generic status of any master entity. An explicit valid `status` wins;
 * otherwise the legacy boolean decides (plan v2 helper).
 */
export function entityStatus(doc: StatusLike): EntityStatus {
  if (doc.status && KNOWN_STATUSES.includes(doc.status)) {
    return doc.status as EntityStatus
  }
  return doc.isActive === false ? 'inactive' : 'active'
}

/**
 * Driver status. Drivers have no 'inactive': a legacy profile deactivated
 * before `status` existed (isActive === false, no status) reads as
 * 'suspended' so it shows under the Suspended filter and can be reactivated.
 */
export function driverStatus(doc: StatusLike): DriverStatus {
  if (doc.status && (DRIVER_STATUSES as readonly string[]).includes(doc.status)) {
    return doc.status as DriverStatus
  }
  return doc.isActive === false ? 'suspended' : 'active'
}

/** True only for a live, active entity (the only kind new-entry pickers show). */
export function isEntityActive(doc: StatusLike): boolean {
  return !doc.deletedAt && entityStatus(doc) === 'active'
}

export function isDriverActive(doc: StatusLike): boolean {
  return !doc.deletedAt && driverStatus(doc) === 'active'
}

/** The pair of fields every status write must store, kept in sync. */
export function statusFields<T extends EntityStatus>(
  status: T,
): { status: T; isActive: boolean } {
  return { status, isActive: status === 'active' }
}

/**
 * New-entry picker rows: active drivers only, plus the currently selected
 * driver (labelled by the UI with its status) when editing an old record.
 * Removed (soft-deleted) drivers never appear, even when selected — the
 * caller shows the raw id fallback for those, as before.
 */
export function pickerDrivers<T extends StatusLike & { id: string }>(
  drivers: T[],
  selectedId?: string | null,
): T[] {
  return drivers.filter(
    (driver) =>
      !driver.deletedAt &&
      (driverStatus(driver) === 'active' || driver.id === selectedId),
  )
}

export type DriverStatusFilter = 'all' | DriverStatus

/**
 * Drivers page list filtering. 'all' hides hidden drivers unless
 * `showHidden` is on; the explicit Hidden filter always shows them.
 * Search matches name or phone, case-insensitively.
 */
export function filterDrivers<
  T extends StatusLike & { name: string; phone?: string | null },
>(
  drivers: T[],
  options: { search?: string; filter?: DriverStatusFilter; showHidden?: boolean },
): T[] {
  const filter = options.filter ?? 'all'
  const search = (options.search ?? '').trim().toLowerCase()
  return drivers.filter((driver) => {
    if (driver.deletedAt) return false
    const status = driverStatus(driver)
    if (filter === 'all') {
      if (status === 'hidden' && !options.showHidden) return false
    } else if (status !== filter) {
      return false
    }
    if (!search) return true
    return (
      driver.name.toLowerCase().includes(search) ||
      (driver.phone ?? '').toLowerCase().includes(search)
    )
  })
}

/** Live references that block removing a driver (checked server-side too). */
export interface DriverReferences {
  /** Vehicles whose currentDriverId points at the driver (any status). */
  vehicleIds: string[]
  hasVehicleLogs: boolean
  hasTransactions: boolean
  hasDriverAccountEntries: boolean
}

export function driverHasHistory(refs: DriverReferences): boolean {
  return refs.hasVehicleLogs || refs.hasTransactions || refs.hasDriverAccountEntries
}

/**
 * Remove decision (pure mirror of the service guard, for tests and UI):
 * history always blocks; a vehicle assignment blocks until unassigned.
 */
export function driverRemoveBlocker(
  refs: DriverReferences,
  options: { unassign?: boolean } = {},
): 'history' | 'assigned' | null {
  if (driverHasHistory(refs)) return 'history'
  if (refs.vehicleIds.length > 0 && !options.unassign) return 'assigned'
  return null
}

/**
 * Vehicle status (Modular CRUD Phase 2). Vehicles have no 'suspended': an
 * explicit valid vehicle status wins, anything else derives from the legacy
 * boolean (isActive === false reads 'inactive'), so old docs need no
 * migration.
 */
export function vehicleStatus(doc: StatusLike): VehicleStatus {
  if (doc.status && (VEHICLE_STATUSES as readonly string[]).includes(doc.status)) {
    return doc.status as VehicleStatus
  }
  return doc.isActive === false ? 'inactive' : 'active'
}

export function isVehicleActive(doc: StatusLike): boolean {
  return !doc.deletedAt && vehicleStatus(doc) === 'active'
}

/**
 * New-entry vehicle picker rows: active vehicles only, plus the currently
 * selected vehicle (labelled by the UI with its status) when editing an old
 * record. Removed vehicles never appear, even when selected. History,
 * reports and totals keep using the full list (every status).
 */
export function pickerVehicles<T extends StatusLike & { id: string }>(
  vehicles: T[],
  selectedId?: string | null,
): T[] {
  return vehicles.filter(
    (vehicle) =>
      !vehicle.deletedAt &&
      (vehicleStatus(vehicle) === 'active' || vehicle.id === selectedId),
  )
}

export type VehicleStatusFilter = 'all' | VehicleStatus

/**
 * Vehicles page list filtering. 'all' hides hidden vehicles unless
 * `showHidden` is on; the explicit Hidden filter always shows them.
 * Search matches plate, display (driver) name or phone, case-insensitively.
 */
export function filterVehicles<
  T extends StatusLike & {
    plateNumber: string
    driverName?: string | null
    driverPhone?: string | null
  },
>(
  vehicles: T[],
  options: { search?: string; filter?: VehicleStatusFilter; showHidden?: boolean },
): T[] {
  const filter = options.filter ?? 'all'
  const search = (options.search ?? '').trim().toLowerCase()
  return vehicles.filter((vehicle) => {
    if (vehicle.deletedAt) return false
    const status = vehicleStatus(vehicle)
    if (filter === 'all') {
      if (status === 'hidden' && !options.showHidden) return false
    } else if (status !== filter) {
      return false
    }
    if (!search) return true
    return (
      vehicle.plateNumber.toLowerCase().includes(search) ||
      (vehicle.driverName ?? '').toLowerCase().includes(search) ||
      (vehicle.driverPhone ?? '').toLowerCase().includes(search)
    )
  })
}

/**
 * Live references that block removing a vehicle (checked in the service).
 * Loans carry no vehicleId field, so they never reference a vehicle.
 */
export interface VehicleReferences {
  hasVehicleLogs: boolean
  hasTransactions: boolean
  hasDriverAccountEntries: boolean
  hasReminders: boolean
  hasLinkedUsers: boolean
}

export function vehicleHasReferences(refs: VehicleReferences): boolean {
  return (
    refs.hasVehicleLogs ||
    refs.hasTransactions ||
    refs.hasDriverAccountEntries ||
    refs.hasReminders ||
    refs.hasLinkedUsers
  )
}

/** Names of the blocking reference kinds, for the UI message. */
export function vehicleReferenceNames(refs: VehicleReferences): string[] {
  return [
    ...(refs.hasVehicleLogs ? ['vehicleLogs'] : []),
    ...(refs.hasTransactions ? ['transactions'] : []),
    ...(refs.hasDriverAccountEntries ? ['driverAccountEntries'] : []),
    ...(refs.hasReminders ? ['reminders'] : []),
    ...(refs.hasLinkedUsers ? ['users'] : []),
  ]
}

/**
 * Remove decision (pure mirror of the service guard, for tests and UI):
 * any live reference blocks; the owner deactivates/hides instead so history
 * and balances stay visible.
 */
export function vehicleRemoveBlocker(refs: VehicleReferences): 'history' | null {
  return vehicleHasReferences(refs) ? 'history' : null
}

/* ------------------------------------------------- money accounts (Phase 3) */

export type AccountStatus = 'active' | 'inactive' | 'hidden'

export const ACCOUNT_STATUSES: AccountStatus[] = ['active', 'inactive', 'hidden']

/**
 * Money-account status. Accounts have no 'suspended': a legacy account
 * deactivated before `status` existed reads as 'inactive'.
 */
export function accountStatus(doc: StatusLike): AccountStatus {
  if (doc.status && (ACCOUNT_STATUSES as readonly string[]).includes(doc.status)) {
    return doc.status as AccountStatus
  }
  return doc.isActive === false ? 'inactive' : 'active'
}

export function isAccountActive(doc: StatusLike): boolean {
  return !doc.deletedAt && accountStatus(doc) === 'active'
}

/**
 * New-entry picker rows: active accounts only, plus the currently selected
 * account (labelled by the UI with its status) when editing an old record.
 * Removed accounts never appear, even when selected — the caller shows the
 * raw id fallback for those.
 */
export function pickerAccounts<T extends StatusLike & { id: string }>(
  accounts: T[],
  selectedId?: string | null,
): T[] {
  return accounts.filter(
    (account) =>
      !account.deletedAt &&
      (accountStatus(account) === 'active' || account.id === selectedId),
  )
}

export type AccountStatusFilter = 'all' | AccountStatus

/**
 * Money accounts page list filtering, mirroring filterDrivers: 'all' hides
 * hidden accounts unless `showHidden` is on; the explicit Hidden filter
 * always shows them. Search matches name or id, case-insensitively.
 */
export function filterAccounts<
  T extends StatusLike & { id: string; name: string },
>(
  accounts: T[],
  options: { search?: string; filter?: AccountStatusFilter; showHidden?: boolean },
): T[] {
  const filter = options.filter ?? 'all'
  const search = (options.search ?? '').trim().toLowerCase()
  return accounts.filter((account) => {
    if (account.deletedAt) return false
    const status = accountStatus(account)
    if (filter === 'all') {
      if (status === 'hidden' && !options.showHidden) return false
    } else if (status !== filter) {
      return false
    }
    if (!search) return true
    return (
      account.name.toLowerCase().includes(search) ||
      account.id.toLowerCase().includes(search)
    )
  })
}

/** Live references that block removing a money account (checked in service). */
export interface AccountReferences {
  hasVehicle: boolean
  hasVehicleLogs: boolean
  hasTransactions: boolean
  hasDriverAccountEntries: boolean
  hasOpeningBalance: boolean
}

export function accountRemoveBlocker(refs: AccountReferences): 'history' | null {
  return refs.hasVehicle ||
    refs.hasVehicleLogs ||
    refs.hasTransactions ||
    refs.hasDriverAccountEntries ||
    refs.hasOpeningBalance
    ? 'history'
    : null
}

/** Reference names for the blocked-remove message, in display order. */
export function accountReferenceNames(refs: AccountReferences): string[] {
  return [
    ...(refs.hasVehicle ? ['vehicles'] : []),
    ...(refs.hasVehicleLogs ? ['vehicleLogs'] : []),
    ...(refs.hasTransactions ? ['transactions'] : []),
    ...(refs.hasDriverAccountEntries ? ['driverAccountEntries'] : []),
    ...(refs.hasOpeningBalance ? ['openingBalance'] : []),
  ]
}

/**
 * Account types whose income counts as Borrowed (never profit) in
 * trueProfit — changing to/from one changes profit logic (plan correction 6).
 */
export function isBorrowedAccountType(type: string): boolean {
  return type === 'loan' || type === 'investment'
}

export interface AccountTypeChange {
  changed: boolean
  borrowedBefore: boolean
  borrowedAfter: boolean
  /** True when the Borrowed/profit treatment flips. */
  profitLogicChanges: boolean
}

export function accountTypeChange(from: string, to: string): AccountTypeChange {
  const borrowedBefore = isBorrowedAccountType(from)
  const borrowedAfter = isBorrowedAccountType(to)
  return {
    changed: from !== to,
    borrowedBefore,
    borrowedAfter,
    profitLogicChanges: borrowedBefore !== borrowedAfter,
  }
}

export interface OpeningBalanceChange {
  changed: boolean
  /** Resulting change to total cash (unset counts as 0). */
  cashDeltaLkr: number
}

export function openingBalanceChange(
  before: { amountLkr?: number | null; date?: string | null },
  after: { amountLkr?: number | null; date?: string | null },
): OpeningBalanceChange {
  const beforeAmount = before.amountLkr ?? null
  const afterAmount = after.amountLkr ?? null
  const beforeDate = before.date ?? null
  const afterDate = after.date ?? null
  return {
    changed: beforeAmount !== afterAmount || beforeDate !== afterDate,
    cashDeltaLkr: Math.round(((afterAmount ?? 0) - (beforeAmount ?? 0)) * 100) / 100,
  }
}
