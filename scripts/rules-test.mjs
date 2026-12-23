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

function loanData(overrides = {}) {
  return {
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
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: 'unset',
    deletedAt: null,
    ...overrides,
  }
}

function driverEntryData(overrides = {}) {
  return {
    vehicleId: 'KE0595',
    kind: 'deposit_received',
    amountLkr: 10000,
    businessDate: '2026-12-19',
    accountId: 'KE0595',
    appliedTo: null,
    notes: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: 'unset',
    deletedAt: null,
    ...overrides,
  }
}

function driverProfileData(overrides = {}) {
  return {
    name: 'Nimal Perera',
    phone: '0771234567',
    notes: '',
    securityDepositTargetLkr: 40000,
    isActive: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: 'unset',
    deletedAt: null,
    ...overrides,
  }
}

function categoryData(overrides = {}) {
  return {
    name: 'Parking',
    normalizedName: 'parking',
    kind: 'expense',
    isRepaymentCategory: false,
    status: 'active',
    isActive: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: 'unset',
    deletedAt: null,
    ...overrides,
  }
}

function reminderData(overrides = {}) {
  return {
    type: 'insurance',
    title: 'Insurance renewal',
    vehicleId: 'KE0595',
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
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: 'unset',
    deletedAt: null,
    ...overrides,
  }
}

