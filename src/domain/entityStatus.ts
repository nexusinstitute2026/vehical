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
export type EntityStatus = DriverStatus | 'inactive'

export const DRIVER_STATUSES: DriverStatus[] = ['active', 'suspended', 'hidden']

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
