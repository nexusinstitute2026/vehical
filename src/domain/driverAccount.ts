import { round2 } from '@/domain/calc'
import type {
  DriverAccountEntryKind,
  LogStatus,
  Transaction,
} from '@/types/models'

/**
 * Pure driver-account maths (plan H3/H4/H5). Balances are always derived
 * from source records — driver-paid expenses, rent settlement on vehicle
 * logs, and explicit driverAccountEntries — never stored, so edits and
 * soft deletes recalculate everywhere. No second manual ledger.
 *
 * Sign convention: a positive balance means the business owes the driver.
 * The security deposit is tracked separately and never counts as income.
 *
 * Two different "owed" numbers matter and must not be conflated:
 * - `payableOwed`: repair money + opening/adjustments owed TO the driver,
 *   minus rent offsets and cash settlements. This is the ceiling for a new
 *   rent offset or cash settlement (plan B7) — unpaid rent does not reduce
 *   it, because offsetting that very rent is how it gets settled.
 * - `owedToDriver`: payableOwed minus what the driver owes the business
 *   (unpaid rent + opening/adjustment arrears, less deposit applied to
 *   arrears). This is the net shown on the Driver Account page.
 */

export type DriverTxnLike = Pick<
  Transaction,
  'type' | 'amountLkr' | 'includeInAccountsLedger' | 'driverPaidLkr'
> & {
  id?: string
  businessDate?: string
  category?: string
  notes?: string
  accountId?: string
  driverId?: string | null
  vehicleId?: string | null
  deletedAt?: unknown
}

export interface RentLogLike {
  id?: string
  vehicleId?: string
  driverId?: string | null
  businessDate?: string
  status?: LogStatus
  vehicleRentLkr?: number
  rentCashReceivedLkr?: number | null
  rentOffsetLkr?: number | null
  settledAmountLkr?: number | null
  settledByDate?: string | null
  /** Legacy Phase 1 test input; derived from the fields above when absent. */
  rentReceivableLkr?: number | null
  deletedAt?: unknown
}

export type DriverEntryKind = DriverAccountEntryKind

export interface DriverEntryLike {
  id?: string
  vehicleId?: string
  driverId?: string | null
  kind: DriverEntryKind
  amountLkr: number
  businessDate?: string
  notes?: string
  accountId?: string | null
  appliedTo?: { kind: 'arrears' | 'damage_expense'; refId: string } | null
  deletedAt?: unknown
}

export interface DriverAccountInput {
  transactions?: DriverTxnLike[]
  logs?: RentLogLike[]
  entries?: DriverEntryLike[]
}

export interface DriverAccountSummary {
  /** Driver-paid expenses (the only source of repair money owed). */
  driverPaidTotal: number
  /** Rent deducted from money owed to the driver. */
  rentOffsetTotal: number
  /** Cash settlements paid back to the driver. */
  cashSettledTotal: number
  /** Opening/adjustment amounts owed to the driver. */
  openingOwedTotal: number
  /** Opening/adjustment amounts the driver owes the business. */
  driverOwesTotal: number
  /** Unpaid rent still owed by the driver (after deposit applied to arrears). */
  rentReceivableTotal: number
  /** Deposit applied against rent arrears. */
  depositAppliedToArrearsTotal: number
  /** Security deposit currently held (not income). */
  depositHeld: number
  /**
   * Repair/opening money owed to the driver still unsettled — the ceiling
   * for rent offsets and cash settlements. Deposit excluded.
   */
  payableOwed: number
  /** Everything the driver owes the business (arrears + opening/adjustments). */
  driverOwesBusiness: number
  /**
   * Net owed to the driver, excluding the deposit (shown separately).
   * Positive = business owes driver; negative = driver owes business.
   */
  owedToDriver: number
  /** owedToDriver + depositHeld: everything the driver would get back. */
  netWithDeposit: number
}

