/**
 * Emulator smoke test for "Remove old business data" (dataReset.ts).
 *
 * Skipped during the normal `npx vitest run`. Run against local emulators:
 *
 *   LK_EMULATOR_SMOKE=1 npx vitest run src/services/dataReset.emulator.test.ts
 *   (through `npx --yes firebase-tools@14 emulators:exec --only auth,firestore ...`)
 *
 * Signs in as a real admin so every read/write goes through firestore.rules.
 * WARNING: the reset removes ALL live business data in the emulator project,
 * so only ever run this against a throwaway emulator database.
 */
/// <reference types="node" />
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app'
import {
  connectAuthEmulator,
  getAuth,
  signInWithEmailAndPassword,
  type Auth,
} from 'firebase/auth'
import {
  collection,
  connectFirestoreEmulator,
  doc,
  getDoc,
  getDocs,
  initializeFirestore,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  countLiveBusinessData,
  removeOldBusinessData,
  totalResetCounts,
} from './dataReset'

const ENABLED = process.env.LK_EMULATOR_SMOKE === '1'
const PROJECT = 'demo-lk-fleet'
const HOST = '127.0.0.1'
const RUN = Date.now().toString(36)

describe.skipIf(!ENABLED)('data reset against the Firestore emulator', () => {
  let app: FirebaseApp
  let auth: Auth
  let db: Firestore
  let adminUid = ''

  const logId = `reset_log_${RUN}`
  const txnId = `reset_txn_${RUN}`
  const deadTxnId = `reset_dead_txn_${RUN}`
  const loanId = `reset_loan_${RUN}`
  const reminderId = `reset_reminder_${RUN}`
  const checkId = `reset_check_${RUN}`
  const batchId = `reset_batch_${RUN}`
  const vehicleId = `RESET${RUN}`.slice(0, 20)

  beforeAll(async () => {
    const name = `reset-smoke-${RUN}`
    app = initializeApp(
      {
        apiKey: 'demo-api-key',
        authDomain: `${PROJECT}.firebaseapp.com`,
        projectId: PROJECT,
        appId: `1:1:web:${name}`,
      },
      name,
    )
    auth = getAuth(app)
    connectAuthEmulator(auth, `http://${HOST}:9099`, { disableWarnings: true })
    db = initializeFirestore(app, {})
    connectFirestoreEmulator(db, HOST, 8080)

    const email = `reset-admin-${RUN}@lkfleet.test`
    const password = 'Smoke#12345'
    const signUp = await fetch(
      `http://${HOST}:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
      },
    )
    if (!signUp.ok) throw new Error(`auth signUp failed: ${signUp.status} ${await signUp.text()}`)
    const { localId } = (await signUp.json()) as { localId: string }
    adminUid = localId

    const profileWrite = await fetch(
      `http://${HOST}:8080/v1/projects/${PROJECT}/databases/(default)/documents/users/${adminUid}`,
      {
        method: 'PATCH',
        headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields: {
            email: { stringValue: email },
            displayName: { stringValue: 'Reset Admin' },
            role: { stringValue: 'admin' },
            vehicleId: { nullValue: null },
            isActive: { booleanValue: true },
          },
        }),
      },
    )
    if (!profileWrite.ok) {
      throw new Error(`profile bootstrap failed: ${profileWrite.status} ${await profileWrite.text()}`)
    }
    await signInWithEmailAndPassword(auth, email, password)

    const base = {
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: adminUid,
      deletedAt: null,
    }
    // Kept catalog data.
    await setDoc(doc(db, 'vehicles', vehicleId), {
      plateNumber: vehicleId,
      accountId: vehicleId,
      driverName: 'Reset Driver',
      isActive: true,
    })
    await setDoc(doc(db, 'accounts', vehicleId), {
      name: vehicleId,
      type: 'vehicle',
      isActive: true,
    })
    // One live document in each business collection.
    await setDoc(doc(db, 'vehicleLogs', logId), {
      ...base,
      businessDate: '2026-12-10',
      vehicleId,
      accountId: vehicleId,
      status: 'received',
      vehicleRentLkr: 9500,
      includeInAccountsLedger: true,
      linkedTransactionId: null,
      source: 'app',
    })
    await setDoc(doc(db, 'transactions', txnId), {
      ...base,
      businessDate: '2026-12-10',
      accountId: vehicleId,
      type: 'income',
      category: 'Vehicle rent',
      amountLkr: 9500,
      netImpactLkr: 9500,
      includeInAccountsLedger: true,
      linkedVehicleLogId: null,
      source: 'app',
    })
    await setDoc(doc(db, 'transactions', deadTxnId), {
      ...base,
      businessDate: '2026-12-09',
      accountId: vehicleId,
      type: 'expense',
      category: 'Fuel',
      amountLkr: 4000,
      netImpactLkr: -4000,
      includeInAccountsLedger: true,
      linkedVehicleLogId: null,
      source: 'app',
    })
    await updateDoc(doc(db, 'transactions', deadTxnId), { deletedAt: new Date() })
    await setDoc(doc(db, 'loans', loanId), {
      ...base,
      name: 'Vehicle finance',
      lender: 'LOLC',
      amountBorrowedLkr: 1000000,
      startDate: '2026-01-15',
      monthlyInstallmentLkr: 45000,
      dueDayOfMonth: 15,
      termMonths: 36,
      paidBeforeAppLkr: 100000,
      category: 'Finance Lolc',
      notes: '',
      isActive: true,
    })
    await setDoc(doc(db, 'reminders', reminderId), {
      ...base,
      type: 'insurance',
      title: 'Insurance renewal',
      vehicleId,
      dueDate: '2026-12-20',
      dueOdometerKm: null,
      repeatEvery: 1,
      repeatUnit: 'years',
      remindDaysBefore: 7,
      remindKmBefore: 500,
      notes: '',
      snoozedUntil: null,
      lastCompletedDate: null,
      completedAt: null,
    })
    await setDoc(doc(db, 'dataChecks', checkId), {
      ...base,
      kind: 'warning',
      warningId: `rent-zero:${logId}`,
      month: null,
      sheetIncomeLkr: null,
      sheetExpensesLkr: null,
      appIncomeLkr: null,
      appExpensesLkr: null,
      checkedDate: null,
    })
    await setDoc(doc(db, 'importBatches', batchId), {
      fileName: 'old-sheet.xlsx',
      status: 'committed',
      counts: { created: 2, updated: 0, skipped: 0, errors: 0 },
      createdBy: adminUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      deletedAt: null,
    })
  })

  afterAll(async () => {
    try {
      await deleteApp(app)
    } catch {
      // already deleted
    }
  })

  it('counts live business data, excluding already soft-deleted docs', async () => {
    const counts = await countLiveBusinessData(db)
    expect(counts.vehicleLogs).toBeGreaterThanOrEqual(1)
    expect(counts.transactions).toBeGreaterThanOrEqual(1)
    expect(counts.loans).toBeGreaterThanOrEqual(1)
    expect(counts.reminders).toBeGreaterThanOrEqual(1)
    expect(counts.dataChecks).toBeGreaterThanOrEqual(1)
  })

  it('soft-deletes everything live, marks batches, audits, keeps catalog', async () => {
    const before = await countLiveBusinessData(db)
    const result = await removeOldBusinessData(adminUid, db)
    expect(result.totalRemoved).toBe(totalResetCounts(before))
    expect(result.importBatchesMarked).toBeGreaterThanOrEqual(1)
    expect(result.auditWritten).toBe(true)

    for (const [collectionName, id] of [
      ['vehicleLogs', logId],
      ['transactions', txnId],
      ['loans', loanId],
      ['reminders', reminderId],
      ['dataChecks', checkId],
    ] as const) {
      const data = (await getDoc(doc(db, collectionName, id))).data()
      expect(data?.deletedAt).toBeTruthy()
      expect(data?.deletedBy).toBe(adminUid)
    }
    // The already-deleted transaction was skipped (no reset marker added).
    const dead = (await getDoc(doc(db, 'transactions', deadTxnId))).data()
    expect(dead?.deletedBy ?? null).toBeNull()

    const batch = (await getDoc(doc(db, 'importBatches', batchId))).data()
    expect(batch?.status).toBe('rolled_back')
    expect(batch?.rolledBackBy).toBe(adminUid)

    const audit = await getDocs(
      query(collection(db, 'auditLogs'), where('action', '==', 'data.reset')),
    )
    expect(audit.docs.some((d) => d.data().actorUid === adminUid)).toBe(true)

    // Catalog data is kept.
    expect((await getDoc(doc(db, 'vehicles', vehicleId))).exists()).toBe(true)
    expect((await getDoc(doc(db, 'accounts', vehicleId))).exists()).toBe(true)
    expect((await getDoc(doc(db, 'users', adminUid))).exists()).toBe(true)

    expect(totalResetCounts(await countLiveBusinessData(db))).toBe(0)
  })

  it('is idempotent: a second run removes nothing', async () => {
    const again = await removeOldBusinessData(adminUid, db)
    expect(again.totalRemoved).toBe(0)
    expect(again.importBatchesMarked).toBe(0)
  })
})
