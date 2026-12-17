/**
 * Security-rules test suite for LK Fleet (Firestore + Storage).
 *
 * Plain Node ESM using the firebase client SDK against the local emulators.
 * Run through the emulator wrapper so the project id and ports are pinned:
 *
 *   npx --yes firebase-tools emulators:exec --only auth,firestore,storage \
 *     --project demo-lk-fleet "node scripts/rules-test.mjs"
 *
 * Auth users are created through the Auth emulator. Profiles are bootstrapped
 * with the emulator's owner token (Authorization: Bearer owner bypasses rules)
 * — the same "create the first admin" step the README describes for production.
 * Every other read/write goes through the client SDK so the rules are exercised
 * exactly as the app would hit them.
 */
import { deleteApp, initializeApp } from 'firebase/app'
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth'
import {
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore'
import {
  connectStorageEmulator,
  deleteObject,
  getDownloadURL,
  getStorage,
  ref,
  uploadBytes,
} from 'firebase/storage'

const PROJECT = process.env.GCLOUD_PROJECT || 'demo-lk-fleet'
const HOST = '127.0.0.1'
const RUN = Date.now().toString(36)
const PASSWORD = 'Rules#12345'

// ------------------------------------------------------------------ reporting
let passed = 0
const failures = []
function ok(label) {
  passed += 1
  console.log(`  PASS  ${label}`)
}
function bad(label, detail) {
  failures.push(`${label} — ${detail}`)
  console.log(`  FAIL  ${label} — ${detail}`)
}
function isDenied(error) {
  return (
    error &&
    (error.code === 'permission-denied' ||
      error.code === 'storage/unauthorized' ||
      String(error.message || '').includes('permission'))
  )
}
async function allowed(label, fn) {
  try {
    await fn()
    ok(label)
  } catch (error) {
    bad(label, `expected allow, got ${error?.code || error?.message || error}`)
  }
}
async function denied(label, fn) {
  try {
    await fn()
    bad(label, 'expected deny, but the write/read was allowed')
  } catch (error) {
    if (isDenied(error)) ok(label)
    else bad(label, `expected permission-denied, got ${error?.code || error?.message || error}`)
  }
}

// ------------------------------------------------------------------ firebase
function makeClient(name) {
  const app = initializeApp(
    {
      apiKey: 'demo-api-key',
      authDomain: `${PROJECT}.firebaseapp.com`,
      projectId: PROJECT,
      storageBucket: `${PROJECT}.appspot.com`,
      appId: `1:1:web:${name}`,
    },
    `rules-${name}-${RUN}`,
  )
  const auth = getAuth(app)
  connectAuthEmulator(auth, `http://${HOST}:9099`, { disableWarnings: true })
  const db = getFirestore(app)
  connectFirestoreEmulator(db, HOST, 8080)
  const storage = getStorage(app)
  connectStorageEmulator(storage, HOST, 9199)
  return { app, auth, db, storage }
}

const admin = makeClient('admin')
const manager = makeClient('manager')
const driver = makeClient('driver')
const anon = makeClient('anon')

async function createAccount(client, email) {
  const cred = await createUserWithEmailAndPassword(client.auth, email, PASSWORD)
  return cred.user.uid
}

// -------------------------------------------------- owner-token REST bootstrap
const REST = `http://${HOST}:8080/v1/projects/${PROJECT}/databases/(default)/documents`

function toValue(value) {
  if (value === null || value === undefined) return { nullValue: null }
  if (typeof value === 'string') return { stringValue: value }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value }
  }
  if (typeof value === 'boolean') return { booleanValue: value }
  if (value instanceof Date) return { timestampValue: value.toISOString() }
  throw new Error(`unsupported owner value: ${String(value)}`)
}
function encodeFields(obj) {
  const fields = {}
  for (const [key, value] of Object.entries(obj)) fields[key] = toValue(value)
  return fields
}
async function ownerSet(path, fields) {
  const res = await fetch(`${REST}/${path}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: encodeFields(fields) }),
  })
  if (!res.ok) throw new Error(`owner seed ${path} failed: ${res.status} ${await res.text()}`)
}

// ---------------------------------------------------------------- test data
function logData(overrides = {}) {
  return {
    businessDate: '2026-12-10',
    vehicleId: 'KE0595',
    accountId: 'KE0595',
    status: 'received',
    vehicleRentLkr: 9500,
    odometerReading: 150000,
    previousOdometerReading: 149820,
    dayKm: 180,
    dayKmSource: 'odometer',
    petrolSpendLiters: 12,
    driverGrossIncomeLkr: 10800,
    fuelCostLkr: 4968,
    driverNetRemainLkr: -3668,
    rateSnapshot: {
      fuelEfficiencyKmPerLiter: 15,
      driverRatePerKmLkr: 60,
      fuelPricePerLiterLkr: 414,
    },
    notes: 'rules test',
    proofUrl: null,
    proofStoragePath: null,
    includeInAccountsLedger: true,
    linkedTransactionId: null,
    retiredTransactionId: null,
    source: 'app',
    importRef: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: 'unset',
    deletedAt: null,
    ...overrides,
  }
}

function txnData(overrides = {}) {
  return {
    businessDate: '2026-12-10',
    accountId: 'KE0595',
    type: 'income',
    category: 'KE0595 Income',
    amountLkr: 9500,
    netImpactLkr: 9500,
    notes: 'rent',
    proofUrl: null,
    proofStoragePath: null,
    includeInAccountsLedger: true,
    linkedVehicleLogId: null,
    source: 'app',
    importRef: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: 'unset',
    deletedAt: null,
    ...overrides,
  }
}

/** A driver's log + its linked rent transaction, written in one batch. */
function linkedPairBatch(client, logId, logOverrides = {}, txnOverrides = {}) {
  const txId = `${logId}_tx`
  const batch = writeBatch(client.db)
  batch.set(doc(client.db, 'vehicleLogs', logId), logData({ linkedTransactionId: txId, ...logOverrides }))
  batch.set(
    doc(client.db, 'transactions', txId),
    txnData({ linkedVehicleLogId: logId, ...txnOverrides }),
  )
  return { batch, txId }
}

// ============================================================================
async function main() {
  console.log(`Rules test run ${RUN} against ${PROJECT}`)

  // ---- identities -----------------------------------------------------------
  const adminUid = await createAccount(admin, `admin-${RUN}@lkfleet.test`)
  const managerUid = await createAccount(manager, `manager-${RUN}@lkfleet.test`)
  const driverUid = await createAccount(driver, `driver-${RUN}@lkfleet.test`)
  const otherDriverUid = await createAccount(anon, `driver2-${RUN}@lkfleet.test`)
  // anon is signed in as the second driver for seeding, then signed out below.
  await signOut(anon.auth)

  await ownerSet(`users/${adminUid}`, {
    email: `admin-${RUN}@lkfleet.test`,
    displayName: 'Admin',
    role: 'admin',
    vehicleId: null,
    isActive: true,
  })
  await ownerSet(`users/${managerUid}`, {
    email: `manager-${RUN}@lkfleet.test`,
    displayName: 'Manager',
    role: 'manager',
    vehicleId: null,
    isActive: true,
  })
  await ownerSet(`users/${driverUid}`, {
    email: `driver-${RUN}@lkfleet.test`,
    displayName: 'Driver',
    role: 'driver',
    vehicleId: 'KE0595',
    isActive: true,
  })
  await ownerSet(`users/${otherDriverUid}`, {
    email: `driver2-${RUN}@lkfleet.test`,
    displayName: 'Driver 2',
    role: 'driver',
    vehicleId: 'KE9999',
    isActive: true,
  })
  await ownerSet('accounts/KE0595', { name: 'KE0595', type: 'vehicle', isActive: true })
  await ownerSet('vehicles/KE0595', {
    plateNumber: 'KE0595',
    accountId: 'KE0595',
    driverName: 'Driver',
    isActive: true,
  })
  await ownerSet('vehicles/KE9999', {
    plateNumber: 'KE9999',
    accountId: 'KE9999',
    driverName: 'Other',
    isActive: true,
  })
  await ownerSet('settings/fleetRates', {
    fuelEfficiencyKmPerLiter: 15,
    driverRatePerKmLkr: 60,
    fuelPricePerLiterLkr: 414,
    effectiveFrom: '2026-11-12',
    updatedAt: new Date(),
    updatedBy: adminUid,
  })
  await ownerSet('transactions/seed_txn', {
    businessDate: '2026-11-26',
    accountId: 'LOAN',
    type: 'income',
    category: 'Other Income',
    amountLkr: 80000,
    netImpactLkr: 80000,
    includeInAccountsLedger: true,
    linkedVehicleLogId: null,
    source: 'import',
    notes: 'Director loan',
    createdBy: adminUid,
    deletedAt: null,
  })
  await ownerSet(`vehicleLogs/seed_own_${RUN}`, {
    businessDate: '2026-11-24',
    vehicleId: 'KE0595',
    accountId: 'KE0595',
    status: 'received',
    vehicleRentLkr: 9500,
    includeInAccountsLedger: true,
    linkedTransactionId: null,
    source: 'app',
    createdBy: driverUid,
    createdAt: new Date(),
    deletedAt: null,
  })
  await ownerSet(`vehicleLogs/seed_other_${RUN}`, {
    businessDate: '2026-11-24',
    vehicleId: 'KE9999',
    accountId: 'KE9999',
    status: 'received',
    vehicleRentLkr: 9500,
    includeInAccountsLedger: true,
    linkedTransactionId: null,
    source: 'app',
    createdBy: otherDriverUid,
    createdAt: new Date(),
    deletedAt: null,
  })
  await ownerSet(`vehicleLogs/seed_old_${RUN}`, {
    businessDate: '2026-11-20',
    vehicleId: 'KE0595',
    accountId: 'KE0595',
    status: 'received',
    vehicleRentLkr: 9500,
    includeInAccountsLedger: true,
    linkedTransactionId: null,
    source: 'app',
    createdBy: driverUid,
    createdAt: new Date(Date.now() - 13 * 3600 * 1000),
    deletedAt: null,
  })

  // ======================================================================
  console.log('\nUnauthenticated is denied everywhere')
  await denied('anon get accounts', () => getDoc(doc(anon.db, 'accounts', 'KE0595')))
  await denied('anon get settings/fleetRates', () =>
    getDoc(doc(anon.db, 'settings', 'fleetRates')),
  )
  await denied('anon get transactions', () =>
    getDoc(doc(anon.db, 'transactions', 'seed_txn')),
  )
  await denied('anon list vehicleLogs', () => getDocs(query(collection(anon.db, 'vehicleLogs'))))
  await denied('anon create vehicleLog', () =>
    setDoc(doc(anon.db, 'vehicleLogs', `anon_log_${RUN}`), logData({ createdBy: 'anon' })),
  )
  await denied('anon write accounts', () =>
    setDoc(doc(anon.db, 'accounts', 'HACK'), { name: 'HACK', type: 'cash', isActive: true }),
  )
  await denied('anon upload proof', () =>
    uploadBytes(ref(anon.storage, `proofs/${driverUid}/2026/12/anon.png`), new Uint8Array([1, 2, 3]), {
      contentType: 'image/png',
    }),
  )

  // ======================================================================
  console.log('\nDriver: reads are limited to their own vehicle logs, never money')
  await allowed('driver get own users profile', () =>
    getDoc(doc(driver.db, 'users', driverUid)),
  )
  await denied('driver get another user profile', () =>
    getDoc(doc(driver.db, 'users', managerUid)),
  )
  await denied('driver list users', () => getDocs(query(collection(driver.db, 'users'))))
  await allowed('driver read accounts', () => getDocs(query(collection(driver.db, 'accounts'))))
  await allowed('driver read vehicles', () => getDocs(query(collection(driver.db, 'vehicles'))))
  await allowed('driver read settings/fleetRates', () =>
    getDoc(doc(driver.db, 'settings', 'fleetRates')),
  )
  await denied('driver get a transaction', () =>
    getDoc(doc(driver.db, 'transactions', 'seed_txn')),
  )
  await denied('driver list transactions', () =>
    getDocs(query(collection(driver.db, 'transactions'))),
  )
  await allowed('driver get own vehicle log', () =>
    getDoc(doc(driver.db, 'vehicleLogs', `seed_own_${RUN}`)),
  )
  await denied('driver get another vehicle log', () =>
    getDoc(doc(driver.db, 'vehicleLogs', `seed_other_${RUN}`)),
  )
  await denied('driver list vehicleLogs without a vehicle filter', () =>
    getDocs(query(collection(driver.db, 'vehicleLogs'))),
  )
  await allowed('driver list own vehicle logs (filter vehicleId == KE0595)', () =>
    getDocs(query(collection(driver.db, 'vehicleLogs'), where('vehicleId', '==', 'KE0595'))),
  )
  await denied('driver list another vehicle logs', () =>
    getDocs(query(collection(driver.db, 'vehicleLogs'), where('vehicleId', '==', 'KE9999'))),
  )
  await denied('driver cannot change own role', () =>
    updateDoc(doc(driver.db, 'users', driverUid), { role: 'admin' }),
  )
  await denied('driver cannot write rates', () =>
    updateDoc(doc(driver.db, 'settings', 'fleetRates'), { fuelPricePerLiterLkr: 1 }),
  )
  await denied('driver cannot create accounts', () =>
    setDoc(doc(driver.db, 'accounts', `HACK_${RUN}`), { name: 'HACK', type: 'cash', isActive: true }),
  )

  // ======================================================================
  console.log('\nDriver: creates the own-vehicle log + linked rent income in one batch')
  const driverLogId = `rules_driver_log_${RUN}`
  const driverLogPair = linkedPairBatch(
    driver,
    driverLogId,
    { createdBy: driverUid },
    { createdBy: driverUid },
  )
  await allowed('driver create own log + linked rent income (batch)', () =>
    driverLogPair.batch.commit(),
  )
  const txId = driverLogPair.txId

  await denied('driver create log for another vehicle', async () => {
    const pair = linkedPairBatch(
      driver,
      `other_vehicle_log_${RUN}`,
      { vehicleId: 'KE9999', accountId: 'KE9999', createdBy: driverUid },
      { createdBy: driverUid },
    )
    await pair.batch.commit()
  })
  await denied('driver create log claiming another creator', () =>
    setDoc(
      doc(driver.db, 'vehicleLogs', `forged_creator_${RUN}`),
      logData({ vehicleRentLkr: 0, createdBy: managerUid }),
    ),
  )
  await denied('driver create log with source import', () =>
    setDoc(
      doc(driver.db, 'vehicleLogs', `forged_source_${RUN}`),
      logData({ vehicleRentLkr: 0, createdBy: driverUid, source: 'import' }),
    ),
  )
  await denied('driver create log with an invalid status', () =>
    setDoc(
      doc(driver.db, 'vehicleLogs', `bad_status_${RUN}`),
      logData({ vehicleRentLkr: 0, createdBy: driverUid, status: 'holiday' }),
    ),
  )
  await denied('driver create log with includeInAccountsLedger false', () =>
    setDoc(
      doc(driver.db, 'vehicleLogs', `no_ledger_${RUN}`),
      logData({ vehicleRentLkr: 0, createdBy: driverUid, includeInAccountsLedger: false }),
    ),
  )
  await denied('driver create log with vehicleRentLkr > 0 and linkedTransactionId null', () =>
    setDoc(
      doc(driver.db, 'vehicleLogs', `unpaired_null_${RUN}`),
      logData({ vehicleRentLkr: 5000, createdBy: driverUid, linkedTransactionId: null }),
    ),
  )
  await denied('driver create log with vehicleRentLkr > 0 without committing paired txn', () =>
    setDoc(
      doc(driver.db, 'vehicleLogs', `unpaired_missing_tx_${RUN}`),
      logData({
        vehicleRentLkr: 5000,
        createdBy: driverUid,
        linkedTransactionId: `unpaired_missing_tx_${RUN}_tx`,
      }),
    ),
  )
  await denied('driver create a free-standing income transaction', () =>
    setDoc(
      doc(driver.db, 'transactions', `loose_txn_${RUN}`),
      txnData({ createdBy: driverUid }),
    ),
  )
  await denied('driver txn amount must equal the log rent', async () => {
    const pair = linkedPairBatch(
      driver,
      `wrong_amount_log_${RUN}`,
      { createdBy: driverUid },
      { createdBy: driverUid, amountLkr: 999999, netImpactLkr: 999999 },
    )
    await pair.batch.commit()
  })
  await denied('driver txn account must equal the log account', async () => {
    const pair = linkedPairBatch(
      driver,
      `wrong_account_log_${RUN}`,
      { createdBy: driverUid },
      { createdBy: driverUid, accountId: 'LOAN' },
    )
    await pair.batch.commit()
  })
  await denied('driver txn cannot be an expense', async () => {
    const pair = linkedPairBatch(
      driver,
      `expense_txn_log_${RUN}`,
      { createdBy: driverUid },
      { createdBy: driverUid, type: 'expense', netImpactLkr: -9500 },
    )
    await pair.batch.commit()
  })

  await allowed('driver edit own log within the 12h window', () =>
    updateDoc(doc(driver.db, 'vehicleLogs', driverLogId), { notes: 'edited by driver' }),
  )
  await allowed('driver edit own log + linked rent in one batch (rent 9500 -> 10000)', async () => {
    const batch = writeBatch(driver.db)
    batch.update(doc(driver.db, 'vehicleLogs', driverLogId), { vehicleRentLkr: 10000 })
    batch.update(doc(driver.db, 'transactions', txId), {
      amountLkr: 10000,
      netImpactLkr: 10000,
    })
    await batch.commit()
  })
  await denied('driver cannot soft-delete the linked txn while the log still links it', () =>
    updateDoc(doc(driver.db, 'transactions', txId), { deletedAt: new Date() }),
  )
  await denied('driver cannot soft-delete the linked txn and also change its amount', async () => {
    const batch = writeBatch(driver.db)
    batch.update(doc(driver.db, 'vehicleLogs', driverLogId), {
      vehicleRentLkr: 0,
      linkedTransactionId: null,
    })
    batch.update(doc(driver.db, 'transactions', txId), {
      deletedAt: new Date(),
      amountLkr: 123,
      netImpactLkr: 123,
    })
    await batch.commit()
  })
  await denied('driver cannot drop rent to 0 and unlink without retiring linked txn', () =>
    updateDoc(doc(driver.db, 'vehicleLogs', driverLogId), {
      vehicleRentLkr: 0,
      linkedTransactionId: null,
      retiredTransactionId: txId,
    }),
  )
  await denied('driver cannot forge future createdAt on log create', async () => {
    const pair = linkedPairBatch(
      driver,
      `future_created_log_${RUN}`,
      { createdBy: driverUid, createdAt: new Date(Date.now() + 86_400_000) },
      { createdBy: driverUid },
    )
    await pair.batch.commit()
  })
  await denied('driver cannot forge future createdAt on paired txn create', async () => {
    const pair = linkedPairBatch(
      driver,
      `future_created_txn_${RUN}`,
      { createdBy: driverUid },
      { createdBy: driverUid, createdAt: new Date(Date.now() + 86_400_000) },
    )
    await pair.batch.commit()
  })
  await denied('driver cannot create paired txn with mismatched businessDate', async () => {
    const pair = linkedPairBatch(
      driver,
      `mismatch_date_txn_${RUN}`,
      { createdBy: driverUid, businessDate: '2026-12-10' },
      { createdBy: driverUid, businessDate: '2026-12-11' },
    )
    await pair.batch.commit()
  })
  await denied('driver cannot bump createdAt on log update', () =>
    updateDoc(doc(driver.db, 'vehicleLogs', driverLogId), {
      createdAt: new Date(Date.now() + 3_600_000),
    }),
  )
  await denied('driver cannot bump createdAt on paired txn update', async () => {
    const batch = writeBatch(driver.db)
    batch.update(doc(driver.db, 'vehicleLogs', driverLogId), { notes: 'bump attempt' })
    batch.update(doc(driver.db, 'transactions', txId), {
      createdAt: new Date(Date.now() + 3_600_000),
    })
    await batch.commit()
  })
  await denied('driver cannot change accountId on log update', () =>
    updateDoc(doc(driver.db, 'vehicleLogs', driverLogId), { accountId: 'LOAN' }),
  )
  await denied('driver cannot update paired txn with mismatched businessDate', async () => {
    const batch = writeBatch(driver.db)
    batch.update(doc(driver.db, 'vehicleLogs', driverLogId), { notes: 'date mismatch' })
    batch.update(doc(driver.db, 'transactions', txId), { businessDate: '2026-12-11' })
    await batch.commit()
  })
  await denied('driver cannot resurrect a soft-deleted log', async () => {
    const deletedLogId = `deleted_own_${RUN}`
    await ownerSet(`vehicleLogs/${deletedLogId}`, {
      businessDate: '2026-12-09',
      vehicleId: 'KE0595',
      accountId: 'KE0595',
      status: 'received',
      vehicleRentLkr: 0,
      includeInAccountsLedger: true,
      linkedTransactionId: null,
      retiredTransactionId: null,
      source: 'app',
      createdBy: driverUid,
      createdAt: new Date(),
      deletedAt: new Date(),
    })
    await updateDoc(doc(driver.db, 'vehicleLogs', deletedLogId), {
      deletedAt: null,
      notes: 'resurrected',
    })
  })
  await allowed('driver turns rent off: own log unlinked + linked txn retired in one batch', async () => {
    const batch = writeBatch(driver.db)
    batch.update(doc(driver.db, 'vehicleLogs', driverLogId), {
      vehicleRentLkr: 0,
      linkedTransactionId: null,
      retiredTransactionId: txId,
    })
    batch.update(doc(driver.db, 'transactions', txId), {
      deletedAt: new Date(),
      updatedAt: new Date(),
    })
    await batch.commit()
  })
  await allowed('driver turns rent back on within 12h: resurrects linked txn via update', async () => {
    const batch = writeBatch(driver.db)
    batch.update(doc(driver.db, 'vehicleLogs', driverLogId), {
      vehicleRentLkr: 8500,
      linkedTransactionId: txId,
      retiredTransactionId: null,
    })
    batch.update(doc(driver.db, 'transactions', txId), {
      amountLkr: 8500,
      netImpactLkr: 8500,
      deletedAt: null,
      updatedAt: new Date(),
    })
    await batch.commit()
  })
  await allowed('driver writes vehicleLogs audit entry for own action', () =>
    setDoc(doc(driver.db, 'auditLogs', `audit_drv_${RUN}`), {
      actorUid: driverUid,
      action: 'vehicleLog.create',
      collection: 'vehicleLogs',
      docId: driverLogId,
      before: null,
      after: null,
      at: new Date(),
    }),
  )
  await denied('driver cannot write audit entry for another collection', () =>
    setDoc(doc(driver.db, 'auditLogs', `audit_drv_bad_col_${RUN}`), {
      actorUid: driverUid,
      action: 'vehicleLog.create',
      collection: 'transactions',
      docId: txId,
      before: null,
      after: null,
      at: new Date(),
    }),
  )
  await denied('driver cannot write audit entry with disallowed action', () =>
    setDoc(doc(driver.db, 'auditLogs', `audit_drv_bad_act_${RUN}`), {
      actorUid: driverUid,
      action: 'vehicleLog.delete',
      collection: 'vehicleLogs',
      docId: driverLogId,
      before: null,
      after: null,
      at: new Date(),
    }),
  )
  await denied('driver edit own log outside the 12h window', () =>
    updateDoc(doc(driver.db, 'vehicleLogs', `seed_old_${RUN}`), { notes: 'too late' }),
  )
  await denied('driver cannot move a log to another vehicle', () =>
    updateDoc(doc(driver.db, 'vehicleLogs', driverLogId), { vehicleId: 'KE9999' }),
  )
  await denied('driver cannot change createdBy', () =>
    updateDoc(doc(driver.db, 'vehicleLogs', driverLogId), { createdBy: managerUid }),
  )
  await denied('driver cannot change source', () =>
    updateDoc(doc(driver.db, 'vehicleLogs', driverLogId), { source: 'import' }),
  )
  await denied('driver cannot soft-delete own log', () =>
    updateDoc(doc(driver.db, 'vehicleLogs', driverLogId), { deletedAt: new Date() }),
  )
  await denied('driver cannot hard-delete own log', () =>
    deleteDoc(doc(driver.db, 'vehicleLogs', driverLogId)),
  )
  await denied('driver cannot delete the linked transaction', () =>
    deleteDoc(doc(driver.db, 'transactions', txId)),
  )
  await denied('driver cannot edit a manager-created log on their vehicle', async () => {
    await ownerSet(`vehicleLogs/manager_made_${RUN}`, {
      businessDate: '2026-12-11',
      vehicleId: 'KE0595',
      accountId: 'KE0595',
      status: 'received',
      vehicleRentLkr: 9500,
      includeInAccountsLedger: true,
      linkedTransactionId: null,
      source: 'app',
      createdBy: managerUid,
      createdAt: new Date(),
      deletedAt: null,
    })
    await updateDoc(doc(driver.db, 'vehicleLogs', `manager_made_${RUN}`), { notes: 'nope' })
  })

  // ======================================================================
  console.log('\nManager: operates logs and transactions, cannot change settings/users')
  await allowed('manager get transactions', () =>
    getDoc(doc(manager.db, 'transactions', 'seed_txn')),
  )
  await allowed('manager list transactions', () =>
    getDocs(query(collection(manager.db, 'transactions'))),
  )
  const managerLogId = `rules_manager_log_${RUN}`
  const managerPair = linkedPairBatch(
    manager,
    managerLogId,
    { vehicleId: 'KE9999', accountId: 'KE9999', createdBy: managerUid },
    { accountId: 'KE9999', createdBy: managerUid },
  )
  await allowed('manager create log + linked income (batch)', () => managerPair.batch.commit())
  await allowed('manager soft-delete a log', () =>
    updateDoc(doc(manager.db, 'vehicleLogs', managerLogId), { deletedAt: new Date() }),
  )
  await denied('manager cannot write rates', () =>
    updateDoc(doc(manager.db, 'settings', 'fleetRates'), { fuelPricePerLiterLkr: 1 }),
  )
  await denied('manager cannot write rate history', () =>
    setDoc(doc(manager.db, 'settings', 'fleetRates', 'rateHistory', 'h1'), { fuelPricePerLiterLkr: 1 }),
  )
  await denied('manager cannot change roles', () =>
    updateDoc(doc(manager.db, 'users', driverUid), { role: 'manager' }),
  )
  await denied('manager cannot read import batches', () =>
    getDocs(query(collection(manager.db, 'importBatches'))),
  )
  await denied('manager cannot hard-delete a log', () =>
    deleteDoc(doc(manager.db, 'vehicleLogs', managerLogId)),
  )
  await denied('manager cannot create accounts', () =>
    setDoc(doc(manager.db, 'accounts', `MACC_${RUN}`), { name: 'MACC', type: 'cash', isActive: true }),
  )
  await denied('manager cannot update vehicles', () =>
    updateDoc(doc(manager.db, 'vehicles', 'KE0595'), { driverName: 'Changed' }),
  )
  await allowed('manager appends own audit entry', () =>
    setDoc(doc(manager.db, 'auditLogs', `audit_mgr_${RUN}`), {
      actorUid: managerUid,
      action: 'test',
      collection: 'vehicleLogs',
      docId: managerLogId,
      before: null,
      after: null,
      at: new Date(),
    }),
  )
  await denied('manager cannot append an audit entry as someone else', () =>
    setDoc(doc(manager.db, 'auditLogs', `audit_forged_${RUN}`), {
      actorUid: adminUid,
      action: 'test',
      collection: 'vehicleLogs',
      docId: managerLogId,
      before: null,
      after: null,
      at: new Date(),
    }),
  )

  console.log('\nInvalid shapes are rejected even for managers')
  const badTxns = [
    ['amount 0', { amountLkr: 0, netImpactLkr: 0 }],
    ['amount negative', { amountLkr: -50, netImpactLkr: 50, type: 'income' }],
    ['bad businessDate format', { businessDate: '10/12/2026' }],
    ['bad businessDate value', { businessDate: '2026-13-45' }],
    ['wrong netImpact for income', { netImpactLkr: -9500 }],
    ['expense with positive netImpact', { type: 'expense', netImpactLkr: 9500 }],
    ['bad type enum', { type: 'transfer' }],
    ['empty category', { category: '' }],
    ['import source with driver creator', { source: 'other' }],
  ]
  for (const [label, overrides] of badTxns) {
    await denied(`manager create txn rejected — ${label}`, () =>
      setDoc(
        doc(manager.db, 'transactions', `bad_txn_${RUN}_${label.replace(/\W+/g, '_')}`),
        txnData({ createdBy: managerUid, ...overrides }),
      ),
    )
  }
  const badLogs = [
    ['bad status enum', { status: 'holiday' }],
    ['negative rent', { vehicleRentLkr: -1 }],
    ['string rent', { vehicleRentLkr: '9500' }],
    ['bad businessDate', { businessDate: '24-11-2026' }],
    ['source not app/import', { source: 'sheet' }],
    ['deletedAt set on create', { deletedAt: new Date() }],
  ]
  for (const [label, overrides] of badLogs) {
    await denied(`manager create log rejected — ${label}`, () =>
      setDoc(
        doc(manager.db, 'vehicleLogs', `bad_log_${RUN}_${label.replace(/\W+/g, '_')}`),
        logData({ createdBy: managerUid, ...overrides }),
      ),
    )
  }

  // ======================================================================
  console.log('\nAdmin: full access')
  await allowed('admin writes rates', () =>
    setDoc(doc(admin.db, 'settings', 'fleetRates'), {
      fuelEfficiencyKmPerLiter: 15,
      driverRatePerKmLkr: 60,
      fuelPricePerLiterLkr: 420,
      effectiveFrom: '2026-12-01',
      updatedAt: new Date(),
      updatedBy: adminUid,
    }),
  )
  await allowed('admin writes rate history', () =>
    setDoc(doc(admin.db, 'settings', 'fleetRates', 'rateHistory', `h_${RUN}`), {
      fuelEfficiencyKmPerLiter: 15,
      driverRatePerKmLkr: 60,
      fuelPricePerLiterLkr: 420,
      effectiveFrom: '2026-12-01',
      changedAt: new Date(),
      changedBy: adminUid,
    }),
  )
  await allowed('admin updates a user role', () =>
    updateDoc(doc(admin.db, 'users', otherDriverUid), { role: 'driver', isActive: false }),
  )
  await allowed('admin creates an account', () =>
    setDoc(doc(admin.db, 'accounts', `INV_${RUN}`), {
      name: 'INV',
      type: 'investment',
      isActive: true,
    }),
  )
  await allowed('admin lists users', () => getDocs(query(collection(admin.db, 'users'))))
  await allowed('admin writes an import batch', () =>
    setDoc(doc(admin.db, 'importBatches', `batch_${RUN}`), {
      fileName: 'LK-fleet-sample.xlsx',
      status: 'committed',
      counts: { created: 1, updated: 0, skipped: 0, errors: 0 },
    }),
  )
  await allowed('admin reads import batches', () =>
    getDocs(query(collection(admin.db, 'importBatches'))),
  )
  await allowed('admin reads audit logs', () =>
    getDocs(query(collection(admin.db, 'auditLogs'))),
  )
  await allowed('admin writes settings/preferences', () =>
    setDoc(doc(admin.db, 'settings', 'preferences'), {
      defaultLanguage: 'si',
      updatedAt: new Date(),
      updatedBy: adminUid,
    }),
  )
  await allowed('driver reads settings/preferences', () =>
    getDoc(doc(driver.db, 'settings', 'preferences')),
  )
  await denied('driver cannot write settings/preferences', () =>
    setDoc(doc(driver.db, 'settings', 'preferences'), {
      defaultLanguage: 'en',
      updatedAt: new Date(),
      updatedBy: driverUid,
    }),
  )
  await denied('manager cannot write settings/preferences', () =>
    setDoc(doc(manager.db, 'settings', 'preferences'), {
      defaultLanguage: 'en',
      updatedAt: new Date(),
      updatedBy: managerUid,
    }),
  )
  await allowed('admin hard-deletes a vehicle log', () =>
    deleteDoc(doc(admin.db, 'vehicleLogs', `seed_other_${RUN}`)),
  )

  console.log('\nDeactivated user: denied everywhere except own profile get')
  await signInWithEmailAndPassword(anon.auth, `driver2-${RUN}@lkfleet.test`, PASSWORD)
  await allowed('deactivated user can still read own users profile', () =>
    getDoc(doc(anon.db, 'users', otherDriverUid)),
  )
  await denied('deactivated user cannot read accounts', () =>
    getDocs(query(collection(anon.db, 'accounts'))),
  )
  await denied('deactivated user cannot read settings/preferences', () =>
    getDoc(doc(anon.db, 'settings', 'preferences')),
  )
  await denied('deactivated user cannot list own vehicle logs', () =>
    getDocs(query(collection(anon.db, 'vehicleLogs'), where('vehicleId', '==', 'KE9999'))),
  )
  await denied('deactivated user cannot create vehicleLog', () =>
    setDoc(
      doc(anon.db, 'vehicleLogs', `deactivated_log_${RUN}`),
      logData({ vehicleId: 'KE9999', accountId: 'KE9999', vehicleRentLkr: 0, createdBy: otherDriverUid }),
    ),
  )
  await denied('deactivated user cannot write auditLogs', () =>
    setDoc(doc(anon.db, 'auditLogs', `deactivated_audit_${RUN}`), {
      actorUid: otherDriverUid,
      action: 'vehicleLog.create',
      collection: 'vehicleLogs',
      docId: `deactivated_log_${RUN}`,
      before: null,
      after: null,
      at: new Date(),
    }),
  )
  await signOut(anon.auth)

  // ======================================================================
  console.log('\nStorage: proof files')
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])
  const ownPath = `proofs/${driverUid}/2026/12/${RUN}.png`
  await allowed('driver uploads own PNG proof', () =>
    uploadBytes(ref(driver.storage, ownPath), png, { contentType: 'image/png' }),
  )
  await allowed('driver uploads own PDF proof', () =>
    uploadBytes(ref(driver.storage, `proofs/${driverUid}/2026/12/${RUN}.pdf`), new Uint8Array([37, 80, 68, 70]), {
      contentType: 'application/pdf',
    }),
  )
  await denied('driver cannot upload into another user folder', () =>
    uploadBytes(ref(driver.storage, `proofs/${managerUid}/2026/12/${RUN}.png`), png, {
      contentType: 'image/png',
    }),
  )
  await denied('driver cannot upload a text file', () =>
    uploadBytes(ref(driver.storage, `proofs/${driverUid}/2026/12/${RUN}.txt`), new Uint8Array([65]), {
      contentType: 'text/plain',
    }),
  )
  await denied('driver cannot write outside proofs/', () =>
    uploadBytes(ref(driver.storage, `misc/${RUN}.png`), png, { contentType: 'image/png' }),
  )
  await allowed('manager can download the driver proof', async () => {
    const url = await getDownloadURL(ref(manager.storage, ownPath))
    const token = await manager.auth.currentUser.getIdToken()
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    if (res.status !== 200) throw new Error(`download failed: ${res.status} ${await res.text()}`)
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.length !== png.length) throw new Error(`unexpected proof size ${bytes.length}`)
  })
  await allowed('driver deletes own proof', () =>
    deleteObject(ref(driver.storage, ownPath)),
  )

  // ------------------------------------------------------------------ summary
  console.log(`\n${passed} passed, ${failures.length} failed`)
  if (failures.length > 0) {
    console.log('\nFailures:')
    for (const failure of failures) console.log(`  - ${failure}`)
  }
  for (const client of [admin, manager, driver, anon]) {
    try {
      await deleteApp(client.app)
    } catch {
      // app already deleted
    }
  }
  process.exit(failures.length > 0 ? 1 : 0)
}

main().catch((error) => {
  console.error('rules-test crashed:', error)
  process.exit(1)
})
