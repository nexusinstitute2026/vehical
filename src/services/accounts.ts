import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore'
import { getDb } from '@/lib/firebase'
import { AppError } from '@/lib/errors'
import {
  accountReferenceNames,
  accountRemoveBlocker,
  accountStatus,
  isAccountActive,
  statusFields,
  type AccountReferences,
  type AccountStatus,
} from '@/domain/entityStatus'
import { serverNow } from '@/services/users'
import { writeAudit } from '@/services/audit'
import type { Account, AccountType } from '@/types/models'

const ACCOUNTS = 'accounts'

/**
 * Money accounts (Modular CRUD Phase 3, split out of catalog.ts).
 * - create never silently overwrites an existing id (existence check first,
 *   soft-deleted ids included)
 * - status active|inactive|hidden with isActive written in sync
 * - remove is soft delete only, blocked while live references exist
 * - every write is audited with before/after
 * - list/watch filter soft-deleted rows client-side (old docs may lack the
 *   deletedAt field); history/totals keep every non-removed status
 */

function mapAccount(snap: QueryDocumentSnapshot): Account {
  return { id: snap.id, ...(snap.data() as Omit<Account, 'id'>) }
}

/** Plain snapshot for audit before/after (timestamps dropped by Firestore). */
function auditSnapshot(account: Account) {
  return {
    name: account.name,
    type: account.type,
    openingBalanceLkr: account.openingBalanceLkr ?? null,
    openingBalanceDate: account.openingBalanceDate ?? null,
    status: accountStatus(account),
    isActive: accountStatus(account) === 'active',
    deletedAt: account.deletedAt ? 'set' : null,
  }
}

/** Opening amount/date are both-or-neither, enforced here as well as in UI/rules. */
function assertOpeningPair(
  openingBalanceLkr: number | null | undefined,
  openingBalanceDate: string | null | undefined,
) {
  if ((openingBalanceLkr == null) !== (openingBalanceDate == null)) {
    throw new AppError('invalid')
  }
}

export async function listAccounts(
  includeInactive = false,
  options: { includeRemoved?: boolean } = {},
): Promise<Account[]> {
  const snap = await getDocs(query(collection(getDb(), ACCOUNTS), orderBy('name')))
  const rows = snap.docs
    .map(mapAccount)
    .filter((row) => options.includeRemoved || !row.deletedAt)
  return includeInactive ? rows : rows.filter((row) => isAccountActive(row))
}

export function watchAccounts(
  onChange: (rows: Account[]) => void,
  onError?: (error: unknown) => void,
): Unsubscribe {
  return onSnapshot(
    query(collection(getDb(), ACCOUNTS), orderBy('name')),
    (snap) => {
      onChange(snap.docs.map(mapAccount).filter((row) => isAccountActive(row)))
    },
    (error) => onError?.(error),
  )
}

export async function getAccount(id: string): Promise<Account | null> {
  const snap = await getDoc(doc(getDb(), ACCOUNTS, id))
  if (!snap.exists()) return null
  return { id: snap.id, ...(snap.data() as Omit<Account, 'id'>) }
}

export async function createAccount(input: {
  id: string
  name: string
  type: AccountType
  openingBalanceLkr?: number | null
  openingBalanceDate?: string | null
  actorUid: string
}): Promise<void> {
  assertOpeningPair(input.openingBalanceLkr, input.openingBalanceDate)
  const ref = doc(getDb(), ACCOUNTS, input.id)
  const existing = await getDoc(ref)
  if (existing.exists()) throw new AppError('already_exists')
  const fields = {
    name: input.name.trim(),
    type: input.type,
    openingBalanceLkr: input.openingBalanceLkr ?? null,
    openingBalanceDate: input.openingBalanceDate ?? null,
    ...statusFields('active' as AccountStatus),
  }
  await setDoc(ref, {
    ...fields,
    createdAt: serverNow(),
    updatedAt: serverNow(),
    createdBy: input.actorUid,
    deletedAt: null,
  })
  await writeAudit({
    actorUid: input.actorUid,
    action: 'account.create',
    collection: ACCOUNTS,
    docId: input.id,
    before: null,
    after: fields,
  })
}

/**
 * Edit name/type/opening balance. The id never changes and editing never
 * changes status by accident: the current status is preserved (and written
 * back, which backfills `status` on legacy docs). The page confirms type
 * and opening-balance changes before calling this.
 */
