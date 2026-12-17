/**
 * Emulator smoke test for the Firestore I/O layer (commit / rollback / history).
 *
 * Skipped during the normal `npx vitest run` (no emulator needed). Run it against
 * the local emulators with:
 *
 *   LK_EMULATOR_SMOKE=1 npx vitest run src/features/import/commit.emulator.test.ts
 *   (started through `npx --yes firebase-tools@14 emulators:exec --only auth,firestore ...`)
 *
 * It signs in as a real admin (profile bootstrapped with the emulator owner
 * token) so every read and write goes through firestore.rules.
 */
/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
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
  where,
  type Firestore,
} from 'firebase/firestore'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { summarizeLedger } from '@/domain/ledger'
import type { ImportBatch, LedgerTotals } from '@/types/models'
import {
  commitImport,
  listImportBatches,
  previewImport,
  rollbackImport,
  type ImportProgress,
} from './engine/commit'
import type { ImportPlan } from './engine/plan'

const ENABLED = process.env.LK_EMULATOR_SMOKE === '1'
const PROJECT = 'demo-lk-fleet'
const HOST = '127.0.0.1'
const FIXTURE = fileURLToPath(new URL('../../../fixtures/LK-fleet-sample.xlsx', import.meta.url))
const RUN = Date.now().toString(36)

