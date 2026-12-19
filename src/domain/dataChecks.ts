import { round2 } from '@/domain/calc'
import { endOfMonth } from '@/lib/dates'
import { accountCashBalances } from '@/domain/balances'
import { driverAccountSummary, effectiveDepositTarget, rentCashReceived, rentReceivable, scopeDriverRecords } from '@/domain/driverAccount'
import { loanProgress } from '@/domain/loans'
import { isDriverActive, vehicleStatus } from '@/domain/entityStatus'
import type { Account, DriverAccountEntry, DriverProfile, Loan, Transaction, Vehicle, VehicleLog } from '@/types/models'

/**
 * Phase 10 automatic data checks. Pure functions over live records; they
 * only ever SHOW problems — nothing here fixes or deletes anything.
 *
 * Every warning carries a stable id built from its kind and the record ids
 * involved, so marking it "This is correct" (persisted in `dataChecks`)
 * keeps it dismissed across reloads and unrelated edits. If the set of
 * records in a group warning changes, the id changes and it is shown again.
 */

export type WarningKind =
  | 'duplicate-log'
  | 'odometer-lower'
  | 'odometer-jump'
  | 'rent-zero'
  | 'rent-unusual'
  | 'repair-leave-rent'
  | 'log-without-transaction'
  | 'transaction-without-log'
  | 'duplicate-expense'
  | 'future-date'
  | 'missing-proof'
  | 'deposit-below-target'
  | 'driver-owes-old'
  | 'offset-exceeds-owed'
  | 'cash-impact-mismatch'
  | 'loan-overpaid'
  | 'negative-cash-balance'
  | 'loan-income-unlinked'
  | 'deposit-applied-over'
  | 'driver-paid-inconsistent'
  | 'unknown-driver'
  | 'driver-paid-unassigned'
  | 'driver-two-vehicles'

export interface WarningRef {
  recordType: 'log' | 'transaction' | 'driver-account' | 'loan' | 'account'
  id: string
  businessDate: string
}

export interface DataWarning {
  /** Stable identity used for "This is correct" dismissals. */
  id: string
  kind: WarningKind
  /** Business date the warning is about (for sorting and display). */
  businessDate: string
  vehicleId: string | null
  /** Records to link to their edit screens. */
  refs: WarningRef[]
  /** Numbers/strings the UI interpolates into the explanation. */
  values: Record<string, number | string>
}

/** Odometer jump (km) between consecutive recorded days that is implausible. */
export const ODOMETER_JUMP_KM = 1000
/**
 * "Rent very different from usual": the usual rent is the MEDIAN received
 * rent (> 0) for that vehicle, needing at least 5 samples so one odd day
 * cannot define "usual". A day is flagged when its rent is below half or
 * above 1.5x the median AND at least LKR 1,000 away from it.
 */
export const RENT_UNUSUAL_MIN_SAMPLES = 5
export const RENT_UNUSUAL_LOW_RATIO = 0.5
export const RENT_UNUSUAL_HIGH_RATIO = 1.5
export const RENT_UNUSUAL_MIN_DIFF_LKR = 1000
/** Unpaid rent older than this many days is flagged (Phase 6). */
export const DRIVER_OWES_OLD_DAYS = 7

type LogLike = Pick<
  VehicleLog,
  | 'id'
  | 'businessDate'
  | 'vehicleId'
  | 'status'
  | 'vehicleRentLkr'
  | 'odometerReading'
  | 'proofUrl'
  | 'includeInAccountsLedger'
  | 'linkedTransactionId'
  | 'rentCashReceivedLkr'
  | 'rentOffsetLkr'
  | 'driverId'
> & { deletedAt?: unknown }

type TxnLike = Pick<
  Transaction,
  | 'id'
  | 'businessDate'
  | 'accountId'
  | 'type'
  | 'category'
  | 'amountLkr'
  | 'proofUrl'
  | 'includeInAccountsLedger'
  | 'linkedVehicleLogId'
  | 'loanId'
> &
  Partial<
    Pick<
      Transaction,
      | 'netImpactLkr'
      | 'cashImpactLkr'
      | 'driverPaidLkr'
      | 'loanFundedLkr'
      | 'fundedByLoanId'
      | 'principalLkr'
      | 'interestLkr'
      | 'driverId'
      | 'vehicleId'
    >
  > & { deletedAt?: unknown }

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? sorted[mid]
    : round2((sorted[mid - 1] + sorted[mid]) / 2)
}

