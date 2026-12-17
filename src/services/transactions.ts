import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  updateDoc,
  where,
  type QueryDocumentSnapshot,
} from 'firebase/firestore'
import { getDb } from '@/lib/firebase'
import { AppError } from '@/lib/errors'
import { round2 } from '@/domain/calc'
import { normalizeCategory } from '@/domain/normalize'
import { serverNow } from '@/services/users'
import { writeAudit } from '@/services/audit'
import type { DateRange } from '@/lib/dates'
import type { Transaction, TxnType } from '@/types/models'
import type { TransactionInput } from '@/domain/schemas'

const TXNS = 'transactions'
const PAGE_SIZE = 50

export interface TransactionFilters {
  from: string | null
  to: string | null
  accountId: string | null
  type: TxnType | null
  category: string | null
  includePreLedger: boolean
}

export interface TransactionPage {
  rows: Transaction[]
  lastDoc: QueryDocumentSnapshot | null
  hasMore: boolean
}

function mapTxn(snap: QueryDocumentSnapshot): Transaction {
  return { id: snap.id, ...(snap.data() as Omit<Transaction, 'id'>) }
}

/**
 * One page of the ledger, newest first. Pagination is cursor-based so the app
 * never loads the whole collection as it grows.
 */
export async function listTransactionsPage(
  filters: TransactionFilters,
  cursor: QueryDocumentSnapshot | null = null,
  pageSize: number = PAGE_SIZE,
): Promise<TransactionPage> {
  const constraints = [where('deletedAt', '==', null)]
  if (!filters.includePreLedger) {
    constraints.push(where('includeInAccountsLedger', '==', true))
  }
  if (filters.from) constraints.push(where('businessDate', '>=', filters.from))
  if (filters.to) constraints.push(where('businessDate', '<=', filters.to))
  if (filters.accountId) constraints.push(where('accountId', '==', filters.accountId))
  if (filters.type) constraints.push(where('type', '==', filters.type))
  if (filters.category) constraints.push(where('category', '==', filters.category))

  const parts = [
    ...constraints,
    orderBy('businessDate', 'desc'),
    ...(cursor ? [startAfter(cursor)] : []),
    limit(pageSize + 1),
  ]

  const snap = await getDocs(query(collection(getDb(), TXNS), ...parts))
  const docs = snap.docs
  const hasMore = docs.length > pageSize
  const page = hasMore ? docs.slice(0, pageSize) : docs
  return {
    rows: page.map(mapTxn),
    lastDoc: page.length > 0 ? page[page.length - 1] : null,
    hasMore,
  }
}

/** Every ledger transaction in a range, for totals and the dashboard. Bounded. */
export async function listLedgerTransactions(
  range: DateRange,
  max = 5000,
): Promise<Transaction[]> {
  const constraints = [
    where('deletedAt', '==', null),
    where('includeInAccountsLedger', '==', true),
  ]
  if (range.from) constraints.push(where('businessDate', '>=', range.from))
  if (range.to) constraints.push(where('businessDate', '<=', range.to))
  const snap = await getDocs(
    query(
      collection(getDb(), TXNS),
      ...constraints,
      orderBy('businessDate', 'desc'),
      limit(max),
    ),
  )
  return snap.docs.map(mapTxn)
}

/** Includes pre-ledger history, for the logs screen toggle and CSV export. */
export async function listTransactionsInRange(
  range: DateRange,
  max = 5000,
): Promise<Transaction[]> {
  const constraints = [where('deletedAt', '==', null)]
  if (range.from) constraints.push(where('businessDate', '>=', range.from))
  if (range.to) constraints.push(where('businessDate', '<=', range.to))
  const snap = await getDocs(
    query(
      collection(getDb(), TXNS),
      ...constraints,
      orderBy('businessDate', 'desc'),
      limit(max),
    ),
  )
  return snap.docs.map(mapTxn)
}

export async function getTransaction(id: string): Promise<Transaction | null> {
  const snap = await getDoc(doc(getDb(), TXNS, id))
  if (!snap.exists()) return null
  return { id: snap.id, ...(snap.data() as Omit<Transaction, 'id'>) }
}

