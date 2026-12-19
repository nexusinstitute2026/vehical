import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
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
import type { Loan } from '@/types/models'
import type { LoanInput } from '@/domain/schemas'

const LOANS = 'loans'

function mapLoan(snap: QueryDocumentSnapshot): Loan {
  return { id: snap.id, ...(snap.data() as Omit<Loan, 'id'>) }
}

function loanFields(input: LoanInput) {
  return {
    name: input.name.trim(),
    lender: input.lender.trim(),
    amountBorrowedLkr: round2(input.amountBorrowedLkr),
    startDate: input.startDate,
    repaymentType: input.repaymentType,
    interestType: input.interestType,
    monthlyInstallmentLkr:
      input.monthlyInstallmentLkr === null ? null : round2(input.monthlyInstallmentLkr),
    dueDayOfMonth: input.dueDayOfMonth,
    termMonths: input.termMonths,
    paidBeforeAppLkr: round2(input.paidBeforeAppLkr),
    category: normalizeCategory(input.category),
    notes: input.notes.trim(),
    isActive: input.isActive,
  }
}

/** Live loans (soft-deleted excluded), active first, then by name. */
export async function listLoans(): Promise<Loan[]> {
  const snap = await getDocs(
    query(collection(getDb(), LOANS), where('deletedAt', '==', null)),
  )
  return snap.docs
    .map(mapLoan)
    .sort(
      (a, b) =>
        Number(b.isActive !== false) - Number(a.isActive !== false) ||
        a.name.localeCompare(b.name),
    )
}

export async function getLoan(id: string): Promise<Loan | null> {
  const snap = await getDoc(doc(getDb(), LOANS, id))
  if (!snap.exists()) return null
  return { id: snap.id, ...(snap.data() as Omit<Loan, 'id'>) }
}

export async function createLoan(input: LoanInput, actorUid: string): Promise<string> {
  const fields = loanFields(input)
  const ref = await addDoc(collection(getDb(), LOANS), {
    ...fields,
    createdAt: serverNow(),
    updatedAt: serverNow(),
    createdBy: actorUid,
    deletedAt: null,
  })
  await writeAudit({
    actorUid,
    action: 'loan.create',
    collection: LOANS,
    docId: ref.id,
    after: fields,
  })
  return ref.id
}

export async function updateLoan(
  id: string,
  input: LoanInput,
  actorUid: string,
): Promise<void> {
  const existing = await getLoan(id)
  if (!existing) throw new AppError('not_found')
  const fields = loanFields(input)
  await updateDoc(doc(getDb(), LOANS, id), {
    ...fields,
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: 'loan.update',
    collection: LOANS,
    docId: id,
    before: existing,
    after: fields,
  })
}

/** Soft delete, consistent with transactions/logs. Linked payments stay. */
export async function softDeleteLoan(id: string, actorUid: string): Promise<void> {
  const existing = await getLoan(id)
  if (!existing) throw new AppError('not_found')
  await updateDoc(doc(getDb(), LOANS, id), {
    deletedAt: serverNow(),
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: 'loan.delete',
    collection: LOANS,
    docId: id,
    before: existing,
  })
}

/** Deactivate/reactivate without opening the full form. Audited; totals unchanged. */
export async function setLoanActive(
  id: string,
  isActive: boolean,
  actorUid: string,
): Promise<void> {
  const existing = await getLoan(id)
  if (!existing) throw new AppError('not_found')
  await updateDoc(doc(getDb(), LOANS, id), { isActive, updatedAt: serverNow() })
  await writeAudit({
    actorUid,
    action: isActive ? 'loan.reactivate' : 'loan.deactivate',
    collection: LOANS,
    docId: id,
    before: { isActive: existing.isActive },
    after: { isActive },
  })
}