const KIND_ORDER: WarningKind[] = [
  'duplicate-log',
  'odometer-lower',
  'odometer-jump',
  'rent-zero',
  'rent-unusual',
  'repair-leave-rent',
  'log-without-transaction',
  'transaction-without-log',
  'duplicate-expense',
  'future-date',
  'missing-proof',
  'deposit-below-target',
  'driver-owes-old',
  'offset-exceeds-owed',
  'cash-impact-mismatch',
  'loan-overpaid',
  'negative-cash-balance',
  'loan-income-unlinked',
  'deposit-applied-over',
  'driver-paid-inconsistent',
  'unknown-driver',
  'driver-paid-unassigned',
  'driver-two-vehicles',
]

export function runDataChecks(input: {
  logs: LogLike[]
  transactions: TxnLike[]
  today: string
  vehicles?: (Pick<Vehicle, 'id' | 'plateNumber' | 'securityDepositTargetLkr' | 'isActive'> & Partial<Pick<Vehicle, 'accountId' | 'currentDriverId' | 'status' | 'deletedAt'>>)[]
  drivers?: (Pick<DriverProfile, 'id' | 'name' | 'securityDepositTargetLkr' | 'isActive'> & Partial<Pick<DriverProfile, 'status' | 'deletedAt'>>)[]
  accounts?: Pick<Account, 'id' | 'name' | 'type' | 'openingBalanceLkr' | 'openingBalanceDate'>[]
  loans?: (Pick<Loan, 'id' | 'name' | 'amountBorrowedLkr' | 'startDate' | 'repaymentType' | 'interestType' | 'monthlyInstallmentLkr' | 'dueDayOfMonth' | 'termMonths' | 'paidBeforeAppLkr' | 'isActive'> & { deletedAt?: unknown })[]
  driverEntries?: (Pick<DriverAccountEntry, 'id' | 'vehicleId' | 'driverId' | 'kind' | 'amountLkr' | 'businessDate' | 'accountId' | 'appliedTo'> & { deletedAt?: unknown })[]
}): DataWarning[] {
  const logs = input.logs.filter((log) => !log.deletedAt)
  const txns = input.transactions.filter((txn) => !txn.deletedAt)
  const warnings: DataWarning[] = []
  const logById = new Map(logs.map((log) => [log.id, log]))
  const txnById = new Map(txns.map((txn) => [txn.id, txn]))

  /* Duplicate logs: same vehicle + date, more than one live log. */
  const logsByVehicleDate = new Map<string, LogLike[]>()
  for (const log of logs) {
    const key = `${log.vehicleId}|${log.businessDate}`
    const group = logsByVehicleDate.get(key) ?? []
    group.push(log)
    logsByVehicleDate.set(key, group)
  }
  for (const group of logsByVehicleDate.values()) {
    if (group.length < 2) continue
    const sorted = [...group].sort((a, b) => a.id.localeCompare(b.id))
    warnings.push({
      id: `duplicate-log:${sorted.map((log) => log.id).join('+')}`,
      kind: 'duplicate-log',
      businessDate: sorted[0].businessDate,
      vehicleId: sorted[0].vehicleId,
      refs: sorted.map((log) => ({
        recordType: 'log',
        id: log.id,
        businessDate: log.businessDate,
      })),
      values: { count: sorted.length },
    })
  }

  /* Odometer: lower than the previous recorded day, or a jump over 1,000 km.
     One representative reading per vehicle per date (the largest), so a
     duplicate-log day does not also produce odometer noise. */
  const readingsByVehicle = new Map<string, Map<string, LogLike>>()
  for (const log of logs) {
    if (typeof log.odometerReading !== 'number' || !Number.isFinite(log.odometerReading)) {
      continue
    }
    const byDate = readingsByVehicle.get(log.vehicleId) ?? new Map<string, LogLike>()
    const current = byDate.get(log.businessDate)
    if (!current || (log.odometerReading as number) > (current.odometerReading as number)) {
      byDate.set(log.businessDate, log)
    }
    readingsByVehicle.set(log.vehicleId, byDate)
  }
  for (const [vehicleId, byDate] of readingsByVehicle) {
    const days = [...byDate.values()].sort((a, b) =>
      a.businessDate < b.businessDate ? -1 : 1,
    )
    for (let i = 1; i < days.length; i += 1) {
      const prev = days[i - 1]
      const log = days[i]
      const prevReading = prev.odometerReading as number
      const reading = log.odometerReading as number
      const refs: WarningRef[] = [
        { recordType: 'log', id: prev.id, businessDate: prev.businessDate },
        { recordType: 'log', id: log.id, businessDate: log.businessDate },
      ]
      if (reading < prevReading) {
        warnings.push({
          id: `odometer-lower:${prev.id}+${log.id}`,
          kind: 'odometer-lower',
          businessDate: log.businessDate,
          vehicleId,
          refs,
          values: {
            reading,
            previousReading: prevReading,
            previousDate: prev.businessDate,
            differenceKm: prevReading - reading,
          },
        })
      } else if (reading - prevReading > ODOMETER_JUMP_KM) {
        warnings.push({
          id: `odometer-jump:${prev.id}+${log.id}`,
          kind: 'odometer-jump',
          businessDate: log.businessDate,
          vehicleId,
          refs,
          values: {
            reading,
            previousReading: prevReading,
            previousDate: prev.businessDate,
            differenceKm: reading - prevReading,
          },
        })
      }
    }
  }

  /* Rent checks. */
  const receivedRentsByVehicle = new Map<string, number[]>()
  for (const log of logs) {
    if (log.status === 'received' && log.vehicleRentLkr > 0) {
      const list = receivedRentsByVehicle.get(log.vehicleId) ?? []
      list.push(log.vehicleRentLkr)
      receivedRentsByVehicle.set(log.vehicleId, list)
    }
  }
  const usualRentByVehicle = new Map<string, number>()
  for (const [vehicleId, rents] of receivedRentsByVehicle) {
    if (rents.length >= RENT_UNUSUAL_MIN_SAMPLES) {
      usualRentByVehicle.set(vehicleId, median(rents))
    }
  }

  for (const log of logs) {
    const ref: WarningRef = {
      recordType: 'log',
      id: log.id,
      businessDate: log.businessDate,
    }
    if (log.status === 'received' && log.vehicleRentLkr === 0) {
      warnings.push({
        id: `rent-zero:${log.id}`,
        kind: 'rent-zero',
        businessDate: log.businessDate,
        vehicleId: log.vehicleId,
        refs: [ref],
        values: {},
      })
    }
    if (log.status === 'received' && log.vehicleRentLkr > 0) {
      const usual = usualRentByVehicle.get(log.vehicleId)
      if (
        usual !== undefined &&
        usual > 0 &&
        Math.abs(log.vehicleRentLkr - usual) >= RENT_UNUSUAL_MIN_DIFF_LKR &&
        (log.vehicleRentLkr < usual * RENT_UNUSUAL_LOW_RATIO ||
          log.vehicleRentLkr > usual * RENT_UNUSUAL_HIGH_RATIO)
      ) {
        warnings.push({
          id: `rent-unusual:${log.id}`,
          kind: 'rent-unusual',
          businessDate: log.businessDate,
          vehicleId: log.vehicleId,
          refs: [ref],
          values: { rent: log.vehicleRentLkr, usualRent: usual },
        })
      }
    }
    if (
      (log.status === 'repair_day' || log.status === 'leave') &&
      log.vehicleRentLkr > 0
    ) {
      warnings.push({
        id: `repair-leave-rent:${log.id}`,
        kind: 'repair-leave-rent',
        businessDate: log.businessDate,
        vehicleId: log.vehicleId,
        refs: [ref],
        values: { rent: log.vehicleRentLkr, status: log.status },
      })
    }

    /* Rent log without its linked transaction. A link is only expected when
       rent was collected into the ledger; pre-ledger history logs
       (includeInAccountsLedger false) correctly have no transaction. */
    if (log.vehicleRentLkr > 0 && log.includeInAccountsLedger) {
      const linked = log.linkedTransactionId
        ? txnById.get(log.linkedTransactionId)
        : undefined
      if (!linked || linked.linkedVehicleLogId !== log.id) {
        warnings.push({
          id: `log-without-transaction:${log.id}`,
          kind: 'log-without-transaction',
          businessDate: log.businessDate,
          vehicleId: log.vehicleId,
          refs: [ref],
          values: { rent: log.vehicleRentLkr },
        })
      }
    }
  }

  /* The reverse: a transaction linked to a log that is gone or points elsewhere. */
  for (const txn of txns) {
    if (!txn.linkedVehicleLogId) continue
    const log = logById.get(txn.linkedVehicleLogId)
    if (!log || log.linkedTransactionId !== txn.id) {
      warnings.push({
        id: `transaction-without-log:${txn.id}`,
        kind: 'transaction-without-log',
        businessDate: txn.businessDate,
        vehicleId: log?.vehicleId ?? null,
        refs: [
          { recordType: 'transaction', id: txn.id, businessDate: txn.businessDate },
        ],
        values: { amount: txn.amountLkr, category: txn.category },
      })
    }
  }

  /* Duplicate expenses: same date + amount + category. */
  const expensesByKey = new Map<string, TxnLike[]>()
  for (const txn of txns) {
    if (txn.type !== 'expense') continue
    const key = `${txn.businessDate}|${round2(txn.amountLkr)}|${txn.category.trim().toLowerCase()}`
    const group = expensesByKey.get(key) ?? []
    group.push(txn)
    expensesByKey.set(key, group)
  }
  for (const group of expensesByKey.values()) {
    if (group.length < 2) continue
    const sorted = [...group].sort((a, b) => a.id.localeCompare(b.id))
    warnings.push({
      id: `duplicate-expense:${sorted.map((txn) => txn.id).join('+')}`,
      kind: 'duplicate-expense',
      businessDate: sorted[0].businessDate,
      vehicleId: null,
      refs: sorted.map((txn) => ({
        recordType: 'transaction',
        id: txn.id,
        businessDate: txn.businessDate,
      })),
      values: {
        count: sorted.length,
        amount: sorted[0].amountLkr,
        category: sorted[0].category,
      },
    })
  }

  /* Future dates. */
  for (const log of logs) {
    if (log.businessDate > input.today) {
      warnings.push({
        id: `future-date:log:${log.id}`,
        kind: 'future-date',
        businessDate: log.businessDate,
        vehicleId: log.vehicleId,
        refs: [{ recordType: 'log', id: log.id, businessDate: log.businessDate }],
        values: {},
      })
    }
  }
  for (const txn of txns) {
    if (txn.businessDate > input.today) {
      warnings.push({
        id: `future-date:txn:${txn.id}`,
        kind: 'future-date',
        businessDate: txn.businessDate,
        vehicleId: null,
        refs: [
          { recordType: 'transaction', id: txn.id, businessDate: txn.businessDate },
        ],
        values: { amount: txn.amountLkr, category: txn.category },
      })
    }
  }

  /* Records without proof. A linked rent transaction's proof lives on its
     log, so it is never double-counted; repair/leave days with no rent are
     not expected to have proof. */
  for (const log of logs) {
    if (log.proofUrl) continue
    if (log.vehicleRentLkr <= 0 && log.status !== 'received' && log.status !== 'pending') {
      continue
    }
    warnings.push({
      id: `missing-proof:log:${log.id}`,
      kind: 'missing-proof',
      businessDate: log.businessDate,
      vehicleId: log.vehicleId,
      refs: [{ recordType: 'log', id: log.id, businessDate: log.businessDate }],
      values: { rent: log.vehicleRentLkr },
    })
  }
  for (const txn of txns) {
    if (txn.proofUrl || txn.linkedVehicleLogId || !txn.includeInAccountsLedger) continue
    warnings.push({
      id: `missing-proof:txn:${txn.id}`,
      kind: 'missing-proof',
      businessDate: txn.businessDate,
      vehicleId: null,
      refs: [{ recordType: 'transaction', id: txn.id, businessDate: txn.businessDate }],
      values: { amount: txn.amountLkr, category: txn.category },
    })
  }


  /* ---- Phase 6: driver account, loans, cash truth checks. Show only. ---- */
  const vehicles = input.vehicles ?? []
  const accounts = input.accounts ?? []
  const loans = (input.loans ?? []).filter((loan) => !loan.deletedAt)
  const entries = (input.driverEntries ?? []).filter((entry) => !entry.deletedAt)
  const dayDiff = (to: string, from: string) =>
    Math.round((Date.parse(to) - Date.parse(from)) / 86400000)

  const summaryAll = driverAccountSummary({ transactions: txns.map((t) => ({ ...t, driverPaidLkr: t.driverPaidLkr ?? null })), logs, entries })
  // Deposit below target, per driver profile (profile target wins over the
  // vehicle target). A vehicle with no current driver keeps the old
  // vehicle/legacy check so pre-profile deposits are still flagged once.
  const drivers = input.drivers ?? []
  const driverNameById = new Map(drivers.map((driver) => [driver.id, driver.name]))
  for (const driver of drivers) {
    if (!isDriverActive(driver)) continue
    const assigned = vehicles.find((vehicle) => vehicle.currentDriverId === driver.id)
    const target = effectiveDepositTarget(driver, assigned) ?? 0
    if (target <= 0) continue
    const held = driverAccountSummary({
      entries: entries.filter((entry) => entry.driverId === driver.id),
    }).depositHeld
    if (held < target) {
      warnings.push({
        id: `deposit-below-target:driver:${driver.id}:${held}:${target}`,
        kind: 'deposit-below-target',
        businessDate: input.today,
        vehicleId: assigned?.id ?? null,
        refs: [{ recordType: 'driver-account', id: driver.id, businessDate: input.today }],
        values: { held, target, still: round2(target - held), driver: driver.name },
      })
    }
  }
  for (const vehicle of vehicles) {
    if (vehicleStatus(vehicle) !== 'active' || vehicle.currentDriverId) continue
    const target = vehicle.securityDepositTargetLkr ?? 0
    if (target > 0) {
      const held = driverAccountSummary({
        entries: entries.filter((e) => e.vehicleId === vehicle.id && !e.driverId),
      }).depositHeld
      if (held < target) {
        warnings.push({
          id: `deposit-below-target:${vehicle.id}:${held}:${target}`,
          kind: 'deposit-below-target',
          businessDate: input.today,
          vehicleId: vehicle.id,
          refs: [{ recordType: 'driver-account', id: vehicle.id, businessDate: input.today }],
          values: { held, target, still: round2(target - held) },
        })
      }
    }
  }
  // Offset/settlement over what is owed, checked per driver (and per
  // vehicle legacy slice) so one driver's money cannot hide another's.
  const payableScopes: { label: string; vehicleId: string | null; summary: ReturnType<typeof driverAccountSummary> }[] = []
  for (const driver of drivers) {
    payableScopes.push({
      label: driver.name,
      vehicleId: vehicles.find((v) => v.currentDriverId === driver.id)?.id ?? null,
      summary: driverAccountSummary(
        scopeDriverRecords(
          { transactions: txns.map((t) => ({ ...t, driverPaidLkr: t.driverPaidLkr ?? null })), logs, entries },
          { driverId: driver.id },
        ),
      ),
    })
  }
  for (const vehicle of vehicles) {
    payableScopes.push({
      label: vehicle.plateNumber,
      vehicleId: vehicle.id,
      summary: driverAccountSummary(
        scopeDriverRecords(
          { transactions: txns.map((t) => ({ ...t, driverPaidLkr: t.driverPaidLkr ?? null })), logs, entries },
          { legacyVehicleId: vehicle.id, legacyVehicleAccountId: vehicle.accountId ?? null },
        ),
      ),
    })
  }
  if (payableScopes.length === 0 && summaryAll.payableOwed < 0) {
    warnings.push({
      id: `offset-exceeds-owed:${summaryAll.payableOwed}`,
      kind: 'offset-exceeds-owed',
      businessDate: input.today,
      vehicleId: null,
      refs: [{ recordType: 'driver-account', id: 'driver-account', businessDate: input.today }],
      values: { amount: round2(-summaryAll.payableOwed) },
    })
  }
  for (const scope of payableScopes) {
    if (scope.summary.payableOwed < 0) {
      warnings.push({
        id: `offset-exceeds-owed:${scope.label}:${scope.summary.payableOwed}`,
        kind: 'offset-exceeds-owed',
        businessDate: input.today,
        vehicleId: scope.vehicleId,
        refs: [{ recordType: 'driver-account', id: 'driver-account', businessDate: input.today }],
        values: { amount: round2(-scope.summary.payableOwed), driver: scope.label },
      })
    }
  }
  if (summaryAll.depositHeld < 0) {
    warnings.push({
      id: `deposit-applied-over:held:${summaryAll.depositHeld}`,
      kind: 'deposit-applied-over',
      businessDate: input.today,
      vehicleId: vehicles[0]?.id ?? null,
      refs: [{ recordType: 'driver-account', id: 'driver-account', businessDate: input.today }],
      values: { amount: round2(-summaryAll.depositHeld), applied: 0, limit: 0 },
    })
  }
  for (const log of logs) {
    const receivable = rentReceivable(log)
    if (receivable > 0 && dayDiff(input.today, log.businessDate) > DRIVER_OWES_OLD_DAYS) {
      warnings.push({
        id: `driver-owes-old:${log.id}:${receivable}`,
        kind: 'driver-owes-old',
        businessDate: log.businessDate,
        vehicleId: log.vehicleId,
        refs: [{ recordType: 'log', id: log.id, businessDate: log.businessDate }],
        values: { amount: receivable, days: dayDiff(input.today, log.businessDate), driver: log.driverId ? (driverNameById.get(log.driverId) ?? '') : '' },
      })
    }
  }
  // Deposit applied twice / over the referenced amount.
  const appliedByRef = new Map<string, { total: number; count: number; kind: string; refId: string }>()
  for (const entry of entries) {
    if (entry.kind !== 'deposit_applied' || !entry.appliedTo) continue
    const key = `${entry.appliedTo.kind}:${entry.appliedTo.refId}`
    const row = appliedByRef.get(key) ?? { total: 0, count: 0, kind: entry.appliedTo.kind, refId: entry.appliedTo.refId }
    row.total += entry.amountLkr; row.count += 1
    appliedByRef.set(key, row)
  }
  for (const row of appliedByRef.values()) {
    const limit = row.kind === 'arrears'
      ? rentReceivable(logById.get(row.refId) ?? {})
      : (txnById.get(row.refId)?.amountLkr ?? 0)
    if (row.total > limit + 0.005) {
      warnings.push({
        id: `deposit-applied-over:${row.kind}:${row.refId}:${round2(row.total)}`,
        kind: 'deposit-applied-over',
        businessDate: input.today,
        vehicleId: vehicles[0]?.id ?? null,
        refs: [{ recordType: 'driver-account', id: row.refId, businessDate: input.today }],
        values: { amount: round2(row.total - limit), applied: round2(row.total), limit: round2(limit), count: row.count },
      })
    }
  }
  const accountTypeById = new Map(accounts.map((a) => [a.id, a.type]))
  for (const txn of txns) {
    const ref: WarningRef = { recordType: 'transaction', id: txn.id, businessDate: txn.businessDate }
    const driverPaid = txn.driverPaidLkr ?? 0
    if (driverPaid > 0 && (txn.type !== 'expense' || driverPaid > txn.amountLkr + 0.005)) {
      warnings.push({
        id: `driver-paid-inconsistent:${txn.id}:${driverPaid}`,
        kind: 'driver-paid-inconsistent', businessDate: txn.businessDate, vehicleId: null,
        refs: [ref], values: { amount: txn.amountLkr, driverPaid, category: txn.category },
      })
    }
    if (txn.type === 'expense' && (txn.cashImpactLkr != null || driverPaid > 0 || (txn.loanFundedLkr ?? 0) > 0)) {
      const funded = round2(driverPaid + Math.abs(txn.cashImpactLkr ?? 0) + (txn.loanFundedLkr ?? 0))
      if (Math.abs(funded - txn.amountLkr) > 0.005) {
        warnings.push({
          id: `cash-impact-mismatch:${txn.id}:${funded}`,
          kind: 'cash-impact-mismatch', businessDate: txn.businessDate, vehicleId: null,
          refs: [ref], values: { amount: txn.amountLkr, funded, category: txn.category },
        })
      }
    }
    if (txn.type === 'income' && txn.linkedVehicleLogId && txn.cashImpactLkr != null) {
      const log = logById.get(txn.linkedVehicleLogId)
      if (log && Math.abs(txn.cashImpactLkr - rentCashReceived(log)) > 0.005) {
        warnings.push({
          id: `cash-impact-mismatch:rent:${txn.id}:${txn.cashImpactLkr}`,
          kind: 'cash-impact-mismatch', businessDate: txn.businessDate, vehicleId: log.vehicleId,
          refs: [ref], values: { amount: txn.amountLkr, funded: txn.cashImpactLkr, category: txn.category },
        })
      }
    }
    if (txn.type === 'income' && !txn.loanId && !txn.linkedVehicleLogId &&
        (accountTypeById.get(txn.accountId) === 'loan' || txn.category.trim().toUpperCase() === 'LOAN')) {
      warnings.push({
        id: `loan-income-unlinked:${txn.id}`,
        kind: 'loan-income-unlinked', businessDate: txn.businessDate, vehicleId: null,
        refs: [ref], values: { amount: txn.amountLkr, category: txn.category },
      })
    }
  }
  for (const loan of loans) {
    if (loan.isActive === false) continue
    const progress = loanProgress(loan, txns.map((t) => ({ ...t, principalLkr: t.principalLkr ?? null, interestLkr: t.interestLkr ?? null, loanFundedLkr: t.loanFundedLkr ?? null, fundedByLoanId: t.fundedByLoanId ?? null })), input.today)
    if (progress.overpaidBy > 0) {
      warnings.push({
        id: `loan-overpaid:${loan.id}:${progress.overpaidBy}`,
        kind: 'loan-overpaid', businessDate: input.today, vehicleId: null,
        refs: [{ recordType: 'loan', id: loan.id, businessDate: input.today }],
        values: { amount: progress.overpaidBy, name: loan.name },
      })
    }
  }
  if (accounts.length > 0) {
    const balances = accountCashBalances(accounts, txns.map((t) => ({ ...t, netImpactLkr: t.netImpactLkr ?? (t.type === 'income' ? t.amountLkr : -t.amountLkr) })), entries, input.today)
    for (const row of balances.rows) {
      if (row.hasOpeningBalance && row.balance < 0) {
        warnings.push({
          id: `negative-cash-balance:${row.accountId}:${row.balance}`,
          kind: 'negative-cash-balance', businessDate: input.today, vehicleId: null,
          refs: [{ recordType: 'account', id: row.accountId, businessDate: input.today }],
          values: { amount: row.balance, name: row.name },
        })
      }
    }
  }

  // Plan v2 Phase 4 driver-profile checks (only when profiles are loaded).
  if (drivers.length > 0) {
    const known = new Set(drivers.map((d) => d.id))
    const stamped: { driverId: string; ref: WarningRef; vehicleId: string | null }[] = []
    for (const log of logs) if (log.driverId) stamped.push({ driverId: log.driverId, ref: { recordType: 'log', id: log.id, businessDate: log.businessDate }, vehicleId: log.vehicleId })
    for (const txn of txns) if (txn.driverId) stamped.push({ driverId: txn.driverId, ref: { recordType: 'transaction', id: txn.id, businessDate: txn.businessDate }, vehicleId: txn.vehicleId ?? null })
    for (const entry of entries) if (entry.driverId) stamped.push({ driverId: entry.driverId, ref: { recordType: 'driver-account', id: entry.id, businessDate: entry.businessDate }, vehicleId: entry.vehicleId })
    for (const row of stamped) {
      if (!known.has(row.driverId)) {
        warnings.push({
          id: `unknown-driver:${row.ref.recordType}:${row.ref.id}:${row.driverId}`,
          kind: 'unknown-driver', businessDate: row.ref.businessDate, vehicleId: row.vehicleId,
          refs: [row.ref], values: { driver: row.driverId },
        })
      }
    }
    for (const txn of txns) {
      if (txn.type === 'expense' && (txn.driverPaidLkr ?? 0) > 0 && (!txn.driverId || !txn.vehicleId)) {
        warnings.push({
          id: `driver-paid-unassigned:${txn.id}`,
          kind: 'driver-paid-unassigned', businessDate: txn.businessDate, vehicleId: txn.vehicleId ?? null,
          refs: [{ recordType: 'transaction', id: txn.id, businessDate: txn.businessDate }],
          values: { amount: txn.driverPaidLkr ?? 0, category: txn.category },
        })
      }
    }
    const byDriver = new Map<string, string[]>()
    for (const vehicle of vehicles) {
      if (vehicleStatus(vehicle) !== 'active' || !vehicle.currentDriverId) continue
      byDriver.set(vehicle.currentDriverId, [...(byDriver.get(vehicle.currentDriverId) ?? []), vehicle.plateNumber])
    }
    for (const [driverId, plates] of byDriver) {
      if (plates.length > 1) {
        warnings.push({
          id: `driver-two-vehicles:${driverId}:${plates.join(',')}`,
          kind: 'driver-two-vehicles', businessDate: input.today, vehicleId: null,
          refs: [{ recordType: 'driver-account', id: driverId, businessDate: input.today }],
          values: { driver: driverNameById.get(driverId) ?? driverId, vehicles: plates.join(', ') },
        })
      }
    }
  }

  return warnings.sort(
    (a, b) =>
      KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
      (a.businessDate < b.businessDate ? 1 : a.businessDate > b.businessDate ? -1 : 0) ||
      a.id.localeCompare(b.id),
  )
}

