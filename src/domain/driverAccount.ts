import { round2 } from '@/domain/calc'
import type { Transaction } from '@/types/models'

/**
 * Phase 1 pure driver-account maths (plan H3). No page and no Firestore
 * collection yet — Phase 3 adds those. Everything is derived from records
 * that already exist, so there is no second manual ledger to keep in sync.
 *
 * Sign convention: a positive balance means the business owes the driver.
 *
 * Phase 1 data: an expense the driver paid from his own money
 * (`driverPaidLkr`) increases what the business owes him. Later phases feed
 * the same function rent offsets (Phase 2), deposit/settlement entries
 * (Phase 3) — modelled here as optional inputs so Phase 2 validation can
 * call the real `driverOwed()` with no stub.
 */

export type DriverTxnLike = Pick<
  Transaction,
  'type' | 'amountLkr' | 'includeInAccountsLedger' | 'driverPaidLkr'
> & { deletedAt?: unknown }

/** Rent settled by deduction from money owed to the driver (Phase 2). */
export interface RentOffsetLike {
  rentOffsetLkr?: number | null
  rentReceivableLkr?: number | null
  deletedAt?: unknown
}

/** Explicit driver-account entries (Phase 3 collection, modelled early). */
export interface DriverEntryLike {
  kind:
    | 'deposit_received'
    | 'deposit_returned'
    | 'deposit_applied'
    | 'cash_settlement'
    | 'opening_owed_to_driver'
    | 'opening_driver_owes'
    | 'opening_deposit_held'
    | 'adjustment_owed_to_driver'
    | 'adjustment_driver_owes'
  amountLkr: number
  deletedAt?: unknown
}

export interface DriverAccountInput {
  transactions?: DriverTxnLike[]
  logs?: RentOffsetLike[]
  entries?: DriverEntryLike[]
}

export interface DriverAccountSummary {
  /** Driver-paid expenses not yet settled. */
  driverPaidTotal: number
  /** Rent deducted from money owed to the driver. */
  rentOffsetTotal: number
  /** Cash settlements paid back to the driver. */
  cashSettledTotal: number
  /** Opening/adjustment amounts owed to the driver. */
  openingOwedTotal: number
  /** Opening/adjustment amounts the driver owes the business. */
  driverOwesTotal: number
  /** Unpaid rent the driver owes. */
  rentReceivableTotal: number
  /** Security deposit currently held (not income). */
  depositHeld: number
  /**
   * Net owed to the driver, excluding the deposit (deposit is shown
   * separately). Positive = business owes driver; negative = driver owes.
   */
  owedToDriver: number
  /** owedToDriver + depositHeld: everything the driver would get back. */
  netWithDeposit: number
}

function amount(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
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
  let rentReceivableTotal = 0
  for (const log of input.logs ?? []) {
    if (log.deletedAt) continue
    rentOffsetTotal += amount(log.rentOffsetLkr)
    rentReceivableTotal += amount(log.rentReceivableLkr)
  }

  let cashSettledTotal = 0
  let openingOwedTotal = 0
  let driverOwesTotal = 0
  let depositHeld = 0
  for (const entry of input.entries ?? []) {
    if (entry.deletedAt) continue
    const value = amount(entry.amountLkr)
    switch (entry.kind) {
      case 'deposit_received':
      case 'opening_deposit_held':
        depositHeld += value
        break
      case 'deposit_returned':
      case 'deposit_applied':
        depositHeld -= value
        break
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

  const owedToDriver =
    driverPaidTotal +
    openingOwedTotal -
    rentOffsetTotal -
    cashSettledTotal -
    driverOwesTotal -
    rentReceivableTotal

  return {
    driverPaidTotal: round2(driverPaidTotal),
    rentOffsetTotal: round2(rentOffsetTotal),
    cashSettledTotal: round2(cashSettledTotal),
    openingOwedTotal: round2(openingOwedTotal),
    driverOwesTotal: round2(driverOwesTotal),
    rentReceivableTotal: round2(rentReceivableTotal),
    depositHeld: round2(depositHeld),
    owedToDriver: round2(owedToDriver),
    netWithDeposit: round2(owedToDriver + depositHeld),
  }
}

/**
 * Net amount the business currently owes the driver (deposit excluded).
 * Phase 2 rent-offset validation calls this: an offset may not exceed it.
 */
export function driverOwed(input: DriverAccountInput): number {
  return driverAccountSummary(input).owedToDriver
}