export async function updateAccount(
  id: string,
  input: {
    name: string
    type: AccountType
    openingBalanceLkr?: number | null
    openingBalanceDate?: string | null
  },
  actorUid: string,
): Promise<void> {
  assertOpeningPair(input.openingBalanceLkr, input.openingBalanceDate)
  const existing = await getAccount(id)
  if (!existing || existing.deletedAt) throw new AppError('not_found')
  const fields = {
    name: input.name.trim(),
    type: input.type,
    openingBalanceLkr: input.openingBalanceLkr ?? null,
    openingBalanceDate: input.openingBalanceDate ?? null,
    ...statusFields(accountStatus(existing)),
  }
  await updateDoc(doc(getDb(), ACCOUNTS, id), { ...fields, updatedAt: serverNow() })
  await writeAudit({
    actorUid,
    action: 'account.update',
    collection: ACCOUNTS,
    docId: id,
    before: auditSnapshot(existing),
    after: fields,
  })
}

/** Set/clear an account opening balance (admin-only by rules). */
export async function updateAccountOpeningBalance(
  accountId: string,
  openingBalanceLkr: number | null,
  openingBalanceDate: string | null,
  actorUid: string,
): Promise<void> {
  assertOpeningPair(openingBalanceLkr, openingBalanceDate)
  const existing = await getAccount(accountId)
  if (!existing || existing.deletedAt) throw new AppError('not_found')
  await updateDoc(doc(getDb(), ACCOUNTS, accountId), {
    openingBalanceLkr,
    openingBalanceDate,
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: 'account.openingBalance',
    collection: ACCOUNTS,
    docId: accountId,
    before: {
      openingBalanceLkr: existing.openingBalanceLkr ?? null,
      openingBalanceDate: existing.openingBalanceDate ?? null,
    },
    after: { openingBalanceLkr, openingBalanceDate },
  })
}

/** Deactivate / reactivate / hide / unhide. History and balances stay. */
export async function setAccountStatus(
  id: string,
  status: AccountStatus,
  actorUid: string,
): Promise<void> {
  const existing = await getAccount(id)
  if (!existing || existing.deletedAt) throw new AppError('not_found')
  const fields = statusFields(status)
  await updateDoc(doc(getDb(), ACCOUNTS, id), { ...fields, updatedAt: serverNow() })
  await writeAudit({
    actorUid,
    action: `account.status.${status}`,
    collection: ACCOUNTS,
    docId: id,
    before: auditSnapshot(existing),
    after: fields,
  })
}

/** Legacy toggle kept for compatibility: deactivate = inactive. */
export async function setAccountActive(
  accountId: string,
  isActive: boolean,
  actorUid: string,
): Promise<void> {
  await setAccountStatus(accountId, isActive ? 'active' : 'inactive', actorUid)
}

/**
 * Live references for the remove guard. History checks are limit(1) queries
 * on (accountId, deletedAt) — composite indexes in firestore.indexes.json.
 * Vehicles are fetched whole (single-field query) so a soft-deleted vehicle
 * cannot mask a live one. Soft-deleted history does not block.
 */
export async function accountReferences(
  accountId: string,
  account?: Account | null,
): Promise<AccountReferences> {
  const db = getDb()
  const hasLive = async (collectionName: string) => {
    const snap = await getDocs(
      query(
        collection(db, collectionName),
        where('accountId', '==', accountId),
        where('deletedAt', '==', null),
        limit(1),
      ),
    )
    return !snap.empty
  }
  const [vehicles, hasVehicleLogs, hasTransactions, hasDriverAccountEntries] =
    await Promise.all([
      getDocs(query(collection(db, 'vehicles'), where('accountId', '==', accountId))),
      hasLive('vehicleLogs'),
      hasLive('transactions'),
      hasLive('driverAccountEntries'),
    ])
  const existing = account ?? (await getAccount(accountId))
  return {
    hasVehicle: vehicles.docs.some((vehicle) => !vehicle.data().deletedAt),
    hasVehicleLogs,
    hasTransactions,
    hasDriverAccountEntries,
    hasOpeningBalance:
      existing?.openingBalanceLkr != null && existing?.openingBalanceDate != null,
  }
}

/** Live transaction count, shown in the type-change confirmation. */
export async function countAccountTransactions(accountId: string): Promise<number> {
  const snap = await getCountFromServer(
    query(
      collection(getDb(), 'transactions'),
      where('accountId', '==', accountId),
      where('deletedAt', '==', null),
    ),
  )
  return snap.data().count
}

/**
 * Remove = soft delete only (deletedAt set, never deleteDoc; rules also
 * refuse a client hard delete). Blocked while any live reference exists —
 * deactivate/hide instead so money stays visible in history and Home.
 */
