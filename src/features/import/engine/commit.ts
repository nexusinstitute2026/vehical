/**
 * Firestore I/O for the import wizard.
 *
 * `plan.ts` stays pure; everything that touches Firestore lives here:
 *   previewImport   — parse + read which deterministic ids already exist + plan (no writes)
 *   commitImport    — write logs + transactions in <=500-write batches, record the batch
 *   rollbackImport  — soft-delete everything a batch wrote, mark the batch rolled_back
 *   listImportBatches — newest first, for the wizard history and Settings backup
 *
 * Every function takes an optional `db` (defaults to the app's `getDb()`) so the
 * engine can also be exercised against the emulator from Node.
 */
import {
  addDoc,
  collection,
  doc,
  documentId,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  Timestamp,
  where,
  writeBatch,
  type Firestore,
  type WriteBatch,
} from 'firebase/firestore'
import { summarizeLedger } from '@/domain/ledger'
import { getDb } from '@/lib/firebase'
import type { ImportBatch, LedgerTotals } from '@/types/models'
import { parseWorkbookFile } from './parse'
import {
  emptyExistingIndex,
  liveLogKey,
  planImport,
  type ExistingIndex,
  type ImportOptions,
  type ImportPlan,
} from './plan'

const LOGS = 'vehicleLogs'
const TXNS = 'transactions'
const BATCHES = 'importBatches'
const AUDIT = 'auditLogs'

/** Firestore allows 500 writes per batch and 30 values per `in` query. */
const MAX_BATCH_WRITES = 500
const MAX_IN_VALUES = 30

type TxnLike = Parameters<typeof summarizeLedger>[0][number]

// ------------------------------------------------------------------ existing ids

export interface PlannedIds {
  logIds: string[]
  transactionIds: string[]
  /** Planned vehicle logs, so the loader can find live logs for the same vehicle+date. */
  plannedLogs: { id: string; vehicleId: string; businessDate: string }[]
}

/** Injection point for tests / alternative index sources. */
export type ExistingIndexLoader = (ids: PlannedIds) => Promise<ExistingIndex>

function toMillis(value: unknown): number | null {
  if (!value) return null
  if (typeof value === 'object') {
    const maybe = value as { toMillis?: () => number; seconds?: number; nanoseconds?: number }
    if (typeof maybe.toMillis === 'function') return maybe.toMillis()
    if (typeof maybe.seconds === 'number') {
      return maybe.seconds * 1000 + Math.floor((maybe.nanoseconds ?? 0) / 1_000_000)
    }
  }
  if (value instanceof Date) return value.getTime()
  return null
}

function isDocEditedSinceImport(data: Record<string, unknown>): boolean {
  if (data.deletedAt) return false
  if (data.source === 'app') return true
  const updatedMs = toMillis(data.updatedAt)
  if (updatedMs === null) return false
  const lastImportedMs = toMillis(data.lastImportedAt)
  if (lastImportedMs !== null) {
    return updatedMs > lastImportedMs + 2000
  }
  const createdMs = toMillis(data.createdAt)
  if (createdMs !== null) {
    return updatedMs > createdMs + 2000
  }
  return false
}

async function existingIds(
  db: Firestore,
  collectionName: string,
  ids: string[],
): Promise<{ found: string[]; edited: string[] }> {
  const found: string[] = []
  const edited: string[] = []
  for (let i = 0; i < ids.length; i += MAX_IN_VALUES) {
    const chunk = ids.slice(i, i + MAX_IN_VALUES)
    if (chunk.length === 0) continue
    const snap = await getDocs(
      query(collection(db, collectionName), where(documentId(), 'in', chunk)),
    )
    for (const d of snap.docs) {
      found.push(d.id)
      if (isDocEditedSinceImport(d.data())) edited.push(d.id)
    }
  }
  return { found, edited }
}

/**
 * Live vehicle logs for the planned vehicles over the planned date range,
 * keyed `${vehicleId}|${businessDate}` → existing log id. Soft-deleted logs
 * are ignored (a deleted day may be re-imported). When several live logs share
 * a vehicle+date, an id different from the planned import id wins, so the
 * planner reports the duplicate instead of hiding it behind its own id.
 * Uses the existing vehicleId+businessDate index; no new index needed.
 */
