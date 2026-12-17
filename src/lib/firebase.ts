import { initializeApp, type FirebaseApp } from 'firebase/app'
import {
  connectAuthEmulator,
  getAuth,
  type Auth,
} from 'firebase/auth'
import {
  connectFirestoreEmulator,
  initializeFirestore,
  onSnapshotsInSync,
  persistentLocalCache,
  persistentMultipleTabManager,
  waitForPendingWrites,
  type Firestore,
} from 'firebase/firestore'
import {
  connectStorageEmulator,
  getStorage,
  type FirebaseStorage,
} from 'firebase/storage'

const env = import.meta.env

export const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY ?? '',
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN ?? '',
  projectId: env.VITE_FIREBASE_PROJECT_ID ?? '',
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET ?? '',
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID ?? '',
  appId: env.VITE_FIREBASE_APP_ID ?? '',
}

/** True only when a real project is configured; the app shows a setup screen otherwise. */
export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId,
)

export const useEmulators = env.VITE_USE_EMULATORS === 'true'

interface FirebaseBundle {
  app: FirebaseApp
  auth: Auth
  db: Firestore
  storage: FirebaseStorage
}

let bundle: FirebaseBundle | null = null

/**
 * Lazily initialises Firebase once. Firestore gets offline persistence so the
 * driver form keeps working on a weak connection and syncs on reconnect.
 */
export function getFirebase(): FirebaseBundle {
  if (!isFirebaseConfigured) {
    throw new Error('Firebase is not configured. Add VITE_FIREBASE_* values to .env.')
  }
  if (bundle) return bundle

  const app = initializeApp(firebaseConfig)
  const auth = getAuth(app)
  const db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  })
  const storage = getStorage(app)

  if (useEmulators) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
    connectFirestoreEmulator(db, '127.0.0.1', 8080)
    connectStorageEmulator(storage, '127.0.0.1', 9199)
  }

  bundle = { app, auth, db, storage }
  return bundle
}

export function getDb(): Firestore {
  return getFirebase().db
}

export function getAuthInstance(): Auth {
  return getFirebase().auth
}

export function getStorageInstance(): FirebaseStorage {
  return getFirebase().storage
}

export type ConnectionStatus = 'online' | 'offline' | 'syncing'

/**
 * Watches browser connectivity and Firestore pending writes/snapshot sync.
 * Guarded by `isFirebaseConfigured` so unconfigured setups never touch Firestore.
 */
export function watchConnectionStatus(cb: (status: ConnectionStatus) => void): () => void {
  const isBrowserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false

  if (typeof window === 'undefined') {
    cb('online')
    return () => undefined
  }

  let disposed = false
  let lastStatus: ConnectionStatus | null = null
  const emit = (next: ConnectionStatus) => {
    if (disposed || next === lastStatus) return
    lastStatus = next
    cb(next)
  }

  if (!isFirebaseConfigured) {
    emit(isBrowserOffline() ? 'offline' : 'online')
    const onOnline = () => emit('online')
    const onOffline = () => emit('offline')
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      disposed = true
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }

  const db = getDb()
  let checking = false
  let activeTimer: number | null = null

  const checkSync = () => {
    if (disposed) return
    if (isBrowserOffline()) {
      if (activeTimer !== null) {
        window.clearTimeout(activeTimer)
        activeTimer = null
      }
      emit('offline')
      return
    }
    if (checking) return
    checking = true
    let settled = false
    activeTimer = window.setTimeout(() => {
      activeTimer = null
      if (!settled && !disposed && !isBrowserOffline()) {
        emit('syncing')
      }
    }, 50)

    waitForPendingWrites(db)
      .then(() => {
        settled = true
        if (activeTimer !== null) {
          window.clearTimeout(activeTimer)
          activeTimer = null
        }
        checking = false
        if (disposed) return
        emit(isBrowserOffline() ? 'offline' : 'online')
      })
      .catch(() => {
        settled = true
        if (activeTimer !== null) {
          window.clearTimeout(activeTimer)
          activeTimer = null
        }
        checking = false
        if (!disposed && isBrowserOffline()) {
          emit('offline')
        }
      })
  }

  emit(isBrowserOffline() ? 'offline' : 'online')
  checkSync()

  const onOnline = () => checkSync()
  const onOffline = () => {
    if (activeTimer !== null) {
      window.clearTimeout(activeTimer)
      activeTimer = null
    }
    emit('offline')
  }

  window.addEventListener('online', onOnline)
  window.addEventListener('offline', onOffline)
  const unsubSnapshots = onSnapshotsInSync(db, () => {
    checkSync()
  })

  return () => {
    disposed = true
    if (activeTimer !== null) window.clearTimeout(activeTimer)
    window.removeEventListener('online', onOnline)
    window.removeEventListener('offline', onOffline)
    unsubSnapshots()
  }
}
