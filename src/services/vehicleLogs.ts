import {
  collection,
  doc,
  getDoc,
  getDocs,
  getDocsFromServer,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  where,
  writeBatch,
  type Firestore,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore'
import { getDb } from '@/lib/firebase'
import { AppError } from '@/lib/errors'
import { calculateDriverEconomics, ratesForDate, resolveDayKm, round2 } from '@/domain/calc'
import { normalizeCategory } from '@/domain/normalize'
import type { DateRange } from '@/lib/dates'
import { getRates, listRateHistory } from '@/services/settings'
import { serverNow } from '@/services/users'
import { writeAudit } from '@/services/audit'
import { linkedTransactionIdFor, listLedgerTransactions } from '@/services/transactions'
import { driverPayableOwed, resolveRentSettlement, scopeDriverRecords } from '@/domain/driverAccount'
import type {
  RateSnapshot,
  Transaction,
  VehicleLog,
  VehicleLog as VehicleLogType,
  DriverAccountEntry,
} from '@/types/models'
import type { VehicleLogInput } from '@/domain/schemas'

const LOGS = 'vehicleLogs'
const TXNS = 'transactions'

function mapLog(id: string, data: Record<string, unknown>): VehicleLogType {
  return { id, ...(data as Omit<VehicleLogType, 'id'>) }
}

export function snapshotFrom(rates: RateSnapshot): RateSnapshot {
  return {
    fuelEfficiencyKmPerLiter: rates.fuelEfficiencyKmPerLiter,
    driverRatePerKmLkr: rates.driverRatePerKmLkr,
    fuelPricePerLiterLkr: rates.fuelPricePerLiterLkr,
  }
}

export async function getVehicleLog(id: string): Promise<VehicleLogType | null> {
  const snap = await getDoc(doc(getDb(), LOGS, id))
  if (!snap.exists()) return null
  return mapLog(snap.id, snap.data())
}

function isOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false
}

function isPermissionDeniedError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const code = (error as { code?: unknown }).code
  return code === 'permission-denied' || String((error as { message?: unknown }).message ?? '').includes('permission-denied')
}

/** The active log for a vehicle on a business date, if one exists. */
export async function findLogForDate(
  vehicleId: string,
  businessDate: string,
): Promise<VehicleLogType | null> {
  const q = query(
    collection(getDb(), LOGS),
    where('vehicleId', '==', vehicleId),
    where('businessDate', '==', businessDate),
    limit(10),
  )
  let snap
  if (isOnline()) {
    try {
      snap = await getDocsFromServer(q)
    } catch {
      snap = await getDocs(q)
    }
  } else {
    snap = await getDocs(q)
  }
  const live = snap.docs.find((d) => !d.data().deletedAt)
  return live ? mapLog(live.id, live.data()) : null
}

/**
 * Latest earlier log for the vehicle with a non-null odometer. Soft-deleted
 * logs are ignored so a deleted typo never becomes the baseline.
 */
export async function getPreviousOdometer(
  vehicleId: string,
  businessDate: string,
  excludeLogId?: string,
): Promise<number | null> {
  const snap = await getDocs(
    query(
      collection(getDb(), LOGS),
      where('vehicleId', '==', vehicleId),
      where('businessDate', '<', businessDate),
      orderBy('businessDate', 'desc'),
      limit(25),
    ),
  )
  for (const d of snap.docs) {
    if (d.id === excludeLogId) continue
    const data = d.data()
    if (data.deletedAt) continue
    if (typeof data.odometerReading === 'number' && Number.isFinite(data.odometerReading)) {
      return data.odometerReading
    }
  }
  return null
}

export interface SaveVehicleLogOptions {
  confirmImplausible?: boolean
}

export interface SaveVehicleLogResult {
  logId: string
  transactionId: string | null
  /** Set when editing an odometer changed the next day's distance. */
  recalculated: { logId: string; businessDate: string } | null
  /** True when saved to the local offline cache while the device is offline. */
  queuedOffline?: boolean
}

interface LogWrite {
  fields: Omit<VehicleLogType, 'id' | 'createdAt' | 'updatedAt' | 'createdBy' | 'deletedAt'>
  linkedTransactionId: string | null
}

/**
 * Creates or edits a vehicle log and its single linked income transaction in
 * ONE Firestore batch. The log and the transaction never move independently.
 */
