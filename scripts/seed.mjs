/**
 * Idempotent emulator seed for LK (PVT) LTD — Fleet & Financial Manager.
 *
 * Refuses to run against anything but the local emulators: it needs either
 * `--emulator` on the command line or VITE_USE_EMULATORS=true (environment or
 * the repo's .env). It never accepts a production project id.
 *
 *   node scripts/seed.mjs --emulator
 *   npx --yes firebase-tools@14 emulators:exec --only auth,firestore,storage --project demo-lk-fleet "node scripts/seed.mjs --emulator"
 *
 * Bootstrap note: Firestore rules only let an admin write `users/*`, so the
 * first admin profile is written with the emulator's owner token (the local
 * equivalent of promoting the first admin in the Firebase console). Every
 * other write goes through the client SDK signed in as that admin, so the seed
 * also proves the admin rules path works.
 */
import { readFileSync } from 'node:fs'
import { deleteApp, initializeApp } from 'firebase/app'
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  signInWithEmailAndPassword,
} from 'firebase/auth'
import {
  collection,
  connectFirestoreEmulator,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore'

const PROJECT = 'demo-lk-fleet'
const AUTH_URL = 'http://127.0.0.1:9099'
const FIRESTORE_HOST = '127.0.0.1'
const FIRESTORE_PORT = 8080

function emulatorFlagFromDotEnv() {
  try {
    const text = readFileSync(new URL('../.env', import.meta.url), 'utf8')
    const match = text.match(/^\s*VITE_USE_EMULATORS\s*=\s*"?([^"\r\n]*)"?\s*$/m)
    return match?.[1]?.trim() === 'true'
  } catch {
    return false
  }
}

const useEmulators =
  process.argv.includes('--emulator') ||
  process.env.VITE_USE_EMULATORS === 'true' ||
  emulatorFlagFromDotEnv()

if (!useEmulators) {
  console.error(
    'Refusing to seed: this script only writes to the local Firebase emulators.\n' +
      'Re-run with --emulator or set VITE_USE_EMULATORS=true.\n' +
      'For production, promote the first admin in the Firebase console instead (users/{uid}.role = "admin").',
  )
  process.exit(1)
}

const USERS = [
  {
    email: 'admin@lkfleet.local',
    password: 'Admin#12345',
    displayName: 'Admin',
    role: 'admin',
    vehicleId: null,
  },
  {
    email: 'manager@lkfleet.local',
    password: 'Manager#12345',
    displayName: 'Manager',
    role: 'manager',
    vehicleId: null,
  },
  {
    email: 'driver@lkfleet.local',
    password: 'Driver#12345',
    displayName: 'Driver',
    role: 'driver',
    vehicleId: 'KE0595',
  },
]

const RATES = {
  fuelEfficiencyKmPerLiter: 15,
  driverRatePerKmLkr: 60,
  fuelPricePerLiterLkr: 414,
  effectiveFrom: '2026-11-12',
}

const ACCOUNTS = [
  { id: 'KE0595', name: 'KE0595', type: 'vehicle' },
  { id: 'LOAN', name: 'LOAN', type: 'loan' },
  { id: 'INVESTMENTS', name: 'INVESTMENTS', type: 'investment' },
]

const VEHICLES = [
  { id: 'KE0595', plateNumber: 'KE0595', accountId: 'KE0595', driverName: 'Driver' },
]

const app = initializeApp(
  {
    apiKey: 'demo-api-key',
    authDomain: `${PROJECT}.firebaseapp.com`,
    projectId: PROJECT,
    storageBucket: `${PROJECT}.appspot.com`,
    appId: '1:1:web:seed',
  },
  'lk-fleet-seed',
)
const auth = getAuth(app)
connectAuthEmulator(auth, AUTH_URL, { disableWarnings: true })
const db = getFirestore(app)
connectFirestoreEmulator(db, FIRESTORE_HOST, FIRESTORE_PORT)

/** Emulator owner-token write: bypasses rules, used only for the first admin. */
async function ownerSet(path, fields) {
  const res = await fetch(
    `http://${FIRESTORE_HOST}:${FIRESTORE_PORT}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`,
    {
      method: 'PATCH',
      headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields }),
    },
  )
  if (!res.ok) throw new Error(`owner write ${path} failed: ${res.status} ${await res.text()}`)
}

async function ensureAuthUser(user) {
  try {
    const cred = await signInWithEmailAndPassword(auth, user.email, user.password)
    return { uid: cred.user.uid, created: false }
  } catch {
    const cred = await createUserWithEmailAndPassword(auth, user.email, user.password)
    return { uid: cred.user.uid, created: true }
  }
}