export async function removeAccount(id: string, actorUid: string): Promise<void> {
  const existing = await getAccount(id)
  if (!existing || existing.deletedAt) throw new AppError('not_found')
  const refs = await accountReferences(id, existing)
  if (accountRemoveBlocker(refs)) {
    throw new AppError('account_has_history', undefined, {
      references: accountReferenceNames(refs),
    })
  }
  await updateDoc(doc(getDb(), ACCOUNTS, id), {
    deletedAt: serverTimestamp(),
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: 'account.remove',
    collection: ACCOUNTS,
    docId: id,
    before: auditSnapshot(existing),
    after: { deletedAt: 'set' },
  })
}

/**
 * Sets exactly one account as the Main account in a Firestore transaction:
 * re-reads the target and previous mains inside the transaction, rejects
 * missing/removed/inactive/hidden accounts, clears `isMain` on every other
 * main account, and sets `isMain: true` on the target. Writes an audit entry.
 */
export async function setMainAccount(accountId: string, actorUid: string): Promise<void> {
  const db = getDb()
  const preSnap = await getDocs(query(collection(db, ACCOUNTS), where('isMain', '==', true)))
  const candidatePrevIds = preSnap.docs.filter((d) => d.id !== accountId).map((d) => d.id)

  const clearedIds: string[] = []
  await runTransaction(db, async (tx) => {
    const targetRef = doc(db, ACCOUNTS, accountId)
    const targetSnap = await tx.get(targetRef)
    if (!targetSnap.exists()) throw new AppError('not_found')
    const targetData = { id: targetSnap.id, ...(targetSnap.data() as Omit<Account, 'id'>) }
    if (targetData.deletedAt || !isAccountActive(targetData)) {
      throw new AppError('invalid', 'Only an active account can be set as the Main account.')
    }

    for (const prevId of candidatePrevIds) {
      const prevRef = doc(db, ACCOUNTS, prevId)
      const prevSnap = await tx.get(prevRef)
      if (prevSnap.exists() && (prevSnap.data() as Partial<Account>).isMain === true) {
        tx.update(prevRef, { isMain: false, updatedAt: serverTimestamp() })
        clearedIds.push(prevId)
      }
    }
    tx.update(targetRef, { isMain: true, updatedAt: serverTimestamp() })
  })

  await writeAudit({
    actorUid,
    action: 'account.setMain',
    collection: ACCOUNTS,
    docId: accountId,
    before: { previousMainIds: clearedIds },
    after: { isMain: true },
  })
}

export interface MoveAccountPreview {
  fromAccountId: string
  toAccountId: string
  txnsCount: number
  logsCount: number
  driverEntriesCount: number
  vehiclesCount: number
  txnTotalAmountLkr: number
  excludedByTargetOpeningCount: number
  sourceHasOpeningBalance: boolean
}

/** Counts live records (including vehicles) that would move from one account to another. */
export async function previewMoveAccountRecords(
  fromAccountId: string,
  toAccountId: string,
): Promise<MoveAccountPreview> {
  const db = getDb()
  const [sourceAcc, targetAcc, txnSnap, logSnap, entrySnap, vehicleSnap] = await Promise.all([
    getAccount(fromAccountId),
    getAccount(toAccountId),
    getDocs(
      query(
        collection(db, 'transactions'),
        where('accountId', '==', fromAccountId),
        where('deletedAt', '==', null),
      ),
    ),
    getDocs(
      query(
        collection(db, 'vehicleLogs'),
        where('accountId', '==', fromAccountId),
        where('deletedAt', '==', null),
      ),
    ),
    getDocs(
      query(
        collection(db, 'driverAccountEntries'),
        where('accountId', '==', fromAccountId),
        where('deletedAt', '==', null),
      ),
    ),
    getDocs(
      query(collection(db, 'vehicles'), where('accountId', '==', fromAccountId)),
    ),
  ])
  const liveVehicles = vehicleSnap.docs.filter((d) => !(d.data() as { deletedAt?: unknown }).deletedAt)
  const targetOpeningDate = targetAcc?.openingBalanceDate ?? null
  let excludedByTargetOpeningCount = 0
  const txnTotalAmountLkr = txnSnap.docs.reduce((sum, d) => {
    const data = d.data() as { amountLkr?: number; businessDate?: string }
    if (targetOpeningDate && data.businessDate && data.businessDate < targetOpeningDate) {
      excludedByTargetOpeningCount += 1
    }
    const val = data.amountLkr
    return sum + (typeof val === 'number' && Number.isFinite(val) ? val : 0)
  }, 0)
  return {
    fromAccountId,
    toAccountId,
    txnsCount: txnSnap.size,
    logsCount: logSnap.size,
    driverEntriesCount: entrySnap.size,
    vehiclesCount: liveVehicles.length,
    txnTotalAmountLkr,
    excludedByTargetOpeningCount,
    sourceHasOpeningBalance:
      sourceAcc?.openingBalanceLkr != null && Boolean(sourceAcc?.openingBalanceDate),
  }
}