export async function loadLiveLogIdByVehicleDate(
  plannedLogs: PlannedIds['plannedLogs'],
  db: Firestore = getDb(),
): Promise<Map<string, string>> {
  const byVehicle = new Map<string, { from: string; to: string; plannedIdByKey: Map<string, string> }>()
  for (const log of plannedLogs) {
    const entry = byVehicle.get(log.vehicleId) ?? {
      from: log.businessDate,
      to: log.businessDate,
      plannedIdByKey: new Map<string, string>(),
    }
    if (log.businessDate < entry.from) entry.from = log.businessDate
    if (log.businessDate > entry.to) entry.to = log.businessDate
    entry.plannedIdByKey.set(liveLogKey(log.vehicleId, log.businessDate), log.id)
    byVehicle.set(log.vehicleId, entry)
  }

  const result = new Map<string, string>()
  for (const [vehicleId, range] of byVehicle.entries()) {
    const snap = await getDocs(
      query(
        collection(db, LOGS),
        where('vehicleId', '==', vehicleId),
        where('businessDate', '>=', range.from),
        where('businessDate', '<=', range.to),
        limit(5000),
      ),
    )
    for (const d of snap.docs) {
      const data = d.data()
      if (data.deletedAt) continue
      if (typeof data.businessDate !== 'string') continue
      const key = liveLogKey(vehicleId, data.businessDate)
      const current = result.get(key)
      const plannedId = range.plannedIdByKey.get(key)
      if (!current || (current === plannedId && d.id !== current)) {
        result.set(key, d.id)
      }
    }
  }
  return result
}

/**
 * Reads which planned document ids already exist (live OR soft-deleted, so a
 * rollback followed by a re-import updates in place instead of duplicating),
 * identifies live documents edited since the last import, and loads live
 * vehicle logs by vehicle+date for the duplicate guard.
 */
export async function loadExistingIndexFromFirestore(
  ids: PlannedIds,
  db: Firestore = getDb(),
): Promise<ExistingIndex> {
  const [logs, txns, liveLogIdByVehicleDate] = await Promise.all([
    existingIds(db, LOGS, ids.logIds),
    existingIds(db, TXNS, ids.transactionIds),
    loadLiveLogIdByVehicleDate(ids.plannedLogs, db),
  ])
  return {
    logIds: new Set(logs.found),
    transactionIds: new Set(txns.found),
    editedLogIds: new Set(logs.edited),
    editedTransactionIds: new Set(txns.edited),
    liveLogIdByVehicleDate,
  }
}

// ------------------------------------------------------------------ preview

/** `imp_<base36 time>_<4 random base36 chars>` — unique per preview run. */
export function newBatchId(): string {
  const random = Math.floor(Math.random() * 36 ** 4)
    .toString(36)
    .padStart(4, '0')
  return `imp_${Date.now().toString(36)}_${random}`
}

/**
 * Parses the workbook, looks up which deterministic ids already exist in
 * Firestore, then plans. Read-only: no batch document is written by a preview.
 */
export async function previewImport(
  file: File,
  options: ImportOptions,
  existingIndexLoader?: ExistingIndexLoader,
  db: Firestore = getDb(),
): Promise<ImportPlan> {
  const workbook = await parseWorkbookFile(file)
  const batchId = newBatchId()

  // Ids do not depend on what exists, so a first pass with an empty index tells
  // us exactly which document ids to look up.
  const draft = planImport(workbook, options, emptyExistingIndex(), batchId)
  const ids: PlannedIds = {
    logIds: draft.logs.map((log) => log.id),
    transactionIds: draft.transactions.map((txn) => txn.id),
    plannedLogs: draft.logs.map((log) => ({
      id: log.id,
      vehicleId: log.fields.vehicleId,
      businessDate: log.fields.businessDate,
    })),
  }
  const loader =
    existingIndexLoader ?? ((needed: PlannedIds) => loadExistingIndexFromFirestore(needed, db))
  const existing = await loader(ids)
  return planImport(workbook, options, existing, batchId)
}

// ------------------------------------------------------------------ commit

export type ImportPhase = 'writing' | 'reading' | 'recording'