/** Splits warnings into still-shown and dismissed ("This is correct"). */
export function splitDismissedWarnings(
  warnings: DataWarning[],
  dismissedWarningIds: Iterable<string>,
): { active: DataWarning[]; dismissed: DataWarning[] } {
  const dismissed = new Set(dismissedWarningIds)
  const active: DataWarning[] = []
  const hidden: DataWarning[] = []
  for (const warning of warnings) {
    if (dismissed.has(warning.id)) hidden.push(warning)
    else active.push(warning)
  }
  return { active, dismissed: hidden }
}

/* ---------------------------------------------------------- sheet compare */

export interface SheetCompare<T extends TxnLike = TxnLike> {
  month: string
  /** App totals: live ledger transactions in the month. Loan proceeds
   * (income with loanId) are Borrowed, never headline income. */
  appIncome: number
  appExpenses: number
  appNet: number
  sheetIncome: number
  sheetExpenses: number
  sheetNet: number
  /** App − sheet. Positive means the app has more than the sheet. */
  incomeDifference: number
  expensesDifference: number
  netDifference: number
  /** The month's ledger transactions, newest first, to find the cause. */
  records: T[]
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/

export function isMonthKey(value: unknown): value is string {
  return typeof value === 'string' && MONTH_RE.test(value)
}

export function sheetCompare<T extends TxnLike>(input: {
  month: string
  transactions: T[]
  sheetIncome: number
  sheetExpenses: number
}): SheetCompare<T> {
  const from = `${input.month}-01`
  const to = endOfMonth(from)
  const records = input.transactions
    .filter(
      (txn) =>
        !txn.deletedAt &&
        txn.includeInAccountsLedger &&
        txn.businessDate >= from &&
        txn.businessDate <= to &&
        Number.isFinite(txn.amountLkr) &&
        txn.amountLkr > 0,
    )
    .sort((a, b) =>
      a.businessDate === b.businessDate
        ? b.id.localeCompare(a.id)
        : a.businessDate < b.businessDate
          ? 1
          : -1,
    )
  let appIncome = 0
  let appExpenses = 0
  for (const txn of records) {
    if (txn.type === 'income' && !txn.loanId) appIncome += txn.amountLkr
    else appExpenses += txn.amountLkr
  }
  appIncome = round2(appIncome)
  appExpenses = round2(appExpenses)
  const sheetIncome = round2(input.sheetIncome)
  const sheetExpenses = round2(input.sheetExpenses)
  return {
    month: input.month,
    appIncome,
    appExpenses,
    appNet: round2(appIncome - appExpenses),
    sheetIncome,
    sheetExpenses,
    sheetNet: round2(sheetIncome - sheetExpenses),
    incomeDifference: round2(appIncome - sheetIncome),
    expensesDifference: round2(appExpenses - sheetExpenses),
    netDifference: round2(appIncome - appExpenses - (sheetIncome - sheetExpenses)),
    records,
  }
}