/**
 * Moves live transactions, vehicleLogs, driverAccountEntries, and vehicles from
 * one account to another in chunked batches (<=400 writes per batch). Linked
 * vehicleLog + transaction pairs are always placed in the SAME batch so
 * driver rent consistency holds even if a later batch fails. Idempotent:
 * re-running moves any remaining docs. Never deletes records.
 */
export async function moveAccountRecords(input: {
  fromAccountId: string
  toAccountId: string
  actorUid: string
}): Promise<{
  txnsMoved: number
  logsMoved: number
  driverEntriesMoved: number
  vehiclesMoved: number
}> {
  if (input.fromAccountId === input.toAccountId) {
    return { txnsMoved: 0, logsMoved: 0, driverEntriesMoved: 0, vehiclesMoved: 0 }
  }
  const db = getDb()
  const target = await getAccount(input.toAccountId)
  if (!target || target.deletedAt || !isAccountActive(target)) {
    throw new AppError('invalid', 'Target account must exist and be active.')
  }

  const [txnSnap, logSnap, entrySnap, vehicleSnap] = await Promise.all([
    getDocs(
      query(
        collection(db, 'transactions'),
        where('accountId', '==', input.fromAccountId),
        where('deletedAt', '==', null),
      ),
    ),
    getDocs(
      query(
        collection(db, 'vehicleLogs'),
        where('accountId', '==', input.fromAccountId),
        where('deletedAt', '==', null),
      ),
    ),
    getDocs(
      query(
        collection(db, 'driverAccountEntries'),
        where('accountId', '==', input.fromAccountId),
        where('deletedAt', '==', null),
      ),
    ),
    getDocs(
      query(collection(db, 'vehicles'), where('accountId', '==', input.fromAccountId)),
    ),
  ])
  const liveVehicleDocs = vehicleSnap.docs.filter(
    (d) => !(d.data() as { deletedAt?: unknown }).deletedAt,
  )

  const txnById = new Map(txnSnap.docs.map((d) => [d.id, d.ref]))
  const pairedTxnIds = new Set<string>()
  const groups: (typeof txnSnap.docs[number]['ref'])[][] = []

  for (const logDoc of logSnap.docs) {
    const group = [logDoc.ref]
    const linkedId = (logDoc.data() as { linkedTransactionId?: string | null }).linkedTransactionId
    if (linkedId && txnById.has(linkedId)) {
      group.push(txnById.get(linkedId)!)
      pairedTxnIds.add(linkedId)
    }
    groups.push(group)
  }
  for (const txnDoc of txnSnap.docs) {
    if (!pairedTxnIds.has(txnDoc.id)) groups.push([txnDoc.ref])
  }
  for (const entryDoc of entrySnap.docs) {
    groups.push([entryDoc.ref])
  }
  for (const vehicleDoc of liveVehicleDocs) {
    groups.push([vehicleDoc.ref])
  }

  const CHUNK_SIZE = 400
  let batch = writeBatch(db)
  let inBatch = 0
  for (const group of groups) {
    if (inBatch > 0 && inBatch + group.length > CHUNK_SIZE) {
      await batch.commit()
      batch = writeBatch(db)
      inBatch = 0
    }
    for (const ref of group) {
      batch.update(ref, { accountId: input.toAccountId, updatedAt: serverTimestamp() })
      inBatch += 1
    }
  }
  if (inBatch > 0) {
    await batch.commit()
  }

  await writeAudit({
    actorUid: input.actorUid,
    action: 'account.moveRecords',
    collection: ACCOUNTS,
    docId: `${input.fromAccountId}->${input.toAccountId}`,
    before: {
      fromAccountId: input.fromAccountId,
      txns: txnSnap.size,
      logs: logSnap.size,
      driverEntries: entrySnap.size,
      vehicles: liveVehicleDocs.length,
    },
    after: {
      toAccountId: input.toAccountId,
      txns: txnSnap.size,
      logs: logSnap.size,
      driverEntries: entrySnap.size,
      vehicles: liveVehicleDocs.length,
    },
  })
  return {
    txnsMoved: txnSnap.size,
    logsMoved: logSnap.size,
    driverEntriesMoved: entrySnap.size,
    vehiclesMoved: liveVehicleDocs.length,
  }
}