export interface ImportProgress {
  phase: ImportPhase
  done: number
  total: number
}

export interface CommitResult {
  batchId: string
  totalsBefore: LedgerTotals
  totalsAfter: LedgerTotals
}

export interface CommitCounts {
  created: number
  updated: number
  skipped: number
  errors: number
}

/** Live ledger totals as the app defines them (excludes soft-deleted and pre-ledger rows). */
async function readLedgerTotals(db: Firestore): Promise<LedgerTotals> {
  const snap = await getDocs(
    query(
      collection(db, TXNS),
      where('deletedAt', '==', null),
      where('includeInAccountsLedger', '==', true),
      orderBy('businessDate', 'desc'),
      limit(5000),
    ),
  )
  return summarizeLedger(snap.docs.map((d) => d.data() as TxnLike))
}

async function writeAuditEntry(
  db: Firestore,
  entry: {
    actorUid: string
    action: string
    collection: string
    docId: string
    before?: unknown
    after?: unknown
  },
): Promise<void> {
  try {
    await addDoc(collection(db, AUDIT), {
      actorUid: entry.actorUid,
      action: entry.action,
      collection: entry.collection,
      docId: entry.docId,
      before: entry.before ?? null,
      after: entry.after ?? null,
      at: Timestamp.now(),
    })
  } catch (error) {
    // Audit failures must never undo or hide a business write that succeeded.
    console.warn('audit write failed', error)
  }
}

/**
 * Writes every planned log + transaction, then records the batch document and
 * an `import.commit` audit entry. Writes are grouped in batches of at most 500
 * operations; each document is `set` in full so a re-import updates in place
 * (and resurrects documents a previous rollback soft-deleted).
 */
export async function commitImport(
  plan: ImportPlan,
  actorUid: string,
  onProgress?: (progress: ImportProgress) => void,
  db: Firestore = getDb(),
): Promise<CommitResult> {
  if (!actorUid) throw new Error('commitImport needs the signed-in admin uid')
  const startedAt = Timestamp.now()

  // Re-check the duplicate guard at commit time: a day entered in the app
  // between preview and commit must not be doubled by this import. Nothing
  // has been written yet, so aborting here is clean; re-running the preview
  // will show the day as a skipped conflict.
  const liveNow = await loadLiveLogIdByVehicleDate(
    plan.logs.map((log) => ({
      id: log.id,
      vehicleId: log.fields.vehicleId,
      businessDate: log.fields.businessDate,
    })),
    db,
  )
  const duplicates = plan.logs.filter((log) => {
    const existingId = liveNow.get(liveLogKey(log.fields.vehicleId, log.fields.businessDate))
    return existingId !== undefined && existingId !== log.id
  })
  if (duplicates.length > 0) {
    const days = duplicates.map((log) => log.fields.businessDate).join(', ')
    throw new Error(
      `Import stopped: ${duplicates.length} day(s) (${days}) already exist in the app under a different record. Run the preview again — those days will be shown as conflicts and skipped.`,
    )
  }

  const totalsBefore = await readLedgerTotals(db)

  const now = Timestamp.now()
  const writes: Array<(batch: WriteBatch) => void> = []
  for (const log of plan.logs) {
    writes.push((batch) => {
      const common = {
        ...log.fields,
        lastImportedAt: now,
        updatedAt: now,
        deletedAt: null,
        // Clear the admin reset marker when an import resurrects a record.
        deletedBy: null,
      }
      if (log.action === 'create') {
        batch.set(doc(db, LOGS, log.id), {
          ...common,
          createdAt: now,
          createdBy: actorUid,
        })
      } else {
        // Update in place (also resurrects a rolled-back doc): keep the original
        // createdAt/createdBy when the document already exists.
        batch.set(doc(db, LOGS, log.id), common, { merge: true })
      }
    })
  }
  for (const txn of plan.transactions) {
    writes.push((batch) => {
      const common = {
        ...txn.fields,
        lastImportedAt: now,
        updatedAt: now,
        deletedAt: null,
        // Clear the admin reset marker when an import resurrects a record.
        deletedBy: null,
      }
      if (txn.action === 'create') {
        batch.set(doc(db, TXNS, txn.id), {
          ...common,
          createdAt: now,
          createdBy: actorUid,
        })
      } else {
        batch.set(doc(db, TXNS, txn.id), common, { merge: true })
      }
    })
  }

  const total = writes.length
  onProgress?.({ phase: 'writing', done: 0, total })
  for (let i = 0; i < total; i += MAX_BATCH_WRITES) {
    const chunk = writes.slice(i, i + MAX_BATCH_WRITES)
    const batch = writeBatch(db)
    for (const write of chunk) write(batch)
    await batch.commit()
    onProgress?.({ phase: 'writing', done: Math.min(i + chunk.length, total), total })
  }

  onProgress?.({ phase: 'reading', done: total, total })
  const totalsAfter = await readLedgerTotals(db)

  const counts: CommitCounts = {
    created:
      plan.logs.filter((log) => log.action === 'create').length +
      plan.transactions.filter((txn) => txn.action === 'create').length,
    updated:
      plan.logs.filter((log) => log.action === 'update').length +
      plan.transactions.filter((txn) => txn.action === 'update').length,
    skipped: Object.values(plan.perSheet).reduce((sum, sheet) => sum + sheet.skip, 0),
    errors: Object.values(plan.perSheet).reduce((sum, sheet) => sum + sheet.warnings.length, 0),
  }
  const finishedAt = Timestamp.now()

  onProgress?.({ phase: 'recording', done: total, total })
  await setDoc(doc(db, BATCHES, plan.batchId), {
    fileName: plan.fileName,
    sheetNames: plan.sheetNames,
    status: 'committed',
    counts,
    totalsBefore,
    totalsAfter,
    options: plan.options,
    startedAt,
    finishedAt,
    createdBy: actorUid,
    createdAt: startedAt,
    updatedAt: finishedAt,
    deletedAt: null,
  })

  await writeAuditEntry(db, {
    actorUid,
    action: 'import.commit',
    collection: BATCHES,
    docId: plan.batchId,
    before: totalsBefore,
    after: { batchId: plan.batchId, fileName: plan.fileName, counts, totalsAfter },
  })

  return { batchId: plan.batchId, totalsBefore, totalsAfter }
}