describe.skipIf(!ENABLED)('import commit against the Firestore emulator', () => {
  let app: FirebaseApp
  let auth: Auth
  let db: Firestore
  let adminUid = ''
  let firstPlan: ImportPlan
  let replayPlan: ImportPlan
  let resurrectPlan: ImportPlan
  let baseline: LedgerTotals

  beforeAll(async () => {
    const name = `import-smoke-${RUN}`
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
    // Memory cache (no IndexedDB in Node) on a dedicated instance.
    db = initializeFirestore(app, {})
    connectFirestoreEmulator(db, HOST, 8080)

    const email = `smoke-admin-${RUN}@lkfleet.test`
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

    // Owner-token bootstrap of the admin profile (rules only let admins write users/*).
    const profileWrite = await fetch(
      `http://${HOST}:8080/v1/projects/${PROJECT}/databases/(default)/documents/users/${adminUid}`,
      {
        method: 'PATCH',
        headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields: {
            email: { stringValue: email },
            displayName: { stringValue: 'Smoke Admin' },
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
  })

  afterAll(async () => {
    try {
      await deleteApp(app)
    } catch {
      // already deleted
    }
  })

  function fixtureFile(): File {
    return new File([new Uint8Array(readFileSync(FIXTURE))], 'LK-fleet-sample.xlsx')
  }

  async function countByBatch(collectionName: string, batchId: string): Promise<number> {
    const snap = await getDocs(
      query(collection(db, collectionName), where('importRef.batchId', '==', batchId)),
    )
    return snap.size
  }

  it('previews without writing anything', async () => {
    firstPlan = await previewImport(fixtureFile(), { matchLedgerStart: true }, undefined, db)
    expect(firstPlan.totals).toMatchObject({
      income: 165500,
      expenses: 137600,
      net: 27900,
      count: 16,
      expenseCount: 6,
    })
    expect(firstPlan.logs.every((log) => log.action === 'create')).toBe(true)
    expect(firstPlan.transactions.every((txn) => txn.action === 'create')).toBe(true)
    const batches: ImportBatch[] = await listImportBatches(db)
    expect(batches.some((batch) => batch.id === firstPlan.batchId)).toBe(false)
    expect(await countByBatch('vehicleLogs', firstPlan.batchId)).toBe(0)
  })

  it('commits all logs and transactions and re-reads the ledger totals', async () => {
    const progress: ImportProgress[] = []
    const result = await commitImport(
      firstPlan,
      adminUid,
      (p) => progress.push(p),
      db,
    )
    expect(result.batchId).toBe(firstPlan.batchId)
    baseline = result.totalsBefore
    // The ledger is additive, so the batch must move every total by its own totals
    // even if the emulator already holds unrelated transactions.
    expect(result.totalsAfter.income - baseline.income).toBeCloseTo(165500, 2)
    expect(result.totalsAfter.expenses - baseline.expenses).toBeCloseTo(137600, 2)
    expect(result.totalsAfter.net - baseline.net).toBeCloseTo(27900, 2)
    expect(result.totalsAfter.count - baseline.count).toBe(16)
    expect(progress[0]).toMatchObject({ phase: 'writing', done: 0, total: 50 })
    expect(progress.some((p) => p.phase === 'reading')).toBe(true)

    expect(await countByBatch('vehicleLogs', firstPlan.batchId)).toBe(34)
    expect(await countByBatch('transactions', firstPlan.batchId)).toBe(16)

    const batches = await listImportBatches(db)
    const batch = batches.find((b) => b.id === firstPlan.batchId)
    expect(batch).toBeDefined()
    expect(batch).toMatchObject({
      status: 'committed',
      fileName: 'LK-fleet-sample.xlsx',
      // skipped = 1 unmatched GOOGLE FORM answer + 8 validate-only driver income rows
      counts: { created: 50, updated: 0, skipped: 9, errors: 14 },
      options: { matchLedgerStart: true },
      totalsBefore: baseline,
      totalsAfter: result.totalsAfter,
      createdBy: adminUid,
    })
  })

  it('re-planning with the live documents produces zero creates and commit stays idempotent', async () => {
    const firstTxnId = firstPlan.transactions[0].id
    const firstLogId = firstPlan.logs[0].id
    const originalTxn = (await getDoc(doc(db, 'transactions', firstTxnId))).data()
    const originalLog = (await getDoc(doc(db, 'vehicleLogs', firstLogId))).data()
    const originalTxnMeta = {
      createdBy: originalTxn?.createdBy,
      createdAt: originalTxn?.createdAt,
    }

    replayPlan = await previewImport(fixtureFile(), { matchLedgerStart: true }, undefined, db)
    expect(replayPlan.logs.every((log) => log.action === 'update')).toBe(true)
    expect(replayPlan.transactions.every((txn) => txn.action === 'update')).toBe(true)
    expect(Object.values(replayPlan.perSheet).every((sheet) => sheet.create === 0)).toBe(true)

    const replay = await commitImport(replayPlan, adminUid, undefined, db)
    // Idempotent: updating the same rows in place leaves the ledger totals unchanged.
    expect(replay.totalsAfter).toEqual(replay.totalsBefore)
    expect(replay.totalsAfter.income - baseline.income).toBeCloseTo(165500, 2)
    expect(replay.totalsAfter.expenses - baseline.expenses).toBeCloseTo(137600, 2)
    expect(replay.totalsAfter.count - baseline.count).toBe(16)
    // Updates keep the original createdAt/createdBy and only move updatedAt.
    const replayedTxn = (await getDoc(doc(db, 'transactions', firstTxnId))).data()
    const replayedLog = (await getDoc(doc(db, 'vehicleLogs', firstLogId))).data()
    expect(replayedTxn?.importRef.batchId).toBe(replayPlan.batchId)
    expect(replayedTxn?.createdBy).toBe(originalTxnMeta.createdBy)
    expect(replayedTxn?.createdAt.isEqual(originalTxnMeta.createdAt)).toBe(true)
    expect(replayedLog?.createdBy).toBe(adminUid)
    expect(replayedLog?.createdAt.isEqual(originalLog?.createdAt)).toBe(true)
    expect(replayedLog?.updatedAt.toMillis()).toBeGreaterThanOrEqual(
      originalLog?.updatedAt.toMillis() ?? 0,
    )
    // Documents were updated in place, never duplicated.
    expect(await countByBatch('vehicleLogs', replayPlan.batchId)).toBe(34)
    expect(await countByBatch('transactions', replayPlan.batchId)).toBe(16)
    expect(await countByBatch('vehicleLogs', firstPlan.batchId)).toBe(0)
    const ledger = await getDocs(
      query(
        collection(db, 'transactions'),
        where('deletedAt', '==', null),
        where('includeInAccountsLedger', '==', true),
      ),
    )
    expect(ledger.size - baseline.count).toBe(16)
  })

  it('rolls a batch back to zero totals and soft-deletes only live docs', async () => {
    await rollbackImport(replayPlan.batchId, adminUid, db)

    const batches = await listImportBatches(db)
    const batch = batches.find((b) => b.id === replayPlan.batchId)
    expect(batch?.status).toBe('rolled_back')

    const live = await getDocs(
      query(
        collection(db, 'transactions'),
        where('deletedAt', '==', null),
        where('includeInAccountsLedger', '==', true),
      ),
    )
    type TxnLike = Parameters<typeof summarizeLedger>[0][number]
    expect(summarizeLedger(live.docs.map((d) => d.data() as TxnLike))).toEqual(baseline)
    const liveLogs = await getDocs(
      query(collection(db, 'vehicleLogs'), where('importRef.batchId', '==', replayPlan.batchId)),
    )
    expect(liveLogs.docs.every((d) => d.data().deletedAt !== null)).toBe(true)

    const audits = await getDocs(
      query(collection(db, 'auditLogs'), where('action', '==', 'import.rollback')),
    )
    expect(audits.docs.some((d) => d.data().docId === replayPlan.batchId)).toBe(true)
  })

  it('re-importing after rollback resurrects the same documents as updates', async () => {
    resurrectPlan = await previewImport(fixtureFile(), { matchLedgerStart: true }, undefined, db)
    expect(resurrectPlan.logs.every((log) => log.action === 'update')).toBe(true)
    expect(resurrectPlan.transactions.every((txn) => txn.action === 'update')).toBe(true)
    const result = await commitImport(resurrectPlan, adminUid, undefined, db)
    expect(result.totalsAfter.income - baseline.income).toBeCloseTo(165500, 2)
    expect(result.totalsAfter.expenses - baseline.expenses).toBeCloseTo(137600, 2)
    expect(result.totalsAfter.net - baseline.net).toBeCloseTo(27900, 2)
    expect(result.totalsAfter.count - baseline.count).toBe(16)
    const audits = await getDocs(
      query(collection(db, 'auditLogs'), where('action', '==', 'import.commit')),
    )
    expect(audits.size).toBeGreaterThanOrEqual(3)
  })
})