function amount(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

/** Cash part of a day's rent. Old logs: received = full rent, else 0. */
export function rentCashReceived(log: RentLogLike): number {
  if (typeof log.rentCashReceivedLkr === 'number' && Number.isFinite(log.rentCashReceivedLkr)) {
    return Math.max(0, log.rentCashReceivedLkr)
  }
  return log.status === 'received' ? amount(log.vehicleRentLkr) : 0
}

export function rentOffset(log: RentLogLike): number {
  return amount(log.rentOffsetLkr)
}

/** Unpaid part of a day's rent: rent − cash − offset (never negative). */
export function rentReceivable(log: RentLogLike): number {
  if (
    log.rentCashReceivedLkr == null &&
    log.rentOffsetLkr == null &&
    typeof log.rentReceivableLkr === 'number'
  ) {
    return amount(log.rentReceivableLkr)
  }
  const rent = amount(log.vehicleRentLkr)
  if (rent === 0) return 0
  // Repair/leave days carry no rent expectation on old rows.
  if (
    (log.status === 'repair_day' || log.status === 'leave') &&
    log.rentCashReceivedLkr == null &&
    log.rentOffsetLkr == null
  ) {
    return 0
  }
  return round2(
    Math.max(0, rent - rentCashReceived(log) - rentOffset(log) - amount(log.settledAmountLkr)),
  )
}

export interface RentSettlement {
  rentCashReceivedLkr: number
  rentOffsetLkr: number
  rentReceivableLkr: number
}

/**
 * Resolve how a day's rent was settled. Explicit admin/manager input wins;
 * absent input preserves an existing settlement (driver edits must not wipe
 * a manager's offset); otherwise the old defaults apply (received = all
 * cash, pending/repair/leave = no cash). Cash + offset never exceed rent.
 */
export function resolveRentSettlement(input: {
  rentLkr: number
  status: LogStatus
  rentCashReceivedLkr?: number | null
  rentOffsetLkr?: number | null
  settledAmountLkr?: number | null
  settledByDate?: string | null
  existing?: RentLogLike | null
}): RentSettlement {
  const rent = round2(Math.max(0, input.rentLkr))
  const hasCash = input.rentCashReceivedLkr != null
  const hasOffset = input.rentOffsetLkr != null
  let offset = hasOffset
    ? round2(Math.max(0, input.rentOffsetLkr ?? 0))
    : rentOffset(input.existing ?? {})
  offset = Math.min(offset, rent)
  let cash: number
  if (hasCash) {
    cash = round2(Math.max(0, input.rentCashReceivedLkr ?? 0))
  } else if (input.existing && input.existing.rentCashReceivedLkr != null) {
    cash = rentCashReceived(input.existing)
  } else {
    cash = input.status === 'received' ? rent - offset : 0
  }
  cash = Math.min(cash, round2(rent - offset))
  return {
    rentCashReceivedLkr: round2(cash),
    rentOffsetLkr: round2(offset),
    rentReceivableLkr: round2(rent - cash - offset),
  }
}

/**
 * Cash effect of a driver-account entry, computed from the entry directly
 * (no linked transaction, so profit totals are never touched — plan C).
 * Deposit received is cash in (held, not income); returning it or settling
 * repair money in cash is cash out. Applied/opening/adjustment move no cash.
 */
export function driverEntryCashEffect(entry: DriverEntryLike): number {
  if (entry.deletedAt) return 0
  const value = amount(entry.amountLkr)
  switch (entry.kind) {
    case 'deposit_received':
      return value
    case 'deposit_returned':
    case 'cash_settlement':
      return -value
    default:
      return 0
  }
}

export function driverAccountSummary(input: DriverAccountInput): DriverAccountSummary {
  let driverPaidTotal = 0
  for (const txn of input.transactions ?? []) {
    if (txn.deletedAt || !txn.includeInAccountsLedger) continue
    if (txn.type !== 'expense') continue
    if (!Number.isFinite(txn.amountLkr) || txn.amountLkr <= 0) continue
    driverPaidTotal += amount(txn.driverPaidLkr)
  }

  let rentOffsetTotal = 0
  let rentReceivableGross = 0
  const receivableByLogId = new Map<string, number>()
  for (const log of input.logs ?? []) {
    if (log.deletedAt) continue
    rentOffsetTotal += rentOffset(log)
    const receivable = rentReceivable(log)
    rentReceivableGross += receivable
    if (log.id) receivableByLogId.set(log.id, receivable)
  }

  let cashSettledTotal = 0
  let openingOwedTotal = 0
  let driverOwesTotal = 0
  let depositHeld = 0
  // Deposit applied to arrears reduces only the referenced day's receivable
  // (plan H5), capped per referenced log so a double application in stored
  // data can never drive arrears negative.
  const appliedByRef = new Map<string, number>()
  let appliedArrearsUncapped = 0
  for (const entry of input.entries ?? []) {
    if (entry.deletedAt) continue
    const value = amount(entry.amountLkr)
    switch (entry.kind) {
      case 'deposit_received':
      case 'opening_deposit_held':
        depositHeld += value
        break
      case 'deposit_returned':
        depositHeld -= value
        break
      case 'deposit_applied': {
        depositHeld -= value
        if (entry.appliedTo?.kind === 'arrears') {
          const refId = entry.appliedTo.refId
          appliedByRef.set(refId, (appliedByRef.get(refId) ?? 0) + value)
          appliedArrearsUncapped += value
        }
        break
      }
      case 'cash_settlement':
        cashSettledTotal += value
        break
      case 'opening_owed_to_driver':
      case 'adjustment_owed_to_driver':
        openingOwedTotal += value
        break
      case 'opening_driver_owes':
      case 'adjustment_driver_owes':
        driverOwesTotal += value
        break
    }
  }
  let depositAppliedToArrearsTotal = 0
  if (receivableByLogId.size > 0) {
    for (const [refId, applied] of appliedByRef) {
      depositAppliedToArrearsTotal += Math.min(applied, receivableByLogId.get(refId) ?? 0)
    }
  } else {
    depositAppliedToArrearsTotal = Math.min(appliedArrearsUncapped, rentReceivableGross)
  }
  const rentReceivableTotal = Math.max(0, rentReceivableGross - depositAppliedToArrearsTotal)

  const payableOwed =
    driverPaidTotal + openingOwedTotal - rentOffsetTotal - cashSettledTotal
  const driverOwesBusiness = driverOwesTotal + rentReceivableTotal
  const owedToDriver = payableOwed - driverOwesBusiness

  return {
    driverPaidTotal: round2(driverPaidTotal),
    rentOffsetTotal: round2(rentOffsetTotal),
    cashSettledTotal: round2(cashSettledTotal),
    openingOwedTotal: round2(openingOwedTotal),
    driverOwesTotal: round2(driverOwesTotal),
    rentReceivableTotal: round2(rentReceivableTotal),
    depositAppliedToArrearsTotal: round2(depositAppliedToArrearsTotal),
    depositHeld: round2(depositHeld),
    payableOwed: round2(payableOwed),
    driverOwesBusiness: round2(driverOwesBusiness),
    owedToDriver: round2(owedToDriver),
    netWithDeposit: round2(owedToDriver + depositHeld),
  }
}

/**
 * Net amount the business currently owes the driver (deposit excluded).
 */
export function driverOwed(input: DriverAccountInput): number {
  return driverAccountSummary(input).owedToDriver
}

/**
 * Ceiling for a new rent offset / cash settlement: repair + opening money
 * owed to the driver, minus offsets and settlements already made. Unpaid
 * rent and the deposit never count towards it.
 */
export function driverPayableOwed(input: DriverAccountInput): number {
  return driverAccountSummary(input).payableOwed
}

/* ------------------------------------------------- entry validation (Phase 3) */

export type DriverEntryValidationError =
  | 'settlement_exceeds_owed'
  | 'deposit_exceeds_held'
  | 'applied_exceeds_ref'
  | 'applied_ref_missing'

/**
 * Ceiling checks for a new/edited entry against the balance WITHOUT that
 * entry (caller excludes the entry being edited). Returns the error code
 * and the ceiling, or null when the entry is allowed.
 */
export function validateDriverEntry(
  entry: DriverEntryLike,
  context: DriverAccountInput,
): { code: DriverEntryValidationError; ceilingLkr: number } | null {
  const summary = driverAccountSummary(context)
  const value = amount(entry.amountLkr)
  if (entry.kind === 'cash_settlement' && value > summary.payableOwed + 0.01) {
    return { code: 'settlement_exceeds_owed', ceilingLkr: summary.payableOwed }
  }
  if (
    (entry.kind === 'deposit_returned' || entry.kind === 'deposit_applied') &&
    value > summary.depositHeld + 0.01
  ) {
    return { code: 'deposit_exceeds_held', ceilingLkr: summary.depositHeld }
  }
  if (entry.kind === 'deposit_applied') {
    if (!entry.appliedTo) return { code: 'applied_ref_missing', ceilingLkr: 0 }
    const alreadyApplied = (context.entries ?? [])
      .filter(
        (other) =>
          !other.deletedAt &&
          other.kind === 'deposit_applied' &&
          other.appliedTo?.kind === entry.appliedTo?.kind &&
          other.appliedTo?.refId === entry.appliedTo?.refId,
      )
      .reduce((sum, other) => sum + amount(other.amountLkr), 0)
    let refAmount: number | null = null
    if (entry.appliedTo.kind === 'arrears') {
      const log = (context.logs ?? []).find(
        (row) => !row.deletedAt && row.id === entry.appliedTo?.refId,
      )
      if (log) refAmount = rentReceivable(log)
    } else {
      const txn = (context.transactions ?? []).find(
        (row) => !row.deletedAt && row.id === entry.appliedTo?.refId,
      )
      if (txn && txn.type === 'expense') refAmount = amount(txn.amountLkr)
    }
    if (refAmount === null) return { code: 'applied_ref_missing', ceilingLkr: 0 }
    const ceiling = round2(Math.max(0, refAmount - alreadyApplied))
    if (value > ceiling + 0.01) return { code: 'applied_exceeds_ref', ceilingLkr: ceiling }
  }
  return null
}

/* ------------------------------------------------------- statement (Phase 3) */

export interface DriverStatementRow {
  id: string
  businessDate: string
  /** i18n suffix under driverAccount.kind.* / statement.* */
  labelKey: string
  /** Signed effect on net-with-deposit (positive = driver gets more back). */
  amountLkr: number
  /** Running net-with-deposit after this row. */
  balanceLkr: number
  notes: string
  /** Set only for explicit entries, which the page can edit/delete. */
  entryId: string | null
  /** Derived rows: the source record to edit (pending rent / driver-paid repair). */
  source: { kind: 'transaction' | 'vehicleLog'; id: string } | null
}

/**
 * Dated statement derived from source records, oldest first. The final
 * running balance equals summary.netWithDeposit.
 */
export function driverStatement(input: DriverAccountInput): DriverStatementRow[] {
  const rows: Omit<DriverStatementRow, 'balanceLkr'>[] = []
  for (const txn of input.transactions ?? []) {
    if (txn.deletedAt || !txn.includeInAccountsLedger || txn.type !== 'expense') continue
    const paid = amount(txn.driverPaidLkr)
    if (paid <= 0) continue
    rows.push({
      id: `txn_${txn.id ?? ''}`,
      businessDate: txn.businessDate ?? '',
      labelKey: 'driverPaidRepair',
      amountLkr: paid,
      notes: txn.notes?.trim() || txn.category || '',
      entryId: null,
      source: txn.id ? { kind: 'transaction', id: txn.id } : null,
    })
  }
  for (const log of input.logs ?? []) {
    if (log.deletedAt) continue
    const offset = rentOffset(log)
    if (offset > 0) {
      rows.push({
        id: `offset_${log.id ?? ''}`,
        businessDate: log.businessDate ?? '',
        labelKey: 'rentOffset',
        amountLkr: -offset,
        notes: '',
        entryId: null,
        source: log.id ? { kind: 'vehicleLog', id: log.id } : null,
      })
    }
    const receivable = rentReceivable(log)
    if (receivable > 0) {
      rows.push({
        id: `arrears_${log.id ?? ''}`,
        businessDate: log.businessDate ?? '',
        labelKey: 'rentUnpaid',
        amountLkr: -receivable,
        notes: '',
        entryId: null,
        source: log.id ? { kind: 'vehicleLog', id: log.id } : null,
      })
    }
  }
  for (const entry of input.entries ?? []) {
    if (entry.deletedAt) continue
    const value = amount(entry.amountLkr)
    if (value <= 0) continue
    // Deposit applied to arrears cancels that day's unpaid-rent row (which
    // is already in the statement), so it must not move the balance again;
    // applied to a damage expense simply reduces the deposit held.
    const appliedToArrears =
      entry.kind === 'deposit_applied' && entry.appliedTo?.kind === 'arrears'
    const signed =
      entry.kind === 'deposit_received' ||
      entry.kind === 'opening_deposit_held' ||
      entry.kind === 'opening_owed_to_driver' ||
      entry.kind === 'adjustment_owed_to_driver'
        ? value
        : appliedToArrears
          ? 0
          : -value
    rows.push({
      id: `entry_${entry.id ?? ''}`,
      businessDate: entry.businessDate ?? '',
      labelKey: entry.kind,
      amountLkr: signed,
      notes: entry.notes?.trim() ?? '',
      entryId: entry.id ?? null,
      source: null,
    })
  }
  rows.sort(
    (a, b) =>
      a.businessDate.localeCompare(b.businessDate) || a.id.localeCompare(b.id),
  )
  let balance = 0
  return rows.map((row) => {
    balance = round2(balance + row.amountLkr)
    return { ...row, amountLkr: round2(row.amountLkr), balanceLkr: balance }
  })
}


/* ------------------------------------------------- driver profile scoping */

/**
 * Which slice of the records a balance is about. Exactly one mode:
 * - driverId set: only that driver's stamped records (any vehicle — a
 *   driver who moves vehicles keeps one balance).
 * - legacyVehicleId set: only unstamped (pre-profile) records of that
 *   vehicle. Driver-paid expenses have no vehicle on old rows, so they are
 *   matched by the vehicle's income account (legacyVehicleAccountId).
 * - vehicleId set: every record of that vehicle, stamped or legacy.
 * Aggregate/Home totals use no scope at all, so nothing double-counts.
 */
export interface DriverScope {
  driverId?: string | null
  legacyVehicleId?: string | null
  legacyVehicleAccountId?: string | null
  vehicleId?: string | null
  vehicleAccountId?: string | null
}

function txnInScope(txn: DriverTxnLike, scope: DriverScope): boolean {
  if (scope.driverId) return txn.driverId === scope.driverId
  const vehicleId = scope.legacyVehicleId ?? scope.vehicleId
  if (!vehicleId) return true
  if (scope.legacyVehicleId && txn.driverId) return false
  if (txn.vehicleId) return txn.vehicleId === vehicleId
  const accountId = scope.legacyVehicleAccountId ?? scope.vehicleAccountId
  return accountId != null && txn.accountId === accountId
}

export function scopeDriverRecords<
  T extends DriverTxnLike,
  L extends RentLogLike,
  E extends DriverEntryLike,
>(
  input: { transactions?: T[]; logs?: L[]; entries?: E[] },
  scope: DriverScope,
): { transactions: T[]; logs: L[]; entries: E[] } {
  const vehicleId = scope.legacyVehicleId ?? scope.vehicleId
  const inScope = (row: { vehicleId?: string; driverId?: string | null }) => {
    if (scope.driverId) return row.driverId === scope.driverId
    if (!vehicleId) return true
    if (scope.legacyVehicleId && row.driverId) return false
    return row.vehicleId === vehicleId
  }
  return {
    transactions: (input.transactions ?? []).filter((txn) => txnInScope(txn, scope)),
    logs: (input.logs ?? []).filter(inScope),
    entries: (input.entries ?? []).filter(inScope),
  }
}

/** Effective deposit target: the driver profile's target wins over the vehicle's. */
export function effectiveDepositTarget(
  driver: { securityDepositTargetLkr?: number | null } | null | undefined,
  vehicle: { securityDepositTargetLkr?: number | null } | null | undefined,
): number | null {
  if (driver?.securityDepositTargetLkr != null) return driver.securityDepositTargetLkr
  return vehicle?.securityDepositTargetLkr ?? null
}

/** Plan v2 Phase 2 helpers: one driver's records, across vehicles. */
export function forDriver<
  T extends DriverTxnLike,
  L extends RentLogLike,
  E extends DriverEntryLike,
>(
  input: { transactions?: T[]; logs?: L[]; entries?: E[] },
  driverId: string,
): { transactions: T[]; logs: L[]; entries: E[] } {
  return scopeDriverRecords(input, { driverId })
}

/** Unassigned (legacy, no driverId) records of one vehicle. */
export function forUnassigned<
  T extends DriverTxnLike,
  L extends RentLogLike,
  E extends DriverEntryLike,
>(
  input: { transactions?: T[]; logs?: L[]; entries?: E[] },
  vehicleId: string,
  vehicleAccountId?: string | null,
): { transactions: T[]; logs: L[]; entries: E[] } {
  return scopeDriverRecords(input, {
    legacyVehicleId: vehicleId,
    legacyVehicleAccountId: vehicleAccountId ?? null,
  })
}

export interface UnpaidRentDay {
  logId: string
  businessDate: string
  vehicleId: string
  rentLkr: number
  cashReceivedLkr: number
  offsetLkr: number
  owedLkr: number
}

/**
 * Returns live vehicle logs that still have unpaid rent (receivable > 0),
 * sorted oldest first so extra cash paid today can be applied to the oldest
 * arrears first.
 */
export function listUnpaidRentDays(
  logs: readonly RentLogLike[],
  excludeLogId?: string | null,
): UnpaidRentDay[] {
  const out: UnpaidRentDay[] = []
  for (const log of logs) {
    if (!log || log.deletedAt || !log.id) continue
    if (excludeLogId && log.id === excludeLogId) continue
    const owed = rentReceivable(log)
    if (owed <= 0.009) continue
    out.push({
      logId: log.id,
      businessDate: log.businessDate ?? '',
      vehicleId: log.vehicleId ?? '',
      rentLkr: round2(amount(log.vehicleRentLkr)),
      cashReceivedLkr: round2(rentCashReceived(log)),
      offsetLkr: round2(rentOffset(log)),
      owedLkr: round2(owed),
    })
  }
  return out.sort(
    (a, b) => a.businessDate.localeCompare(b.businessDate) || a.logId.localeCompare(b.logId),
  )
}

/** Suggests an oldest-first allocation of extra cash received across unpaid days. */
export function suggestExtraRentAllocation(
  unpaidDays: readonly UnpaidRentDay[],
  extraAmountLkr: number,
): Record<string, number> {
  let remaining = round2(Math.max(0, extraAmountLkr))
  const out: Record<string, number> = {}
  for (const day of unpaidDays) {
    if (remaining <= 0.009) break
    const apply = round2(Math.min(day.owedLkr, remaining))
    if (apply > 0) {
      out[day.logId] = apply
      remaining = round2(remaining - apply)
    }
  }
  return out
}