// ------------------------------------------------------------------ rollback

/**
 * Soft-deletes every live vehicleLog and transaction written by `batchId`
 * (matched on `importRef.batchId`), marks the batch `rolled_back` and writes an
 * `import.rollback` audit entry. Proof files and hard deletes are left alone.
 */
export async function rollbackImport(
  batchId: string,
  actorUid: string,
  db: Firestore = getDb(),
): Promise<void> {
  const now = Timestamp.now()
  let logs = 0
  let transactions = 0

  for (const collectionName of [LOGS, TXNS] as const) {
    const snap = await getDocs(
      query(
        collection(db, collectionName),
        where('importRef.batchId', '==', batchId),
        where('deletedAt', '==', null),
      ),
    )
    const docs = snap.docs
    if (collectionName === LOGS) logs = docs.length
    else transactions = docs.length

    for (let i = 0; i < docs.length; i += MAX_BATCH_WRITES) {
      const batch = writeBatch(db)
      for (const d of docs.slice(i, i + MAX_BATCH_WRITES)) {
        batch.update(d.ref, { deletedAt: now, updatedAt: now })
      }
      await batch.commit()
    }
  }

  await setDoc(
    doc(db, BATCHES, batchId),
    {
      status: 'rolled_back',
      rolledBackAt: now,
      rolledBackBy: actorUid,
      updatedAt: now,
    },
    { merge: true },
  )

  await writeAuditEntry(db, {
    actorUid,
    action: 'import.rollback',
    collection: BATCHES,
    docId: batchId,
    before: { status: 'committed' },
    after: { status: 'rolled_back', logs, transactions },
  })
}

// ------------------------------------------------------------------ history

/** Import batches newest first (by startedAt), at most 100. */
export async function listImportBatches(db: Firestore = getDb()): Promise<ImportBatch[]> {
  const snap = await getDocs(
    query(collection(db, BATCHES), orderBy('startedAt', 'desc'), limit(100)),
  )
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ImportBatch, 'id'>) }))
}