export async function saveVehicleLog(
  input: VehicleLogInput & { id?: string },
  actor: { uid: string; allowManual: boolean },
  options: SaveVehicleLogOptions = {},
): Promise<SaveVehicleLogResult> {
  const db = getDb()
  const rent = round2(input.vehicleRentLkr)
  if (!(rent >= 0)) throw new AppError('invalid', 'Rent must be zero or more')

  let existing: VehicleLogType | null = null
  if (input.id) {
    existing = await getVehicleLog(input.id)
    if (!existing || existing.deletedAt) throw new AppError('not_found')
    if (input.vehicleId !== existing.vehicleId || input.businessDate !== existing.businessDate) {
      const duplicate = await findLogForDate(input.vehicleId, input.businessDate)
      if (duplicate && duplicate.id !== existing.id) {
        throw new AppError('duplicate_log', undefined, { existingId: duplicate.id })
      }
    }
  } else {
    const duplicate = await findLogForDate(input.vehicleId, input.businessDate)
    if (duplicate) {
      throw new AppError('duplicate_log', undefined, { existingId: duplicate.id })
    }
  }

  const manualDayKm = input.manualDayKm ?? null
  if (manualDayKm !== null && !actor.allowManual) {
    throw new AppError('invalid', 'Only an admin or manager can enter a manual day KM')
  }

  const previous = await getPreviousOdometer(
    input.vehicleId,
    input.businessDate,
    existing?.id,
  )
  const resolution = resolveDayKm({
    odometerReading: input.odometerReading,
    previousOdometerReading: previous,
    manualDayKm,
  })
  if (resolution.error) {
    throw new AppError(resolution.error, undefined, { previousOdometerReading: previous })
  }
  if (resolution.implausible && !options.confirmImplausible) {
    throw new AppError('implausible_distance', undefined, { dayKm: resolution.dayKm })
  }

  let rates: RateSnapshot
  if (existing) {
    rates = snapshotFrom(existing.rateSnapshot)
  } else {
    const [currentRates, history] = await Promise.all([
      getRates(),
      listRateHistory(500).catch((err) => {
        console.warn('Could not load rate history; using current rates.', err)
        return []
      }),
    ])
    const lookup = ratesForDate(history, currentRates, input.businessDate)
    if (lookup.usedFallbackEarliest) {
      console.warn(
        `No rate row effective on or before ${input.businessDate}; using earliest effective rate (${lookup.effectiveFrom}).`,
      )
    }
    rates = snapshotFrom(lookup.rates)
  }
  const economics = calculateDriverEconomics(resolution.dayKm, rent, rates)

  // Driver Profiles: stamp who drove this day. An explicit admin/manager
  // choice wins; editing keeps the stamped driver; a new entry defaults to
  // the vehicle's currently assigned profile. A driver-role edit can never
  // move a day to another driver.
  let driverId: string | null
  if (!actor.allowManual) {
    if (existing) {
      driverId = existing.driverId ?? null
    } else if (input.driverId !== undefined) {
      driverId = input.driverId ?? null
    } else {
      const vehicleSnap = await getDoc(doc(db, 'vehicles', input.vehicleId))
      driverId = vehicleSnap.exists()
        ? ((vehicleSnap.data() as { currentDriverId?: string | null }).currentDriverId ?? null)
        : null
    }
  } else if (input.driverId !== undefined) {
    driverId = input.driverId ?? null
  } else if (existing) {
    driverId = existing.driverId ?? null
  } else {
    const vehicleSnap = await getDoc(doc(db, 'vehicles', input.vehicleId))
    driverId = vehicleSnap.exists()
      ? ((vehicleSnap.data() as { currentDriverId?: string | null }).currentDriverId ?? null)
      : null
  }

  // Phase 2 rent settlement: cash / deducted from money owed to the driver /
  // not paid yet. Only admin/manager may set an offset; a driver edit keeps
  // any settlement a manager already recorded. Income stays the full rent;
  // the linked transaction's cashImpact is only the cash part, and an offset
  // creates no expense and no extra income.
  const settlement = resolveRentSettlement({
    rentLkr: rent,
    status: input.status,
    rentCashReceivedLkr: input.rentCashReceivedLkr,
    rentOffsetLkr: input.rentOffsetLkr,
    existing,
  })
  if (
    input.rentCashReceivedLkr != null &&
    input.rentOffsetLkr != null &&
    round2(input.rentCashReceivedLkr + input.rentOffsetLkr) > rent + 0.01
  ) {
    throw new AppError('invalid', 'Cash received + deducted cannot be more than the rent')
  }
  if (settlement.rentOffsetLkr > 0) {
    if (!actor.allowManual) {
      throw new AppError('invalid', 'Only an admin or manager can deduct rent from money owed to the driver')
    }
    // Validate against the real payable balance (this log excluded, so
    // editing an offset does not count against itself). Deposit and unpaid
    // rent never count towards what an offset may use.
    const [allTxns, allLogs, entrySnap] = await Promise.all([
      listLedgerTransactions({ from: null, to: null }),
      listVehicleLogs({ from: null, to: null }),
      getDocs(
        query(collection(db, 'driverAccountEntries'), where('deletedAt', '==', null)),
      ),
    ])
    // Offset ceiling is THIS driver's payable balance (legacy slice when
    // the day has no driver stamped), never another driver's money.
    const available = driverPayableOwed(
      scopeDriverRecords(
        {
          transactions: allTxns,
          logs: allLogs.filter((log) => log.id !== existing?.id),
          entries: entrySnap.docs.map(
            (d) => ({ id: d.id, ...(d.data() as Omit<DriverAccountEntry, 'id'>) }),
          ),
        },
        driverId
          ? { driverId }
          : { legacyVehicleId: input.vehicleId, legacyVehicleAccountId: input.accountId },
      ),
    )
    if (settlement.rentOffsetLkr > available + 0.01) {
      throw new AppError(
        'offset_exceeds_owed',
        'Deducted amount is more than the money owed to the driver',
        { owedLkr: available },
      )
    }
  }
  // Status follows the settlement for ordinary rent days: anything still
  // unpaid is pending; fully settled (cash and/or offset) is received.
  const effectiveStatus =
    rent > 0 && (input.status === 'received' || input.status === 'pending')
      ? settlement.rentReceivableLkr > 0
        ? 'pending'
        : 'received'
      : input.status

  const logRef = existing ? doc(db, LOGS, existing.id) : doc(collection(db, LOGS))
  const logId = logRef.id

  const shouldLink = rent > 0 && input.includeInAccountsLedger
  const txId: string | null = shouldLink
    ? (existing?.linkedTransactionId ?? linkedTransactionIdFor(logId))
    : null
  const retiredTransactionId: string | null = shouldLink
    ? null
    : existing?.linkedTransactionId
      ? existing.linkedTransactionId
      : (existing?.retiredTransactionId ?? null)

  const fields: LogWrite['fields'] = {
    businessDate: input.businessDate,
    vehicleId: input.vehicleId,
    driverId,
    accountId: input.accountId,
    status: effectiveStatus,
    vehicleRentLkr: rent,
    rentCashReceivedLkr: settlement.rentCashReceivedLkr,
    rentOffsetLkr: settlement.rentOffsetLkr,
    odometerReading: input.odometerReading,
    previousOdometerReading: resolution.previousOdometerReading,
    dayKm: resolution.dayKm,
    dayKmSource: resolution.source,
    petrolSpendLiters: economics.petrolSpendLiters,
    driverGrossIncomeLkr: economics.driverGrossIncomeLkr,
    fuelCostLkr: economics.fuelCostLkr,
    driverNetRemainLkr: economics.driverNetRemainLkr,
    rateSnapshot: rates,
    notes: input.notes.trim(),
    proofUrl: input.proofUrl ?? null,
    proofStoragePath: input.proofStoragePath ?? null,
    includeInAccountsLedger: input.includeInAccountsLedger,
    linkedTransactionId: txId,
    retiredTransactionId,
    source: existing?.source ?? 'app',
    importRef: existing?.importRef ?? null,
  }

  const online = isOnline()
  const batch = writeBatch(db)
  if (existing) {
    batch.update(logRef, { ...fields, updatedAt: serverTimestamp() })
  } else {
    batch.set(logRef, {
      ...fields,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: actor.uid,
      deletedAt: null,
    })
  }

  if (shouldLink && txId) {
    const txRef = doc(db, TXNS, txId)
    const txFields = {
      businessDate: input.businessDate,
      accountId: input.accountId,
      type: 'income' as const,
      category: normalizeCategory(`${input.accountId} Income`),
      amountLkr: rent,
      netImpactLkr: rent,
      cashImpactLkr: settlement.rentCashReceivedLkr,
      driverPaidLkr: null,
      driverId,
      vehicleId: input.vehicleId,
      loanFundedLkr: null,
      fundedByLoanId: null,
      loanId: null,
      notes: `Vehicle rent ${input.vehicleId} ${input.businessDate}`,
      proofUrl: input.proofUrl ?? null,
      proofStoragePath: input.proofStoragePath ?? null,
      includeInAccountsLedger: true,
      linkedVehicleLogId: logId,
      source: existing?.source ?? 'app',
      importRef: existing?.importRef ?? null,
      updatedAt: serverTimestamp(),
    }
    if (existing?.linkedTransactionId) {
      batch.update(txRef, { ...txFields, deletedAt: null })
    } else if (existing && existing.retiredTransactionId === txId) {
      // Relinking a previously retired transaction: update synchronously without
      // reading transactions (safe for drivers and offline), preserving createdAt/createdBy.
      batch.update(txRef, { ...txFields, deletedAt: null })
    } else if (existing && actor.allowManual && online) {
      // Legacy doc without retiredTransactionId: check if ${logId}_tx already exists.
      let hasLegacyTx = false
      try {
        const existingTxSnap = await getDoc(txRef)
        hasLegacyTx = existingTxSnap.exists()
      } catch {
        hasLegacyTx = false
      }
      if (hasLegacyTx) {
        batch.update(txRef, { ...txFields, deletedAt: null })
      } else {
        batch.set(txRef, {
          ...txFields,
          createdAt: serverTimestamp(),
          createdBy: actor.uid,
          deletedAt: null,
        })
      }
    } else {
      batch.set(txRef, {
        ...txFields,
        createdAt: serverTimestamp(),
        createdBy: actor.uid,
        deletedAt: null,
      })
    }
  } else if (existing?.linkedTransactionId) {
    // Rent dropped to zero or the row left the ledger: remove the linked income.
    batch.update(doc(db, TXNS, existing.linkedTransactionId), {
      deletedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  }
  if (!online) {
    // persistentLocalCache enqueues batch writes synchronously/locally and only
    // resolves batch.commit() once the backend acks. Do not hang the UI offline.
    batch.commit().catch((error) => {
      console.warn('offline vehicle log commit error', error)
    })
    await Promise.resolve()
    void writeAudit({
      actorUid: actor.uid,
      action: existing ? 'vehicleLog.update' : 'vehicleLog.create',
      collection: LOGS,
      docId: logId,
      before: existing,
      after: { ...fields, updatedAt: undefined },
    })
    return { logId, transactionId: txId, recalculated: null, queuedOffline: true }
  }

  await batch.commit()

  let recalculated: SaveVehicleLogResult['recalculated'] = null
  if (existing) {
    recalculated = await recomputeNextLog(db, input.vehicleId, input.businessDate, actor.uid)
    if (existing.vehicleId !== input.vehicleId || existing.businessDate !== input.businessDate) {
      await recomputeNextLog(db, existing.vehicleId, existing.businessDate, actor.uid)
    }
  }

  await writeAudit({
    actorUid: actor.uid,
    action: existing ? 'vehicleLog.update' : 'vehicleLog.create',
    collection: LOGS,
    docId: logId,
    before: existing,
    after: { ...fields, updatedAt: undefined },
  })

  return { logId, transactionId: txId, recalculated, queuedOffline: false }
}

/**
 * After an odometer edit (or delete), the next log's dayKm no longer equals
 * its reading minus the new previous reading. Recompute it with ITS OWN rate
 * snapshot and update its linked transaction amount in the same batch.
 */
async function recomputeNextLog(
  db: Firestore,
  vehicleId: string,
  afterDate: string,
  actorUid: string,
): Promise<{ logId: string; businessDate: string } | null> {
  if (!isOnline()) return null
  try {
    const snap = await getDocs(
      query(
        collection(db, LOGS),
        where('vehicleId', '==', vehicleId),
        where('businessDate', '>', afterDate),
        orderBy('businessDate', 'asc'),
        limit(25),
      ),
    )

    let nextDoc: (typeof snap.docs)[number] | null = null
    let next: VehicleLogType | null = null
    for (const d of snap.docs) {
      const data = d.data()
      if (data.deletedAt) continue
      const candidate = mapLog(d.id, data)
      if (candidate.odometerReading === null) continue
      if (candidate.dayKmSource !== 'odometer') return null
      nextDoc = d
      next = candidate
      break
    }

    if (!nextDoc || !next) return null

    const previous = await getPreviousOdometer(vehicleId, next.businessDate, next.id)
    if (previous === null) return null
    const diff = round2(next.odometerReading! - previous)
    if (diff < 0) return null // never silently write a negative distance; the UI will flag it on next edit

    const economics = calculateDriverEconomics(diff, next.vehicleRentLkr, next.rateSnapshot)
    const batch = writeBatch(db)
    batch.update(nextDoc.ref, {
      previousOdometerReading: previous,
      dayKm: diff,
      petrolSpendLiters: economics.petrolSpendLiters,
      driverGrossIncomeLkr: economics.driverGrossIncomeLkr,
      fuelCostLkr: economics.fuelCostLkr,
      driverNetRemainLkr: economics.driverNetRemainLkr,
      updatedAt: serverTimestamp(),
    })
    if (next.linkedTransactionId && next.vehicleRentLkr > 0) {
      batch.update(doc(db, TXNS, next.linkedTransactionId), {
        amountLkr: next.vehicleRentLkr,
        netImpactLkr: next.vehicleRentLkr,
        cashImpactLkr: resolveRentSettlement({
          rentLkr: next.vehicleRentLkr,
          status: next.status,
          existing: next,
        }).rentCashReceivedLkr,
        updatedAt: serverTimestamp(),
      })
    }
    await batch.commit()

    await writeAudit({
      actorUid,
      action: 'vehicleLog.recalculate',
      collection: LOGS,
      docId: next.id,
      before: { previousOdometerReading: next.previousOdometerReading, dayKm: next.dayKm },
      after: { previousOdometerReading: previous, dayKm: diff },
    })
    return { logId: next.id, businessDate: next.businessDate }
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      console.warn('recomputeNextLog skipped due to permissions', error)
      return null
    }
    throw error
  }
}

/**
 * Soft-deletes the log and its linked transaction in one batch. Proof files are
 * left in Storage on purpose (soft delete); only an admin hard delete removes them.
 */
export async function softDeleteVehicleLog(logId: string, actorUid: string): Promise<void> {
  const db = getDb()
  const existing = await getVehicleLog(logId)
  if (!existing || existing.deletedAt) throw new AppError('not_found')

  const batch = writeBatch(db)
  batch.update(doc(db, LOGS, logId), {
    deletedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
  if (existing.linkedTransactionId) {
    batch.update(doc(db, TXNS, existing.linkedTransactionId), {
      deletedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  }
  await batch.commit()

  await recomputeNextLog(db, existing.vehicleId, existing.businessDate, actorUid)

  await writeAudit({
    actorUid,
    action: 'vehicleLog.delete',
    collection: LOGS,
    docId: logId,
    before: existing,
  })
}

/**
 * All live logs in a date range, newest first. vehicleId is filtered in memory
 * so the documented composite indexes are enough.
 */
const LOG_PAGE_SIZE = 1000

async function getAllLogDocs(
  constraints: QueryConstraint[],
  max?: number,
): Promise<VehicleLogType[]> {
  const out: VehicleLogType[] = []
  let cursor: QueryDocumentSnapshot | null = null
  for (;;) {
    const remaining = max !== undefined ? max - out.length : LOG_PAGE_SIZE
    if (remaining <= 0) break
    const batchSize = Math.min(LOG_PAGE_SIZE, remaining)
    const parts: QueryConstraint[] = [
      ...constraints,
      orderBy('businessDate', 'desc'),
      ...(cursor ? [startAfter(cursor)] : []),
      limit(batchSize),
    ]
    const snap = await getDocs(query(collection(getDb(), LOGS), ...parts))
    for (const d of snap.docs) out.push(mapLog(d.id, d.data()))
    if (snap.docs.length < batchSize) break
    cursor = snap.docs[snap.docs.length - 1]
  }
  return out
}

export async function listVehicleLogs(
  range: DateRange,
  vehicleId: string | null = null,
  max?: number,
): Promise<VehicleLogType[]> {
  const constraints = [where('deletedAt', '==', null)]
  if (range.from) constraints.push(where('businessDate', '>=', range.from))
  if (range.to) constraints.push(where('businessDate', '<=', range.to))
  const rows = await getAllLogDocs(constraints, max)
  return vehicleId ? rows.filter((log) => log.vehicleId === vehicleId) : rows
}

/** Per-vehicle query for the driver report; uses the (vehicleId, businessDate desc) index. */
export async function listLogsForVehicle(
  vehicleId: string,
  range: DateRange,
  max?: number,
): Promise<VehicleLogType[]> {
  const constraints = [where('vehicleId', '==', vehicleId)]
  if (range.from) constraints.push(where('businessDate', '>=', range.from))
  if (range.to) constraints.push(where('businessDate', '<=', range.to))
  const rows = await getAllLogDocs(constraints, max)
  return rows.filter((log) => !log.deletedAt)
}

export type { Transaction, VehicleLog }
export { serverNow }

export interface ExtraRentAllocation {
  logId: string
  amountLkr: number
}

/**
 * Applies extra cash received today (above today's daily rent) toward one or
 * more earlier unpaid vehicle logs. Updates each log's `rentCashReceivedLkr`
 * and its linked rent transaction's `cashImpactLkr` atomically so arrears drop
 * and cash balance rises without touching the driver's security deposit or
 * double-counting income. Admin/manager only.
 */
export async function applyExtraRentPayments(
  allocations: readonly ExtraRentAllocation[],
  actorUid: string,
  sourceBusinessDate: string,
): Promise<number> {
  const valid = allocations.filter((a) => a.logId && Number.isFinite(a.amountLkr) && a.amountLkr > 0.009)
  if (valid.length === 0) return 0

  const db = getDb()
  const batch = writeBatch(db)
  let totalApplied = 0
  const appliedDetails: { logId: string; businessDate: string; addedLkr: number; newCashLkr: number }[] = []

  for (const item of valid) {
    const logRef = doc(db, LOGS, item.logId)
    const snap = await getDoc(logRef)
    if (!snap.exists()) continue
    const log = mapLog(snap.id, snap.data())
    if (log.deletedAt) continue

    const oldCash = log.rentCashReceivedLkr ?? (log.status === 'received' ? log.vehicleRentLkr : 0)
    const offset = log.rentOffsetLkr ?? 0
    const oldSettled = log.settledAmountLkr ?? 0
    const maxAdd = round2(Math.max(0, log.vehicleRentLkr - oldCash - offset - oldSettled))
    const add = round2(Math.min(item.amountLkr, maxAdd))
    if (add <= 0.009) continue

    const newSettled = round2(oldSettled + add)
    const remaining = round2(Math.max(0, log.vehicleRentLkr - oldCash - offset - newSettled))
    const nextStatus = remaining <= 0.009 ? 'received' : log.status

    // Keep the previous day's rentCashReceivedLkr untouched (e.g. 0),
    // and mark how much was settled by today's payment.
    batch.update(logRef, {
      settledAmountLkr: newSettled,
      settledByDate: sourceBusinessDate,
      status: nextStatus,
      updatedAt: serverTimestamp(),
    })

    // Record the cash received today on today's date so today's income/cash shows it.
    const txRef = doc(collection(db, TXNS))
    batch.set(txRef, {
      businessDate: sourceBusinessDate,
      accountId: log.accountId,
      type: 'income',
      category: 'Rent Arrears',
      amountLkr: add,
      netImpactLkr: add,
      cashImpactLkr: add,
      driverPaidLkr: null,
      driverId: null,
      vehicleId: null,
      loanFundedLkr: null,
      fundedByLoanId: null,
      loanId: null,
      notes: `Settled unpaid rent from ${log.businessDate} (${log.vehicleId})`,
      proofUrl: null,
      proofStoragePath: null,
      includeInAccountsLedger: true,
      linkedVehicleLogId: null,
      source: 'app',
      importRef: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: actorUid,
      deletedAt: null,
    })

    totalApplied = round2(totalApplied + add)
    appliedDetails.push({
      logId: log.id,
      businessDate: log.businessDate,
      addedLkr: add,
      newCashLkr: oldCash,
    })
  }

  if (appliedDetails.length === 0) return 0
  await batch.commit()

  await writeAudit({
    actorUid,
    action: 'vehicleLog.applyExtraRent',
    collection: LOGS,
    docId: sourceBusinessDate,
    before: null,
    after: { totalApplied, appliedDetails },
  })
  return totalApplied
}