function dataCheckData(overrides = {}) {
  return {
    kind: 'warning',
    warningId: 'rent-zero:log1',
    month: null,
    sheetIncomeLkr: null,
    sheetExpensesLkr: null,
    appIncomeLkr: null,
    appExpensesLkr: null,
    checkedDate: null,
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
  // Phase 11: the driver phone on the vehicle is admin-written only.
  await denied('driver cannot set own vehicle driverPhone', () =>
    updateDoc(doc(driver.db, 'vehicles', 'KE0595'), { driverPhone: '0771234567' }),
  )
  await denied('driver cannot create a vehicle', () =>
    setDoc(doc(driver.db, 'vehicles', `HACK_${RUN}`), {
      plateNumber: 'HACK',
      accountId: 'KE0595',
      driverName: 'Hack',
      driverPhone: '0771234567',
      isActive: true,
    }),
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

  await denied('driver rent txn cannot carry loanId (loan proceeds)', async () => {
    const pair = linkedPairBatch(
      driver,
      `loanid_txn_log_${RUN}`,
      { createdBy: driverUid },
      { createdBy: driverUid, loanId: 'some-loan' },
    )
    await pair.batch.commit()
  })
  await denied('driver rent txn cannot set driverPaid/cash funding fields', async () => {
    const pair = linkedPairBatch(
      driver,
      `funding_txn_log_${RUN}`,
      { createdBy: driverUid },
      { createdBy: driverUid, cashImpactLkr: 0, driverPaidLkr: 9500 },
    )
    await pair.batch.commit()
  })

  await denied('driver create log with a rent offset (manager only)', async () => {
    const pair = linkedPairBatch(
      driver,
      `offset_log_${RUN}`,
      { createdBy: driverUid, rentCashReceivedLkr: 0, rentOffsetLkr: 9500 },
      { createdBy: driverUid, cashImpactLkr: 0 },
    )
    await pair.batch.commit()
  })
  await denied('driver rent txn cash must match the log cash part', async () => {
    const pair = linkedPairBatch(
      driver,
      `cash_mismatch_log_${RUN}`,
      { createdBy: driverUid, status: 'pending', rentCashReceivedLkr: 0, rentOffsetLkr: 0 },
      { createdBy: driverUid, cashImpactLkr: 9500 },
    )
    await pair.batch.commit()
  })
  await allowed('driver create pending log + rent txn with cash impact 0', async () => {
    const pair = linkedPairBatch(
      driver,
      `pending_log_${RUN}`,
      { createdBy: driverUid, status: 'pending', rentCashReceivedLkr: 0, rentOffsetLkr: 0 },
      { createdBy: driverUid, cashImpactLkr: 0 },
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
  // Phase 11: managers read the driver phone (WhatsApp reminder) but the
  // vehicle document itself stays admin-written.
  await allowed('manager reads vehicles (driver phone for WhatsApp)', () =>
    getDoc(doc(manager.db, 'vehicles', 'KE0595')),
  )
  await denied('manager cannot set vehicle driverPhone', () =>
    updateDoc(doc(manager.db, 'vehicles', 'KE0595'), { driverPhone: '0771234567' }),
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
  // Phase 7: repayment expense with a principal/interest split, and one
  // with the interest still unknown (null/null), are both valid shapes.
  await allowed('manager create repayment expense with principal/interest split', () =>
    setDoc(
      doc(manager.db, 'transactions', `repayment_split_${RUN}`),
      txnData({
        createdBy: managerUid,
        type: 'expense',
        category: 'Finance Lolc',
        amountLkr: 45000,
        netImpactLkr: -45000,
        principalLkr: 35000,
        interestLkr: 10000,
      }),
    ),
  )
  await allowed('manager create repayment expense with unknown interest (null split)', () =>
    setDoc(
      doc(manager.db, 'transactions', `repayment_unknown_${RUN}`),
      txnData({
        createdBy: managerUid,
        type: 'expense',
        category: 'Loan (BOC)',
        amountLkr: 45000,
        netImpactLkr: -45000,
        principalLkr: null,
        interestLkr: null,
      }),
    ),
  )
  await allowed('manager read repayment categories setting', () =>
    getDoc(doc(manager.db, 'settings', 'repaymentCategories')),
  )
  await denied('manager cannot write repayment categories setting', () =>
    setDoc(doc(manager.db, 'settings', 'repaymentCategories'), {
      categories: ['Fuel'],
      updatedBy: managerUid,
    }),
  )
  await denied('driver cannot write repayment categories setting', () =>
    setDoc(doc(driver.db, 'settings', 'repaymentCategories'), {
      categories: ['Fuel'],
      updatedBy: driverUid,
    }),
  )

  // Phase 8: loans are admin/manager only; drivers never see them.
  const loanId = `loan_${RUN}`
  await allowed('manager create loan', () =>
    setDoc(doc(manager.db, 'loans', loanId), loanData({ createdBy: managerUid })),
  )
  await allowed('manager get loan', () => getDoc(doc(manager.db, 'loans', loanId)))
  await allowed('manager list loans', () => getDocs(query(collection(manager.db, 'loans'))))
  await allowed('manager update loan', () =>
    updateDoc(doc(manager.db, 'loans', loanId), { monthlyInstallmentLkr: 46000 }),
  )
  await allowed('manager create repayment linked to a loan', () =>
    setDoc(
      doc(manager.db, 'transactions', `repayment_linked_${RUN}`),
      txnData({
        createdBy: managerUid,
        type: 'expense',
        category: 'Finance Lolc',
        amountLkr: 45000,
        netImpactLkr: -45000,
        principalLkr: 35000,
        interestLkr: 10000,
        loanId,
      }),
    ),
  )
  await allowed('manager create loan-proceeds income (income with loanId)', () =>
    setDoc(
      doc(manager.db, 'transactions', `loan_proceeds_${RUN}`),
      txnData({
        createdBy: managerUid,
        type: 'income',
        category: 'Other Income',
        amountLkr: 70000,
        netImpactLkr: 70000,
        loanId,
        cashImpactLkr: 70000,
      }),
    ),
  )
  await allowed('manager create driver-paid repair (cash impact 0)', () =>
    setDoc(
      doc(manager.db, 'transactions', `driver_paid_repair_${RUN}`),
      txnData({
        createdBy: managerUid,
        type: 'expense',
        category: 'Maintenance',
        amountLkr: 10000,
        netImpactLkr: -10000,
        cashImpactLkr: 0,
        driverPaidLkr: 10000,
      }),
    ),
  )
  await allowed('manager create split-funded repair (driver 10k + loan 70k = 80k)', () =>
    setDoc(
      doc(manager.db, 'transactions', `split_repair_${RUN}`),
      txnData({
        createdBy: managerUid,
        type: 'expense',
        category: 'Maintenance',
        amountLkr: 80000,
        netImpactLkr: -80000,
        cashImpactLkr: 0,
        driverPaidLkr: 10000,
        loanFundedLkr: 70000,
        fundedByLoanId: loanId,
      }),
    ),
  )
  await allowed('manager create log settled by rent offset + linked txn cash 0', async () => {
    const pair = linkedPairBatch(
      manager,
      `manager_offset_log_${RUN}`,
      { createdBy: managerUid, rentCashReceivedLkr: 0, rentOffsetLkr: 9500 },
      { createdBy: managerUid, cashImpactLkr: 0 },
    )
    await pair.batch.commit()
  })
  await allowed('manager create log with split settlement (cash + offset + receivable)', async () => {
    const pair = linkedPairBatch(
      manager,
      `manager_split_log_${RUN}`,
      { createdBy: managerUid, status: 'pending', rentCashReceivedLkr: 2000, rentOffsetLkr: 3000 },
      { createdBy: managerUid, cashImpactLkr: 2000 },
    )
    await pair.batch.commit()
  })

  await allowed('manager link an old repayment to a loan (loanId only update)', () =>
    updateDoc(doc(manager.db, 'transactions', `repayment_unknown_${RUN}`), { loanId }),
  )
  // Phase 4: flexible / one-time loans store null installment fields.
  await allowed('manager create flexible no-interest loan', () =>
    setDoc(doc(manager.db, 'loans', `flex_loan_${RUN}`), loanData({
      createdBy: managerUid, repaymentType: 'flexible', interestType: 'none',
      monthlyInstallmentLkr: null, dueDayOfMonth: null, termMonths: null,
    })),
  )
  await allowed('manager create one-time loan', () =>
    setDoc(doc(manager.db, 'loans', `once_loan_${RUN}`), loanData({
      createdBy: managerUid, repaymentType: 'one_time', interestType: 'per_payment',
      monthlyInstallmentLkr: null, dueDayOfMonth: null, termMonths: null,
    })),
  )
  await denied('flexible loan with an installment is denied', () =>
    setDoc(doc(manager.db, 'loans', `bad_flex_${RUN}`), loanData({
      createdBy: managerUid, repaymentType: 'flexible', interestType: 'none',
      dueDayOfMonth: null, termMonths: null,
    })),
  )
  await denied('fixed loan without due day is denied', () =>
    setDoc(doc(manager.db, 'loans', `bad_fixed_${RUN}`), loanData({
      createdBy: managerUid, repaymentType: 'fixed', interestType: 'per_payment',
      dueDayOfMonth: null,
    })),
  )
  await denied('unknown repaymentType is denied', () =>
    setDoc(doc(manager.db, 'loans', `bad_type_${RUN}`), loanData({
      createdBy: managerUid, repaymentType: 'weekly', interestType: 'none',
      monthlyInstallmentLkr: null, dueDayOfMonth: null, termMonths: null,
    })),
  )
  await denied('manager cannot hard-delete a loan', () =>
    deleteDoc(doc(manager.db, 'loans', loanId)),
  )
  await allowed('manager soft-delete a loan', () =>
    updateDoc(doc(manager.db, 'loans', loanId), { deletedAt: new Date() }),
  )
  await denied('driver get a loan', () => getDoc(doc(driver.db, 'loans', loanId)))
  await denied('driver list loans', () => getDocs(query(collection(driver.db, 'loans'))))
  await denied('driver create a loan', () =>
    setDoc(doc(driver.db, 'loans', `driver_loan_${RUN}`), loanData({ createdBy: driverUid })),
  )
  await denied('driver update a loan', () =>
    updateDoc(doc(driver.db, 'loans', loanId), { name: 'Hacked' }),
  )
  await denied('anon get a loan', () => getDoc(doc(anon.db, 'loans', loanId)))

  // Phase 3: driver account entries are admin/manager only.
  const entryId = `driver_entry_${RUN}`
  await allowed('manager create deposit entry', () =>
    setDoc(doc(manager.db, 'driverAccountEntries', entryId), driverEntryData({ createdBy: managerUid })),
  )
  await allowed('manager get driver entry', () =>
    getDoc(doc(manager.db, 'driverAccountEntries', entryId)),
  )
  await allowed('manager list driver entries', () =>
    getDocs(query(collection(manager.db, 'driverAccountEntries'))),
  )
  await allowed('manager create deposit applied to arrears', () =>
    setDoc(
      doc(manager.db, 'driverAccountEntries', `applied_${RUN}`),
      driverEntryData({
        createdBy: managerUid,
        kind: 'deposit_applied',
        amountLkr: 3000,
        accountId: null,
        appliedTo: { kind: 'arrears', refId: `seed_own_${RUN}` },
      }),
    ),
  )
  await allowed('manager soft-delete driver entry', () =>
    updateDoc(doc(manager.db, 'driverAccountEntries', entryId), { deletedAt: new Date() }),
  )
  await denied('manager cash entry without accountId', () =>
    setDoc(
      doc(manager.db, 'driverAccountEntries', `bad_cash_${RUN}`),
      driverEntryData({ createdBy: managerUid, kind: 'cash_settlement', accountId: null }),
    ),
  )
  await denied('manager deposit_applied without appliedTo', () =>
    setDoc(
      doc(manager.db, 'driverAccountEntries', `bad_applied_${RUN}`),
      driverEntryData({ createdBy: managerUid, kind: 'deposit_applied', accountId: null }),
    ),
  )
  await denied('manager entry with unknown kind', () =>
    setDoc(
      doc(manager.db, 'driverAccountEntries', `bad_kind_${RUN}`),
      driverEntryData({ createdBy: managerUid, kind: 'opening_balance' }),
    ),
  )
  await denied('manager entry with zero amount', () =>
    setDoc(
      doc(manager.db, 'driverAccountEntries', `bad_amount_${RUN}`),
      driverEntryData({ createdBy: managerUid, amountLkr: 0 }),
    ),
  )
  await denied('driver get a driver entry', () =>
    getDoc(doc(driver.db, 'driverAccountEntries', entryId)),
  )
  await denied('driver list driver entries', () =>
    getDocs(query(collection(driver.db, 'driverAccountEntries'))),
  )
  await denied('driver create a driver entry', () =>
    setDoc(
      doc(driver.db, 'driverAccountEntries', `driver_entry_hack_${RUN}`),
      driverEntryData({ createdBy: driverUid }),
    ),
  )
  await denied('driver update a driver entry', () =>
    updateDoc(doc(driver.db, 'driverAccountEntries', entryId), { amountLkr: 1 }),
  )

  // Driver Profiles: manager reads, admin writes, driver denied.
  const profileId = `driver_profile_${RUN}`
  await denied('manager create driver profile (admin write only)', () =>
    setDoc(doc(manager.db, 'drivers', profileId), driverProfileData({ createdBy: managerUid })),
  )
  await allowed('admin create driver profile', () =>
    setDoc(doc(admin.db, 'drivers', profileId), driverProfileData({ createdBy: adminUid })),
  )
  await allowed('manager get driver profile', () =>
    getDoc(doc(manager.db, 'drivers', profileId)),
  )
  await allowed('manager list driver profiles', () =>
    getDocs(query(collection(manager.db, 'drivers'))),
  )
  await denied('manager update driver profile (admin write only)', () =>
    updateDoc(doc(manager.db, 'drivers', profileId), { isActive: false }),
  )
  await allowed('admin deactivate driver profile', () =>
    updateDoc(doc(admin.db, 'drivers', profileId), { isActive: false }),
  )
  await allowed('admin reactivate driver profile', () =>
    updateDoc(doc(admin.db, 'drivers', profileId), { isActive: true }),
  )
  await denied('admin driver profile without name', () =>
    setDoc(doc(admin.db, 'drivers', `bad_profile_${RUN}`), driverProfileData({ createdBy: adminUid, name: '' })),
  )
  await denied('admin driver profile with bad phone', () =>
    setDoc(doc(admin.db, 'drivers', `bad_phone_${RUN}`), driverProfileData({ createdBy: adminUid, phone: 'call-me' })),
  )
  await denied('admin driver profile with negative target', () =>
    setDoc(doc(admin.db, 'drivers', `bad_target_${RUN}`), driverProfileData({ createdBy: adminUid, securityDepositTargetLkr: -1 })),
  )
  await denied('manager cannot hard-delete a driver profile', () =>
    deleteDoc(doc(manager.db, 'drivers', profileId)),
  )
  await denied('driver get a driver profile', () =>
    getDoc(doc(driver.db, 'drivers', profileId)),
  )
  await denied('driver list driver profiles', () =>
    getDocs(query(collection(driver.db, 'drivers'))),
  )
  await denied('driver create a driver profile', () =>
    setDoc(doc(driver.db, 'drivers', `driver_profile_hack_${RUN}`), driverProfileData({ createdBy: driverUid })),
  )
  await denied('driver update a driver profile', () =>
    updateDoc(doc(driver.db, 'drivers', profileId), { name: 'Hacked' }),
  )
  await denied('anon get a driver profile', () =>
    getDoc(doc(anon.db, 'drivers', profileId)),
  )

  // Modular CRUD Phase 1: status + isActive consistency, soft delete only.
  const statusProfileId = `driver_status_${RUN}`
  await allowed('admin create driver profile with status active', () =>
    setDoc(
      doc(admin.db, 'drivers', statusProfileId),
      driverProfileData({ createdBy: adminUid, status: 'active', isActive: true }),
    ),
  )
  await allowed('admin suspend driver profile (status + isActive in sync)', () =>
    updateDoc(doc(admin.db, 'drivers', statusProfileId), {
      status: 'suspended',
      isActive: false,
    }),
  )
  await allowed('admin hide driver profile', () =>
    updateDoc(doc(admin.db, 'drivers', statusProfileId), {
      status: 'hidden',
      isActive: false,
    }),
  )
  await denied('admin driver status/isActive mismatch (suspended but isActive)', () =>
    updateDoc(doc(admin.db, 'drivers', statusProfileId), {
      status: 'suspended',
      isActive: true,
    }),
  )
  await denied('admin driver status/isActive mismatch (active but not isActive)', () =>
    updateDoc(doc(admin.db, 'drivers', statusProfileId), {
      status: 'active',
      isActive: false,
    }),
  )
  await denied('admin create driver profile with unknown status', () =>
    setDoc(
      doc(admin.db, 'drivers', `bad_status_profile_${RUN}`),
      driverProfileData({ createdBy: adminUid, status: 'banned', isActive: false }),
    ),
  )
  await denied('manager suspend driver profile (admin write only)', () =>
    updateDoc(doc(manager.db, 'drivers', statusProfileId), {
      status: 'suspended',
      isActive: false,
    }),
  )
  await denied('driver suspend a driver profile', () =>
    updateDoc(doc(driver.db, 'drivers', statusProfileId), {
      status: 'suspended',
      isActive: false,
    }),
  )
  await denied('admin cannot hard-delete a driver profile (soft delete only)', () =>
    deleteDoc(doc(admin.db, 'drivers', statusProfileId)),
  )
  await allowed('admin soft-delete (remove) a driver profile', () =>
    updateDoc(doc(admin.db, 'drivers', statusProfileId), {
      deletedAt: serverTimestamp(),
    }),
  )

  // Modular CRUD Phase 3: money accounts — accountShape, status/isActive
  // consistency, opening both-or-neither, soft delete only. Driver logins
  // keep READ (entry forms) but can never write.
  const moneyAccountId = `MONEY_${RUN}`
  const moneyAccountData = (overrides = {}) => ({
    name: 'Money test',
    type: 'cash',
    status: 'active',
    isActive: true,
    openingBalanceLkr: null,
    openingBalanceDate: null,
    createdBy: adminUid,
    deletedAt: null,
    ...overrides,
  })
  await allowed('admin create money account with status active', () =>
    setDoc(doc(admin.db, 'accounts', moneyAccountId), moneyAccountData()),
  )
  await allowed('manager read money account', () =>
    getDoc(doc(manager.db, 'accounts', moneyAccountId)),
  )
  await allowed('driver read money account (entry forms)', () =>
    getDoc(doc(driver.db, 'accounts', moneyAccountId)),
  )
  await denied('manager update money account (admin write only)', () =>
    updateDoc(doc(manager.db, 'accounts', moneyAccountId), { name: 'Nope' }),
  )
  await denied('driver update money account', () =>
    updateDoc(doc(driver.db, 'accounts', moneyAccountId), { name: 'Hacked' }),
  )
  await denied('driver create money account with valid shape', () =>
    setDoc(
      doc(driver.db, 'accounts', `MONEY_HACK_${RUN}`),
      moneyAccountData({ createdBy: driverUid }),
    ),
  )
  await allowed('admin deactivate money account (status + isActive in sync)', () =>
    updateDoc(doc(admin.db, 'accounts', moneyAccountId), {
      status: 'inactive',
      isActive: false,
    }),
  )
  await allowed('admin hide money account', () =>
    updateDoc(doc(admin.db, 'accounts', moneyAccountId), {
      status: 'hidden',
      isActive: false,
    }),
  )
  await allowed('admin reactivate money account', () =>
    updateDoc(doc(admin.db, 'accounts', moneyAccountId), {
      status: 'active',
      isActive: true,
    }),
  )
  await denied('admin account status/isActive mismatch (inactive but isActive)', () =>
    updateDoc(doc(admin.db, 'accounts', moneyAccountId), {
      status: 'inactive',
      isActive: true,
    }),
  )
  await denied('admin account status/isActive mismatch (active but not isActive)', () =>
    updateDoc(doc(admin.db, 'accounts', moneyAccountId), {
      status: 'active',
      isActive: false,
    }),
  )
  await denied('admin create money account with unknown status', () =>
    setDoc(
      doc(admin.db, 'accounts', `MONEY_BAD_STATUS_${RUN}`),
      moneyAccountData({ status: 'suspended', isActive: false }),
    ),
  )
  await denied('admin create money account with unknown type', () =>
    setDoc(
      doc(admin.db, 'accounts', `MONEY_BAD_TYPE_${RUN}`),
      moneyAccountData({ type: 'crypto' }),
    ),
  )
  await denied('admin create money account without name', () =>
    setDoc(
      doc(admin.db, 'accounts', `MONEY_NO_NAME_${RUN}`),
      moneyAccountData({ name: '' }),
    ),
  )
  await denied('admin create money account with over-long name', () =>
    setDoc(
      doc(admin.db, 'accounts', `MONEY_LONG_NAME_${RUN}`),
      moneyAccountData({ name: 'x'.repeat(61) }),
    ),
  )
  await denied('admin opening amount without date', () =>
    updateDoc(doc(admin.db, 'accounts', moneyAccountId), {
      openingBalanceLkr: 5000,
      openingBalanceDate: null,
    }),
  )
  await denied('admin opening date without amount', () =>
    updateDoc(doc(admin.db, 'accounts', moneyAccountId), {
      openingBalanceLkr: null,
      openingBalanceDate: '2026-12-01',
    }),
  )
  await denied('admin opening with impossible date', () =>
    updateDoc(doc(admin.db, 'accounts', moneyAccountId), {
      openingBalanceLkr: 5000,
      openingBalanceDate: '2026-13-45',
    }),
  )
  await allowed('admin set opening balance pair', () =>
    updateDoc(doc(admin.db, 'accounts', moneyAccountId), {
      openingBalanceLkr: 5000,
      openingBalanceDate: '2026-12-01',
    }),
  )
  await allowed('admin clear opening balance pair', () =>
    updateDoc(doc(admin.db, 'accounts', moneyAccountId), {
      openingBalanceLkr: null,
      openingBalanceDate: null,
    }),
  )
  await denied('admin cannot hard-delete a money account (soft delete only)', () =>
    deleteDoc(doc(admin.db, 'accounts', moneyAccountId)),
  )
  await denied('manager cannot hard-delete a money account', () =>
    deleteDoc(doc(manager.db, 'accounts', moneyAccountId)),
  )
  await denied('driver cannot hard-delete a money account', () =>
    deleteDoc(doc(driver.db, 'accounts', moneyAccountId)),
  )
  await allowed('admin soft-delete (remove) a money account', () =>
    updateDoc(doc(admin.db, 'accounts', moneyAccountId), {
      deletedAt: serverTimestamp(),
    }),
  )
  // Legacy account without status/opening fields still validates on update.
  const legacyAccountId = `LEGACY_${RUN}`
  await ownerSet(`accounts/${legacyAccountId}`, {
    name: 'Legacy',
    type: 'vehicle',
    isActive: true,
  })
  await allowed('admin rename legacy account without status', () =>
    updateDoc(doc(admin.db, 'accounts', legacyAccountId), { name: 'Legacy renamed' }),
  )
  await allowed('admin backfill status on legacy account', () =>
    updateDoc(doc(admin.db, 'accounts', legacyAccountId), {
      status: 'inactive',
      isActive: false,
    }),
  )

  // Modular CRUD Phase 2: vehicle status + isActive consistency, driver
  // login keeps read but cannot write, soft delete only.
  const vehicleData = (overrides = {}) => ({
    plateNumber: `TST${RUN}`.toUpperCase().slice(0, 20),
    accountId: 'KE0595',
    currentDriverId: null,
    driverName: '',
    driverPhone: null,
    status: 'active',
    isActive: true,
    createdBy: adminUid,
    deletedAt: null,
    ...overrides,
  })
  const statusVehicleId = `TST${RUN}`.toUpperCase()
  await allowed('admin create vehicle with status active', () =>
    setDoc(doc(admin.db, 'vehicles', statusVehicleId), vehicleData()),
  )
  await allowed('manager read vehicle', () =>
    getDoc(doc(manager.db, 'vehicles', statusVehicleId)),
  )
  await allowed('driver login read vehicles (entry forms)', () =>
    getDoc(doc(driver.db, 'vehicles', statusVehicleId)),
  )
  await denied('driver login cannot update a vehicle', () =>
    updateDoc(doc(driver.db, 'vehicles', statusVehicleId), {
      status: 'inactive',
      isActive: false,
    }),
  )
  await denied('driver login cannot create a vehicle', () =>
    setDoc(
      doc(driver.db, 'vehicles', `HACKV_${RUN}`),
      vehicleData({ createdBy: driverUid }),
    ),
  )
  await denied('manager cannot update a vehicle (admin write only)', () =>
    updateDoc(doc(manager.db, 'vehicles', statusVehicleId), {
      status: 'inactive',
      isActive: false,
    }),
  )
  await allowed('admin deactivate vehicle (status + isActive in sync)', () =>
    updateDoc(doc(admin.db, 'vehicles', statusVehicleId), {
      status: 'inactive',
      isActive: false,
    }),
  )
  await allowed('admin hide vehicle', () =>
    updateDoc(doc(admin.db, 'vehicles', statusVehicleId), {
      status: 'hidden',
      isActive: false,
    }),
  )
  await allowed('admin reactivate vehicle', () =>
    updateDoc(doc(admin.db, 'vehicles', statusVehicleId), {
      status: 'active',
      isActive: true,
    }),
  )
  await denied('admin vehicle status/isActive mismatch (inactive but isActive)', () =>
    updateDoc(doc(admin.db, 'vehicles', statusVehicleId), {
      status: 'inactive',
      isActive: true,
    }),
  )
  await denied('admin vehicle status/isActive mismatch (active but not isActive)', () =>
    updateDoc(doc(admin.db, 'vehicles', statusVehicleId), {
      status: 'active',
      isActive: false,
    }),
  )
  await denied('admin create vehicle with unknown status', () =>
    setDoc(
      doc(admin.db, 'vehicles', `BADV_${RUN}`),
      vehicleData({ status: 'suspended', isActive: false }),
    ),
  )
  await denied('admin create vehicle already soft-deleted', () =>
    setDoc(
      doc(admin.db, 'vehicles', `DELV_${RUN}`),
      vehicleData({ deletedAt: serverTimestamp() }),
    ),
  )
  await denied('admin cannot hard-delete a vehicle (soft delete only)', () =>
    deleteDoc(doc(admin.db, 'vehicles', statusVehicleId)),
  )
  await denied('manager cannot hard-delete a vehicle', () =>
    deleteDoc(doc(manager.db, 'vehicles', statusVehicleId)),
  )
  await denied('driver cannot hard-delete a vehicle', () =>
    deleteDoc(doc(driver.db, 'vehicles', statusVehicleId)),
  )
  await allowed('admin soft-delete (remove) a vehicle', () =>
    updateDoc(doc(admin.db, 'vehicles', statusVehicleId), {
      deletedAt: serverTimestamp(),
    }),
  )


  // Modular CRUD Phase 4: categories — manager read, admin write, driver
  // denied, status/isActive consistency, soft delete only.
  const categoryId = `category_${RUN}`
  await denied('manager create category (admin write only)', () =>
    setDoc(doc(manager.db, 'categories', categoryId), categoryData({ createdBy: managerUid })),
  )
  await allowed('admin create category', () =>
    setDoc(doc(admin.db, 'categories', categoryId), categoryData({ createdBy: adminUid })),
  )
  await allowed('manager get category', () =>
    getDoc(doc(manager.db, 'categories', categoryId)),
  )
  await allowed('manager list categories', () =>
    getDocs(query(collection(manager.db, 'categories'))),
  )
  await denied('manager update category (admin write only)', () =>
    updateDoc(doc(manager.db, 'categories', categoryId), { status: 'inactive', isActive: false }),
  )
  await allowed('admin deactivate category (status + isActive in sync)', () =>
    updateDoc(doc(admin.db, 'categories', categoryId), { status: 'inactive', isActive: false }),
  )
  await allowed('admin hide category', () =>
    updateDoc(doc(admin.db, 'categories', categoryId), { status: 'hidden', isActive: false }),
  )
  await allowed('admin reactivate category', () =>
    updateDoc(doc(admin.db, 'categories', categoryId), { status: 'active', isActive: true }),
  )
  await denied('admin category status/isActive mismatch (inactive but isActive)', () =>
    updateDoc(doc(admin.db, 'categories', categoryId), { status: 'inactive', isActive: true }),
  )
  await denied('admin create category with unknown status', () =>
    setDoc(
      doc(admin.db, 'categories', `bad_status_category_${RUN}`),
      categoryData({ createdBy: adminUid, status: 'suspended', isActive: false }),
    ),
  )
  await denied('admin create category with wrong normalizedName', () =>
    setDoc(
      doc(admin.db, 'categories', `bad_norm_category_${RUN}`),
      categoryData({ createdBy: adminUid, normalizedName: 'PARKING' }),
    ),
  )
  await denied('admin create income category with repayment flag', () =>
    setDoc(
      doc(admin.db, 'categories', `bad_repayment_category_${RUN}`),
      categoryData({
        createdBy: adminUid,
        name: 'Other Income',
        normalizedName: 'other income',
        kind: 'income',
        isRepaymentCategory: true,
      }),
    ),
  )
  await allowed('admin mark expense category as repayment', () =>
    updateDoc(doc(admin.db, 'categories', categoryId), { isRepaymentCategory: true }),
  )
  await denied('driver get a category', () =>
    getDoc(doc(driver.db, 'categories', categoryId)),
  )
  await denied('driver list categories', () =>
    getDocs(query(collection(driver.db, 'categories'))),
  )
  await denied('driver create a category', () =>
    setDoc(doc(driver.db, 'categories', `category_hack_${RUN}`), categoryData({ createdBy: driverUid })),
  )
  await denied('driver update a category', () =>
    updateDoc(doc(driver.db, 'categories', categoryId), { name: 'Hacked', normalizedName: 'hacked' }),
  )
  await denied('anon get a category', () =>
    getDoc(doc(anon.db, 'categories', categoryId)),
  )
  await denied('manager cannot hard-delete a category', () =>
    deleteDoc(doc(manager.db, 'categories', categoryId)),
  )
  await denied('admin cannot hard-delete a category (soft delete only)', () =>
    deleteDoc(doc(admin.db, 'categories', categoryId)),
  )
  await allowed('admin soft-delete (remove) a category', () =>
    updateDoc(doc(admin.db, 'categories', categoryId), {
      deletedAt: serverTimestamp(),
    }),
  )
  // Transactions: categoryId is optional; any non-empty category name works.
  await allowed('manager create transaction with categoryId stamp', () =>
    setDoc(
      doc(manager.db, 'transactions', `txn_category_id_${RUN}`),
      txnData({ createdBy: managerUid, category: 'Parking', categoryId }),
    ),
  )
  await allowed('manager create transaction with free-text category, no categoryId', () =>
    setDoc(
      doc(manager.db, 'transactions', `txn_free_category_${RUN}`),
      txnData({ createdBy: managerUid, category: 'Brand New Label' }),
    ),
  )
  await denied('manager create transaction with empty category', () =>
    setDoc(
      doc(manager.db, 'transactions', `txn_empty_category_${RUN}`),
      txnData({ createdBy: managerUid, category: '' }),
    ),
  )
  await denied('manager create transaction with oversized categoryId', () =>
    setDoc(
      doc(manager.db, 'transactions', `txn_bad_category_id_${RUN}`),
      txnData({ createdBy: managerUid, categoryId: 'x'.repeat(129) }),
    ),
  )

  // driverId stamps: manager records may carry them; shape is strict.
  await allowed('manager create deposit entry with driverId', () =>
    setDoc(
      doc(manager.db, 'driverAccountEntries', `entry_driver_${RUN}`),
      driverEntryData({ createdBy: managerUid, driverId: profileId }),
    ),
  )
  await denied('driver create a driver entry with driverId', () =>
    setDoc(
      doc(driver.db, 'driverAccountEntries', `entry_driver_hack_${RUN}`),
      driverEntryData({ createdBy: driverUid, driverId: profileId }),
    ),
  )
  await allowed('manager create driver-paid expense with driverId + vehicleId', () =>
    setDoc(
      doc(manager.db, 'transactions', `repair_driver_${RUN}`),
      txnData({
        createdBy: managerUid, type: 'expense', category: 'Maintenance',
        amountLkr: 10000, netImpactLkr: -10000,
        cashImpactLkr: 0, driverPaidLkr: 10000, loanFundedLkr: null, fundedByLoanId: null,
        driverId: profileId, vehicleId: 'KE0595',
      }),
    ),
  )
  await denied('expense driverId without driver-paid amount', () =>
    setDoc(
      doc(manager.db, 'transactions', `repair_bad_driver_${RUN}`),
      txnData({
        createdBy: managerUid, type: 'expense', category: 'Maintenance',
        amountLkr: 10000, netImpactLkr: -10000, driverId: profileId,
      }),
    ),
  )
  await denied('free-standing income with driverId', () =>
    setDoc(
      doc(manager.db, 'transactions', `income_bad_driver_${RUN}`),
      txnData({ createdBy: managerUid, driverId: profileId }),
    ),
  )

  // Vehicle assignment + driver-role log stamping.
  await allowed('admin assign current driver to vehicle', () =>
    updateDoc(doc(admin.db, 'vehicles', 'KE0595'), { currentDriverId: profileId }),
  )
  await denied('manager assign current driver to vehicle (admin only)', () =>
    updateDoc(doc(manager.db, 'vehicles', 'KE0595'), { currentDriverId: null }),
  )
  const stampedPair = linkedPairBatch(
    driver,
    `driver_stamped_log_${RUN}`,
    { createdBy: driverUid, driverId: profileId },
    { createdBy: driverUid, driverId: profileId, vehicleId: 'KE0595' },
  )
  await allowed('driver log + rent stamped with assigned profile', () =>
    stampedPair.batch.commit(),
  )
  const wrongPair = linkedPairBatch(
    driver,
    `driver_wrong_log_${RUN}`,
    { createdBy: driverUid, driverId: 'someone_else' },
    { createdBy: driverUid, driverId: 'someone_else', vehicleId: 'KE0595' },
  )
  await denied('driver log stamped with another profile', () =>
    wrongPair.batch.commit(),
  )
  const mismatchPair = linkedPairBatch(
    driver,
    `driver_mismatch_log_${RUN}`,
    { createdBy: driverUid, driverId: profileId },
    { createdBy: driverUid, driverId: 'someone_else', vehicleId: 'KE0595' },
  )
  await denied('driver rent transaction driverId mismatch with log', () =>
    mismatchPair.batch.commit(),
  )
  await denied('driver change driverId on own log edit', () =>
    updateDoc(doc(driver.db, 'vehicleLogs', `driver_stamped_log_${RUN}`), {
      driverId: 'someone_else',
      notes: 'moved',
    }),
  )
  await allowed('admin clear current driver from vehicle', () =>
    updateDoc(doc(admin.db, 'vehicles', 'KE0595'), { currentDriverId: null }),
  )

  // Phase 4: assigning old records is admin-only, driverId-only change.
  const legacyEntryId = `legacy_entry_${RUN}`
  await allowed('manager create legacy entry without driverId (seed)', () =>
    setDoc(doc(manager.db, 'driverAccountEntries', legacyEntryId), driverEntryData({ createdBy: managerUid })),
  )
  await denied('manager assign old entry to a driver', () =>
    updateDoc(doc(manager.db, 'driverAccountEntries', legacyEntryId), { driverId: profileId }),
  )
  await allowed('admin assign old entry to a driver', () =>
    updateDoc(doc(admin.db, 'driverAccountEntries', legacyEntryId), { driverId: profileId }),
  )
  await denied('admin assign with other fields changed', () =>
    setDoc(doc(manager.db, 'driverAccountEntries', `legacy_entry2_${RUN}`), driverEntryData({ createdBy: managerUid })).then(() =>
      updateDoc(doc(admin.db, 'driverAccountEntries', `legacy_entry2_${RUN}`), { driverId: profileId, amountLkr: 1 }),
    ),
  )

  // Phase 9: reminders are admin/manager only; drivers never see them.
  const reminderId = `reminder_${RUN}`
  await allowed('manager create reminder', () =>
    setDoc(doc(manager.db, 'reminders', reminderId), reminderData({ createdBy: managerUid })),
  )
  await allowed('manager get reminder', () => getDoc(doc(manager.db, 'reminders', reminderId)))
  await allowed('manager list reminders', () =>
    getDocs(query(collection(manager.db, 'reminders'))),
  )
  await allowed('manager snooze a reminder', () =>
    updateDoc(doc(manager.db, 'reminders', reminderId), { snoozedUntil: '2026-12-25' }),
  )
  await allowed('manager complete a reminder (Done)', () =>
    updateDoc(doc(manager.db, 'reminders', reminderId), {
      snoozedUntil: null,
      lastCompletedDate: '2026-12-17',
      completedAt: new Date(),
    }),
  )
  await allowed('manager create a service-by-km reminder', () =>
    setDoc(
      doc(manager.db, 'reminders', `reminder_km_${RUN}`),
      reminderData({
        createdBy: managerUid,
        type: 'service',
        title: 'Service',
        dueDate: null,
        dueOdometerKm: 120000,
        repeatEvery: 5000,
        repeatUnit: 'km',
      }),
    ),
  )
  await denied('manager cannot hard-delete a reminder', () =>
    deleteDoc(doc(manager.db, 'reminders', reminderId)),
  )
  await allowed('manager soft-delete a reminder', () =>
    updateDoc(doc(manager.db, 'reminders', reminderId), { deletedAt: new Date() }),
  )
  await denied('driver get a reminder', () => getDoc(doc(driver.db, 'reminders', reminderId)))
  await denied('driver list reminders', () =>
    getDocs(query(collection(driver.db, 'reminders'))),
  )
  await denied('driver create a reminder', () =>
    setDoc(
      doc(driver.db, 'reminders', `driver_reminder_${RUN}`),
      reminderData({ createdBy: driverUid }),
    ),
  )
  await denied('driver update a reminder', () =>
    updateDoc(doc(driver.db, 'reminders', reminderId), { title: 'Hacked' }),
  )
  await denied('anon get a reminder', () => getDoc(doc(anon.db, 'reminders', reminderId)))

  // Phase 10: dataChecks are admin/manager only; drivers never see them.
  const warningCheckId = `w_rent-zero:log_${RUN}`
  await allowed('manager dismiss a warning (This is correct)', () =>
    setDoc(
      doc(manager.db, 'dataChecks', warningCheckId),
      dataCheckData({ createdBy: managerUid, warningId: `rent-zero:log_${RUN}` }),
    ),
  )
  await allowed('manager get a data check', () =>
    getDoc(doc(manager.db, 'dataChecks', warningCheckId)),
  )
  await allowed('manager list data checks', () =>
    getDocs(query(collection(manager.db, 'dataChecks'))),
  )
  await allowed('manager mark a month checked', () =>
    setDoc(
      doc(manager.db, 'dataChecks', 'month_2026-12'),
      dataCheckData({
        createdBy: managerUid,
        kind: 'month',
        warningId: null,
        month: '2026-12',
        sheetIncomeLkr: 165500,
        sheetExpensesLkr: 137600,
        appIncomeLkr: 165500,
        appExpensesLkr: 137600,
        checkedDate: '2026-12-17',
      }),
    ),
  )
  await denied('manager cannot hard-delete a data check', () =>
    deleteDoc(doc(manager.db, 'dataChecks', warningCheckId)),
  )
  await allowed('manager undo a dismissal (soft delete)', () =>
    updateDoc(doc(manager.db, 'dataChecks', warningCheckId), { deletedAt: new Date() }),
  )
  await allowed('manager re-dismiss the same warning id', () =>
    setDoc(
      doc(manager.db, 'dataChecks', warningCheckId),
      dataCheckData({ createdBy: managerUid, warningId: `rent-zero:log_${RUN}` }),
    ),
  )
  await denied('driver get a data check', () =>
    getDoc(doc(driver.db, 'dataChecks', warningCheckId)),
  )
  await denied('driver list data checks', () =>
    getDocs(query(collection(driver.db, 'dataChecks'))),
  )
  await denied('driver create a data check', () =>
    setDoc(
      doc(driver.db, 'dataChecks', `w_driver_${RUN}`),
      dataCheckData({ createdBy: driverUid }),
    ),
  )
  await denied('driver update a data check', () =>
    updateDoc(doc(driver.db, 'dataChecks', warningCheckId), { warningId: 'hacked' }),
  )
  await denied('anon get a data check', () =>
    getDoc(doc(anon.db, 'dataChecks', warningCheckId)),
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

  // "Remove old business data" reset: admin only. The deletedBy marker and
  // the data.reset audit action are the reset's fingerprints in rules.
  await denied('manager cannot set the reset marker (deletedBy) on a transaction', () =>
    updateDoc(doc(manager.db, 'transactions', 'seed_txn'), {
      deletedAt: new Date(),
      deletedBy: managerUid,
    }),
  )
  await denied('manager cannot set the reset marker on a loan', () =>
    updateDoc(doc(manager.db, 'loans', loanId), { deletedBy: managerUid }),
  )
  await denied('manager cannot create a record carrying the reset marker', () =>
    setDoc(
      doc(manager.db, 'transactions', `reset_marker_create_${RUN}`),
      txnData({ createdBy: managerUid, deletedBy: managerUid }),
    ),
  )
  await denied('manager cannot write a data.reset audit entry', () =>
    setDoc(doc(manager.db, 'auditLogs', `audit_reset_mgr_${RUN}`), {
      actorUid: managerUid,
      action: 'data.reset',
      collection: 'businessData',
      docId: 'all',
      before: null,
      after: { totalRemoved: 1 },
      at: new Date(),
    }),
  )
  await denied('driver cannot set the reset marker on own log', () =>
    updateDoc(doc(driver.db, 'vehicleLogs', driverLogId), { deletedBy: driverUid }),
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
    // Phase 7 repayment split shapes.
    [
      'repayment split does not add up',
      {
        type: 'expense',
        category: 'Finance Lolc',
        amountLkr: 45000,
        netImpactLkr: -45000,
        principalLkr: 30000,
        interestLkr: 10000,
      },
    ],
    [
      'interest more than amount',
      {
        type: 'expense',
        category: 'Finance Lolc',
        amountLkr: 45000,
        netImpactLkr: -45000,
        principalLkr: null,
        interestLkr: 50000,
      },
    ],
    [
      'negative principal',
      {
        type: 'expense',
        category: 'Finance Lolc',
        amountLkr: 45000,
        netImpactLkr: -45000,
        principalLkr: -5000,
        interestLkr: null,
      },
    ],
    [
      'income with a repayment split',
      { principalLkr: 5000, interestLkr: 4500 },
    ],
    [
      'string interest',
      {
        type: 'expense',
        category: 'Finance Lolc',
        amountLkr: 45000,
        netImpactLkr: -45000,
        principalLkr: null,
        interestLkr: '10000',
      },
    ],
    // Phase 8 loan link shapes.
    [
      'empty loanId',
      {
        type: 'expense',
        category: 'Finance Lolc',
        amountLkr: 45000,
        netImpactLkr: -45000,
        loanId: '',
      },
    ],
    [
      'funding split does not add up',
      { type: 'expense', category: 'Maintenance', amountLkr: 10000, netImpactLkr: -10000, cashImpactLkr: 0, driverPaidLkr: 5000 },
    ],
    [
      'loanFunded without fundedByLoanId',
      { type: 'expense', category: 'Maintenance', amountLkr: 80000, netImpactLkr: -80000, cashImpactLkr: -10000, driverPaidLkr: 0, loanFundedLkr: 70000 },
    ],
    [
      'fundedByLoanId without loanFunded',
      { type: 'expense', category: 'Maintenance', amountLkr: 80000, netImpactLkr: -80000, cashImpactLkr: -80000, driverPaidLkr: 0, fundedByLoanId: 'some-loan' },
    ],
    [
      'income with driverPaid funding',
      { cashImpactLkr: 9500, driverPaidLkr: 9500 },
    ],
    [
      'expense with positive cash impact',
      { type: 'expense', category: 'Maintenance', amountLkr: 10000, netImpactLkr: -10000, cashImpactLkr: 10000, driverPaidLkr: 0 },
    ],
    [
      'income cash impact above amount',
      { cashImpactLkr: 999999 },
    ],
    [
      'income cash impact negative',
      { cashImpactLkr: -1 },
    ],
    [
      'numeric loanId',
      {
        type: 'expense',
        category: 'Finance Lolc',
        amountLkr: 45000,
        netImpactLkr: -45000,
        loanId: 42,
      },
    ],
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
    ['settlement cash + offset above rent', { rentCashReceivedLkr: 9000, rentOffsetLkr: 9000 }],
    ['negative rent offset', { rentOffsetLkr: -1 }],
    ['string rent cash received', { rentCashReceivedLkr: '9500' }],
  ]
  for (const [label, overrides] of badLogs) {
    await denied(`manager create log rejected — ${label}`, () =>
      setDoc(
        doc(manager.db, 'vehicleLogs', `bad_log_${RUN}_${label.replace(/\W+/g, '_')}`),
        logData({ createdBy: managerUid, ...overrides }),
      ),
    )
  }
  const badLoans = [
    ['empty name', { name: '' }],
    ['amount borrowed 0', { amountBorrowedLkr: 0 }],
    ['negative installment', { monthlyInstallmentLkr: -1 }],
    ['due day 0', { dueDayOfMonth: 0 }],
    ['due day 32', { dueDayOfMonth: 32 }],
    ['due day not an integer', { dueDayOfMonth: 15.5 }],
    ['term months 0', { termMonths: 0 }],
    ['paid before app more than borrowed', { paidBeforeAppLkr: 2000000 }],
    ['bad startDate', { startDate: '15/01/2026' }],
    ['isActive not a bool', { isActive: 'yes' }],
    ['deletedAt set on create', { deletedAt: new Date() }],
    ['settlement cash + offset above rent', { rentCashReceivedLkr: 9000, rentOffsetLkr: 9000 }],
    ['negative rent offset', { rentOffsetLkr: -1 }],
    ['string rent cash received', { rentCashReceivedLkr: '9500' }],
  ]
  for (const [label, overrides] of badLoans) {
    await denied(`manager create loan rejected — ${label}`, () =>
      setDoc(
        doc(manager.db, 'loans', `bad_loan_${RUN}_${label.replace(/\W+/g, '_')}`),
        loanData({ createdBy: managerUid, ...overrides }),
      ),
    )
  }


  const badReminders = [
    ['empty title', { title: '' }],
    ['bad type enum', { type: 'tax' }],
    ['no due date and no due km', { dueDate: null, dueOdometerKm: null, repeatEvery: null, repeatUnit: null }],
    ['bad dueDate', { dueDate: '20/12/2026' }],
    ['negative due km', { dueDate: null, dueOdometerKm: -5, repeatEvery: null, repeatUnit: null }],
    ['due km without a vehicle', { vehicleId: null, dueDate: null, dueOdometerKm: 120000, repeatEvery: null, repeatUnit: null }],
    ['repeat number without unit', { repeatUnit: null }],
    ['repeat unit without number', { repeatEvery: null }],
    ['km repeat without due km', { repeatEvery: 5000, repeatUnit: 'km' }],
    ['date repeat without due date', { dueDate: null, dueOdometerKm: 120000 }],
    ['remind days negative', { remindDaysBefore: -1 }],
    ['remind days not an integer', { remindDaysBefore: 1.5 }],
    ['bad snoozedUntil', { snoozedUntil: 'tomorrow' }],
    ['completedAt not a timestamp', { completedAt: 'done' }],
    ['deletedAt set on create', { deletedAt: new Date() }],
    ['settlement cash + offset above rent', { rentCashReceivedLkr: 9000, rentOffsetLkr: 9000 }],
    ['negative rent offset', { rentOffsetLkr: -1 }],
    ['string rent cash received', { rentCashReceivedLkr: '9500' }],
  ]
  for (const [label, overrides] of badReminders) {
    await denied(`manager create reminder rejected — ${label}`, () =>
      setDoc(
        doc(manager.db, 'reminders', `bad_reminder_${RUN}_${label.replace(/\W+/g, '_')}`),
        reminderData({ createdBy: managerUid, ...overrides }),
      ),
    )
  }


  const badDataChecks = [
    ['bad kind enum', { kind: 'note' }],
    ['warning without warningId', { warningId: null }],
    ['empty warningId', { warningId: '' }],
    ['month without month', { kind: 'month', warningId: null, month: null }],
    ['bad month format', { kind: 'month', warningId: null, month: '2026-13' }],
    ['negative sheet total', { kind: 'month', warningId: null, month: '2026-12', sheetIncomeLkr: -1 }],
    ['string app total', { kind: 'month', warningId: null, month: '2026-12', appIncomeLkr: '165500' }],
    ['bad checkedDate', { kind: 'month', warningId: null, month: '2026-12', checkedDate: '17/12/2026' }],
    ['deletedAt set on create', { deletedAt: new Date() }],
    ['settlement cash + offset above rent', { rentCashReceivedLkr: 9000, rentOffsetLkr: 9000 }],
    ['negative rent offset', { rentOffsetLkr: -1 }],
    ['string rent cash received', { rentCashReceivedLkr: '9500' }],
  ]
  for (const [label, overrides] of badDataChecks) {
    await denied(`manager create data check rejected — ${label}`, () =>
      setDoc(
        doc(manager.db, 'dataChecks', `bad_check_${RUN}_${label.replace(/\W+/g, '_')}`),
        dataCheckData({ createdBy: managerUid, ...overrides }),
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
      status: 'active',
      isActive: true,
      openingBalanceLkr: null,
      openingBalanceDate: null,
      createdBy: adminUid,
      deletedAt: null,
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
  await allowed('admin sets the reset marker (deletedBy) on a transaction', async () => {
    await setDoc(
      doc(admin.db, 'transactions', `reset_admin_txn_${RUN}`),
      txnData({ createdBy: adminUid }),
    )
    await updateDoc(doc(admin.db, 'transactions', `reset_admin_txn_${RUN}`), {
      deletedAt: new Date(),
      deletedBy: adminUid,
    })
  })
  await allowed('admin writes a data.reset audit entry', () =>
    setDoc(doc(admin.db, 'auditLogs', `audit_reset_admin_${RUN}`), {
      actorUid: adminUid,
      action: 'data.reset',
      collection: 'businessData',
      docId: 'all',
      before: null,
      after: { totalRemoved: 1 },
      at: new Date(),
    }),
  )
  await allowed('admin writes settings/preferences', () =>
    setDoc(doc(admin.db, 'settings', 'preferences'), {
      defaultLanguage: 'si',
      updatedAt: new Date(),
      updatedBy: adminUid,
    }),
  )
  await allowed('admin writes settings/repaymentCategories', () =>
    setDoc(doc(admin.db, 'settings', 'repaymentCategories'), {
      categories: ['Finance Lolc', 'Loan (BOC)'],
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
  // Modular CRUD Phase 6 prep: no client hard delete on the collections
  // no later phase owns — not even for an admin. Every app delete is a
  // soft delete; reset/rollback are updates. (Vehicles = Phase 2 and
  // accounts = Phase 3 still allow admin hard delete at this head and
  // must flip to denied in their own phases.)
  await denied('admin cannot hard-delete a vehicle log (soft delete only)', () =>
    deleteDoc(doc(admin.db, 'vehicleLogs', `seed_other_${RUN}`)),
  )
  await denied('admin cannot hard-delete a transaction', () =>
    deleteDoc(doc(admin.db, 'transactions', 'seed_txn')),
  )
  await denied('admin cannot hard-delete a loan', () =>
    deleteDoc(doc(admin.db, 'loans', loanId)),
  )
  await denied('admin cannot hard-delete a reminder', () =>
    deleteDoc(doc(admin.db, 'reminders', reminderId)),
  )
  await denied('admin cannot hard-delete a data check', () =>
    deleteDoc(doc(admin.db, 'dataChecks', warningCheckId)),
  )
  await denied('admin cannot hard-delete a driver account entry', () =>
    deleteDoc(doc(admin.db, 'driverAccountEntries', entryId)),
  )
  await denied('admin cannot hard-delete a user profile (deactivate instead)', () =>
    deleteDoc(doc(admin.db, 'users', otherDriverUid)),
  )
  await denied('admin cannot hard-delete a settings doc', () =>
    deleteDoc(doc(admin.db, 'settings', 'fleetRates')),
  )
  await denied('admin cannot hard-delete a rate history entry', () =>
    deleteDoc(doc(admin.db, 'settings', 'fleetRates', 'rateHistory', `h_${RUN}`)),
  )
  await denied('admin cannot hard-delete an import batch', () =>
    deleteDoc(doc(admin.db, 'importBatches', `batch_${RUN}`)),
  )
  await denied('admin cannot hard-delete an audit entry (append-only)', () =>
    deleteDoc(doc(admin.db, 'auditLogs', `audit_reset_admin_${RUN}`)),
  )
  await denied('admin cannot update an audit entry (append-only)', () =>
    updateDoc(doc(admin.db, 'auditLogs', `audit_reset_admin_${RUN}`), {
      action: 'data.reset.edited',
    }),
  )
  // Phase 11 driver phone: admin sets/clears it; a legacy vehicle without
  // the field still updates; a non-phone value is rejected by shape.
  await allowed('admin sets vehicle driverPhone', () =>
    updateDoc(doc(admin.db, 'vehicles', 'KE0595'), { driverPhone: '077 123 4567' }),
  )
  await allowed('admin clears vehicle driverPhone', () =>
    updateDoc(doc(admin.db, 'vehicles', 'KE0595'), { driverPhone: null }),
  )
  await allowed('admin updates a legacy vehicle without driverPhone', () =>
    updateDoc(doc(admin.db, 'vehicles', 'KE9999'), { isActive: true }),
  )
  await denied('admin cannot set a non-phone driverPhone', () =>
    updateDoc(doc(admin.db, 'vehicles', 'KE0595'), { driverPhone: 'call-me-maybe' }),
  )
  await denied('admin cannot set an over-long driverPhone', () =>
    updateDoc(doc(admin.db, 'vehicles', 'KE0595'), { driverPhone: '0'.repeat(21) }),
  )
  await allowed('admin sets security deposit target', () =>
    updateDoc(doc(admin.db, 'vehicles', 'KE0595'), { securityDepositTargetLkr: 40000 }),
  )
  await denied('admin cannot set a negative deposit target', () =>
    updateDoc(doc(admin.db, 'vehicles', 'KE0595'), { securityDepositTargetLkr: -1 }),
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

  // ------------------------------------------------ admin self-lockout & storage role tests
  console.log('\nUsers: admin cannot change own role or active flag')
  await denied('admin cannot demote themselves', () =>
    updateDoc(doc(admin.db, 'users', adminUid), { role: 'manager' }),
  )
  await denied('admin cannot deactivate themselves', () =>
    updateDoc(doc(admin.db, 'users', adminUid), { isActive: false }),
  )
  await allowed('admin can update own displayName without changing role/active', () =>
    updateDoc(doc(admin.db, 'users', adminUid), { displayName: 'Admin Updated' }),
  )

  console.log('\nStorage: active role-based proof access')
  const managerPath = `proofs/${managerUid}/2026/12/${RUN}-mgr.png`
  await allowed('manager uploads own proof', () =>
    uploadBytes(ref(manager.storage, managerPath), png, { contentType: 'image/png' }),
  )
  await denied('driver cannot read another user proof', () =>
    getDownloadURL(ref(driver.storage, managerPath)),
  )
  await allowed('manager deletes own proof', () =>
    deleteObject(ref(manager.storage, managerPath)),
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