async function main() {
  console.log(`Seeding ${PROJECT} emulators (auth ${AUTH_URL}, firestore ${FIRESTORE_HOST}:${FIRESTORE_PORT})`)

  // 1. Auth accounts (email/password) — idempotent.
  const uids = []
  for (const user of USERS) {
    const { uid, created } = await ensureAuthUser(user)
    uids.push({ ...user, uid })
    console.log(`  auth  ${created ? 'created' : 'exists '} ${user.email} (${uid})`)
  }
  const admin = uids.find((u) => u.role === 'admin')
  const manager = uids.find((u) => u.role === 'manager')
  const driver = uids.find((u) => u.role === 'driver')

  const now = new Date()

  // 2. First admin profile via owner token (rules only allow admins to write users).
  await ownerSet(`users/${admin.uid}`, {
    email: { stringValue: admin.email },
    displayName: { stringValue: admin.displayName },
    role: { stringValue: admin.role },
    vehicleId: { nullValue: null },
    isActive: { booleanValue: true },
    createdAt: { timestampValue: now.toISOString() },
    updatedAt: { timestampValue: now.toISOString() },
    createdBy: { stringValue: admin.uid },
    deletedAt: { nullValue: null },
  })
  console.log(`  seed  users/${admin.uid} (admin bootstrap via owner token)`)

  // 3. Sign in as the admin and write everything else through the client SDK.
  await signInWithEmailAndPassword(auth, admin.email, admin.password)

  for (const user of [manager, driver]) {
    await setDoc(doc(db, 'users', user.uid), {
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      vehicleId: user.vehicleId,
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: admin.uid,
      deletedAt: null,
    })
    console.log(`  seed  users/${user.uid} (${user.role})`)
  }

  for (const account of ACCOUNTS) {
    await setDoc(doc(db, 'accounts', account.id), {
      name: account.name,
      type: account.type,
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: admin.uid,
      deletedAt: null,
    })
    console.log(`  seed  accounts/${account.id}`)
  }

  for (const vehicle of VEHICLES) {
    await setDoc(doc(db, 'vehicles', vehicle.id), {
      plateNumber: vehicle.plateNumber,
      accountId: vehicle.accountId,
      driverName: vehicle.driverName,
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: admin.uid,
      deletedAt: null,
    })
    console.log(`  seed  vehicles/${vehicle.id}`)
  }

  await setDoc(doc(db, 'settings', 'fleetRates'), {
    ...RATES,
    updatedAt: serverTimestamp(),
    updatedBy: admin.uid,
    createdAt: serverTimestamp(),
    createdBy: admin.uid,
    deletedAt: null,
  })
  console.log('  seed  settings/fleetRates')

  await setDoc(doc(db, 'settings', 'fleetRates', 'rateHistory', `seed-${RATES.effectiveFrom}`), {
    ...RATES,
    changedAt: serverTimestamp(),
    changedBy: admin.uid,
  })
  console.log(`  seed  settings/fleetRates/rateHistory/seed-${RATES.effectiveFrom}`)

  // 4. Verify by reading back through the rules (as the signed-in admin).
  const problems = []
  for (const account of ACCOUNTS) {
    const snap = await getDoc(doc(db, 'accounts', account.id))
    if (!snap.exists()) problems.push(`accounts/${account.id} missing`)
  }
  for (const vehicle of VEHICLES) {
    const snap = await getDoc(doc(db, 'vehicles', vehicle.id))
    if (!snap.exists()) problems.push(`vehicles/${vehicle.id} missing`)
  }
  const rates = await getDoc(doc(db, 'settings', 'fleetRates'))
  if (!rates.exists() || rates.data().fuelEfficiencyKmPerLiter !== 15) {
    problems.push('settings/fleetRates missing or wrong')
  }
  const history = await getDocs(
    query(collection(db, 'settings', 'fleetRates', 'rateHistory'), orderBy('changedAt', 'desc')),
  )
  if (history.size < 1) problems.push('rateHistory empty')
  for (const user of uids) {
    const snap = await getDoc(doc(db, 'users', user.uid))
    if (!snap.exists() || snap.data().role !== user.role) {
      problems.push(`users/${user.uid} missing or wrong role`)
    }
  }
  if (problems.length > 0) {
    console.error('Seed verification failed:')
    for (const problem of problems) console.error(`  - ${problem}`)
    process.exit(1)
  }

  console.log('\nSeed verified (read back through Firestore rules as admin):')
  console.log(`  accounts: ${ACCOUNTS.map((a) => a.id).join(', ')}`)
  console.log(`  vehicles: ${VEHICLES.map((v) => v.id).join(', ')}`)
  console.log(`  settings/fleetRates: ${RATES.fuelEfficiencyKmPerLiter} km/L, LKR ${RATES.driverRatePerKmLkr}/km, LKR ${RATES.fuelPricePerLiterLkr}/L from ${RATES.effectiveFrom}`)
  console.log(`  rateHistory entries: ${history.size}`)
  console.log('\nSign-in credentials (emulator only):')
  for (const user of USERS) {
    console.log(`  ${user.role.padEnd(7)} ${user.email}  /  ${user.password}`)
  }
}

main()
  .then(async () => {
    // The Firestore gRPC channel keeps Node alive; close the app and exit clearly.
    await deleteApp(app).catch(() => undefined)
    process.exit(0)
  })
  .catch((error) => {
    console.error('Seed failed:', error)
    process.exit(1)
  })