export async function createTransaction(
  input: TransactionInput,
  actorUid: string,
): Promise<string> {
  const amount = round2(input.amountLkr)
  if (!(amount > 0)) throw new AppError('invalid', 'Amount must be greater than zero')

  const ref = await addDoc(collection(getDb(), TXNS), {
    businessDate: input.businessDate,
    accountId: input.accountId,
    type: input.type,
    category: normalizeCategory(input.category),
    amountLkr: amount,
    netImpactLkr: input.type === 'income' ? amount : -amount,
    notes: input.notes.trim(),
    proofUrl: input.proofUrl,
    proofStoragePath: input.proofStoragePath,
    includeInAccountsLedger: input.includeInAccountsLedger,
    linkedVehicleLogId: null,
    source: 'app',
    importRef: null,
    createdAt: serverNow(),
    updatedAt: serverNow(),
    createdBy: actorUid,
    deletedAt: null,
  })

  await writeAudit({
    actorUid,
    action: 'transaction.create',
    collection: TXNS,
    docId: ref.id,
    after: { ...input, amountLkr: amount },
  })
  return ref.id
}

export async function updateTransaction(
  id: string,
  input: TransactionInput,
  actorUid: string,
): Promise<void> {
  const existing = await getTransaction(id)
  if (!existing) throw new AppError('not_found')
  if (existing.linkedVehicleLogId) {
    throw new AppError(
      'linked_transaction',
      'This transaction belongs to a vehicle log; edit the log instead.',
    )
  }
  const amount = round2(input.amountLkr)
  if (!(amount > 0)) throw new AppError('invalid', 'Amount must be greater than zero')

  await updateDoc(doc(getDb(), TXNS, id), {
    businessDate: input.businessDate,
    accountId: input.accountId,
    type: input.type,
    category: normalizeCategory(input.category),
    amountLkr: amount,
    netImpactLkr: input.type === 'income' ? amount : -amount,
    notes: input.notes.trim(),
    proofUrl: input.proofUrl,
    proofStoragePath: input.proofStoragePath,
    includeInAccountsLedger: input.includeInAccountsLedger,
    updatedAt: serverNow(),
  })

  await writeAudit({
    actorUid,
    action: 'transaction.update',
    collection: TXNS,
    docId: id,
    before: existing,
    after: { ...input, amountLkr: amount },
  })
}

export async function softDeleteTransaction(id: string, actorUid: string): Promise<void> {
  const existing = await getTransaction(id)
  if (!existing) throw new AppError('not_found')
  if (existing.linkedVehicleLogId) {
    throw new AppError(
      'linked_transaction',
      'Delete the linked vehicle log instead; it removes this transaction too.',
    )
  }
  await updateDoc(doc(getDb(), TXNS, id), {
    deletedAt: serverNow(),
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: 'transaction.delete',
    collection: TXNS,
    docId: id,
    before: existing,
  })
}

/** Distinct categories used by recent live transactions, grouped by type. */
export async function listUsedCategories(
  max = 500,
): Promise<{ income: string[]; expense: string[] }> {
  const snap = await getDocs(
    query(
      collection(getDb(), TXNS),
      where('deletedAt', '==', null),
      orderBy('businessDate', 'desc'),
      limit(max),
    ),
  )
  const income = new Set<string>()
  const expense = new Set<string>()
  for (const d of snap.docs) {
    const data = d.data() as { type?: TxnType; category?: string }
    const cat = normalizeCategory(data.category)
    if (!cat) continue
    if (data.type === 'income') income.add(cat)
    else if (data.type === 'expense') expense.add(cat)
  }
  return {
    income: [...income].sort((a, b) => a.localeCompare(b)),
    expense: [...expense].sort((a, b) => a.localeCompare(b)),
  }
}

/** Deterministic id used by the importer, kept here so rollback can find them. */
export function linkedTransactionIdFor(logId: string): string {
  return `${logId}_tx`
}
