import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  startAfter,
  updateDoc,
  where,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type Unsubscribe,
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
 * Phase 7 repayment split, normalized for storage. Only expenses carry a
 * split; when the interest is known the principal is amount − interest
 * (derived here so the two always add up). Unknown interest stays null/null
 * — it is never guessed.
 */
function repaymentSplitFields(
  input: TransactionInput,
  amount: number,
): { principalLkr: number | null; interestLkr: number | null } {
  if (input.type !== 'expense') return { principalLkr: null, interestLkr: null }
  const interest = input.interestLkr ?? null
  if (interest === null) return { principalLkr: null, interestLkr: null }
  const interestRounded = round2(interest)
  if (!(interestRounded >= 0) || interestRounded > amount) {
    throw new AppError('invalid', 'Interest must be between 0 and the amount')
  }
  return {
    principalLkr: round2(amount - interestRounded),
    interestLkr: interestRounded,
  }
}

/**
 * Phase 1 cash/funding fields, normalized for storage. Income cash is the
 * full amount. For expenses, driverPaid + |cashImpact| + loanFunded must
 * equal the amount whenever a funding split is used; with no split the
 * business paid everything (cashImpact = -amount). Loan-funded amount and
 * loan always travel together.
 */
function fundingFields(input: TransactionInput, amount: number) {
  if (input.type === 'income') {
    // Cash may be partial for rent settled by offset / still pending.
    const cash = input.cashImpactLkr == null ? amount : round2(input.cashImpactLkr)
    if (cash < 0 || cash > amount) {
      throw new AppError('invalid', 'Income cash impact must be between 0 and the amount')
    }
    return {
      cashImpactLkr: cash,
      driverPaidLkr: null,
      loanFundedLkr: null,
      fundedByLoanId: null,
    }
  }
  const driverPaid = round2(input.driverPaidLkr ?? 0)
  const loanFunded = input.loanFundedLkr == null ? null : round2(input.loanFundedLkr)
  const fundedByLoanId = input.fundedByLoanId ?? null
  if ((loanFunded === null) !== (fundedByLoanId === null)) {
    throw new AppError('invalid', 'Loan-funded amount and loan must be set together')
  }
  if (driverPaid < 0 || (loanFunded !== null && loanFunded < 0)) {
    throw new AppError('invalid', 'Funding amounts cannot be negative')
  }
  const cashOut = round2(amount - driverPaid - (loanFunded ?? 0))
  if (cashOut < 0) {
    throw new AppError('invalid', 'Driver paid + loan funded cannot exceed the amount')
  }
  if (input.cashImpactLkr != null && Math.abs(input.cashImpactLkr + cashOut) > 0.01) {
    throw new AppError('invalid', 'Driver paid + business cash + loan funded must equal the amount')
  }
  return {
    cashImpactLkr: cashOut === 0 ? 0 : -cashOut,
    driverPaidLkr: driverPaid,
    loanFundedLkr: loanFunded,
    fundedByLoanId,
  }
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

const PAGE_FETCH_SIZE = 1000

async function getAllTxnDocs(
  constraints: QueryConstraint[],
  max?: number,
): Promise<Transaction[]> {
  const out: Transaction[] = []
  let cursor: QueryDocumentSnapshot | null = null
  for (;;) {
    const remaining = max !== undefined ? max - out.length : PAGE_FETCH_SIZE
    if (remaining <= 0) break
    const batchSize = Math.min(PAGE_FETCH_SIZE, remaining)
    const parts: QueryConstraint[] = [
      ...constraints,
      orderBy('businessDate', 'desc'),
      ...(cursor ? [startAfter(cursor)] : []),
      limit(batchSize),
    ]
    const snap = await getDocs(query(collection(getDb(), TXNS), ...parts))
    for (const d of snap.docs) out.push(mapTxn(d))
    if (snap.docs.length < batchSize) break
    cursor = snap.docs[snap.docs.length - 1]
  }
  return out
}

/** Every ledger transaction in a range, paged until exhausted (no silent truncation). */
export async function listLedgerTransactions(
  range: DateRange,
  max?: number,
): Promise<Transaction[]> {
  const constraints = [
    where('deletedAt', '==', null),
    where('includeInAccountsLedger', '==', true),
  ]
  if (range.from) constraints.push(where('businessDate', '>=', range.from))
  if (range.to) constraints.push(where('businessDate', '<=', range.to))
  return getAllTxnDocs(constraints, max)
}

/** Includes pre-ledger history, paged until exhausted for balances, backup, and CSV export. */
export async function listTransactionsInRange(
  range: DateRange,
  max?: number,
): Promise<Transaction[]> {
  const constraints = [where('deletedAt', '==', null)]
  if (range.from) constraints.push(where('businessDate', '>=', range.from))
  if (range.to) constraints.push(where('businessDate', '<=', range.to))
  return getAllTxnDocs(constraints, max)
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

  const split = repaymentSplitFields(input, amount)
  const funding = fundingFields(input, amount)
  const ref = await addDoc(collection(getDb(), TXNS), {
    businessDate: input.businessDate,
    accountId: input.accountId,
    type: input.type,
    category: normalizeCategory(input.category),
    // Phase 4: picked-category stamp; the name above stays history-safe.
    categoryId: input.categoryId ?? null,
    amountLkr: amount,
    netImpactLkr: input.type === 'income' ? amount : -amount,
    principalLkr: split.principalLkr,
    interestLkr: split.interestLkr,
    loanId: input.loanId ?? null,
    ...funding,
    // Driver stamp only where the driver actually paid part of the expense.
    driverId:
      input.type === 'expense' && (funding.driverPaidLkr ?? 0) > 0
        ? (input.driverId ?? null)
        : null,
    vehicleId: input.type === 'expense' ? (input.vehicleId ?? null) : null,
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

  const split = repaymentSplitFields(input, amount)
  const funding = fundingFields(input, amount)
  await updateDoc(doc(getDb(), TXNS, id), {
    businessDate: input.businessDate,
    accountId: input.accountId,
    type: input.type,
    category: normalizeCategory(input.category),
    categoryId:
      input.categoryId !== undefined ? input.categoryId : (existing.categoryId ?? null),
    amountLkr: amount,
    netImpactLkr: input.type === 'income' ? amount : -amount,
    principalLkr: split.principalLkr,
    interestLkr: split.interestLkr,
    loanId: input.loanId ?? null,
    ...funding,
    driverId:
      input.type === 'expense' && (funding.driverPaidLkr ?? 0) > 0
        ? (input.driverId ?? existing.driverId ?? null)
        : null,
    vehicleId:
      input.type === 'expense' ? (input.vehicleId ?? existing.vehicleId ?? null) : null,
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

/**
 * Link (or unlink) an existing repayment to a loan, Phase 8 "link old
 * repayments". Only loanId changes; the interest split is edited through
 * the normal transaction form so nothing is guessed here.
 */
export async function setTransactionLoan(
  id: string,
  loanId: string | null,
  actorUid: string,
): Promise<void> {
  const existing = await getTransaction(id)
  if (!existing) throw new AppError('not_found')
  if (existing.linkedVehicleLogId) {
    throw new AppError(
      'linked_transaction',
      'This transaction belongs to a vehicle log; it cannot be a loan repayment.',
    )
  }
  // Expense = repayment; income = money received from the lender
  // (Borrowed, not earned). Linking existing imported loan income here
  // does not create a second record, so nothing double-counts.
  await updateDoc(doc(getDb(), TXNS, id), {
    loanId,
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: loanId ? 'transaction.linkLoan' : 'transaction.unlinkLoan',
    collection: TXNS,
    docId: id,
    before: { loanId: existing.loanId ?? null },
    after: { loanId },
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

/** Real-time listener for live transactions so dashboards recalculate immediately on ledger changes. */
export function watchTransactions(
  onChange: () => void,
  onError?: (error: unknown) => void,
): Unsubscribe {
  // Watch the most recently UPDATED row, not the newest businessDate:
  // a backdated expense (e.g. yesterday's, entered while today's rent is
  // already in) never becomes the newest-dated row, so a businessDate
  // watcher would not fire and the dashboard would keep the old balance.
  // Soft deletes also bump updatedAt, so they are seen too.
  return onSnapshot(
    query(collection(getDb(), TXNS), orderBy('updatedAt', 'desc'), limit(1)),
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.metadata.hasPendingWrites) return
      onChange()
    },
    (error) => onError?.(error),
  )
}
