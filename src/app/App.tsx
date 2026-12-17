import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { homeFor, useAuth } from '@/app/authContext'
import { RequireAuth, RequireRole } from '@/app/guards'
import { Shell } from '@/app/Shell'
import { isFirebaseConfigured } from '@/lib/firebase'
import { useI18n } from '@/lib/i18n'
import { watchPreferences } from '@/services/settings'

const LoginPage = lazy(() =>
  import('@/features/auth/LoginPage').then((m) => ({ default: m.LoginPage })),
)
const DashboardPage = lazy(() =>
  import('@/features/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage })),
)
const DailyEntryPage = lazy(() =>
  import('@/features/entry/DailyEntryPage').then((m) => ({ default: m.DailyEntryPage })),
)
const VehicleLogsPage = lazy(() =>
  import('@/features/logs/VehicleLogsPage').then((m) => ({ default: m.VehicleLogsPage })),
)
const LedgerPage = lazy(() =>
  import('@/features/ledger/LedgerPage').then((m) => ({ default: m.LedgerPage })),
)
const TransactionFormPage = lazy(() =>
  import('@/features/transactions/TransactionFormPage').then((m) => ({
    default: m.TransactionFormPage,
  })),
)
const DriverReportPage = lazy(() =>
  import('@/features/driver/DriverReportPage').then((m) => ({ default: m.DriverReportPage })),
)
const ImportPage = lazy(() =>
  import('@/features/import/ImportPage').then((m) => ({ default: m.ImportPage })),
)
const SettingsPage = lazy(() =>
  import('@/features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })),
)

function Splash() {
  const { t } = useI18n()
  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-50 px-4">
      <div className="flex items-center gap-3 text-sm text-zinc-500">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-zinc-300 border-t-brand-700" />
        {t('common.loading')}
      </div>
    </div>
  )
}

function MessageScreen({
  title,
  body,
  children,
}: {
  title: string
  body?: string
  children?: ReactNode
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-50 px-4">
      <div className="card w-full max-w-md p-6">
        <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-brand-700 text-sm font-black text-white">
          LK
        </div>
        <h1 className="text-lg font-semibold tracking-tight text-zinc-900">{title}</h1>
        {body && <p className="mt-2 break-words text-sm leading-relaxed text-zinc-600">{body}</p>}
        {children && <div className="mt-4 space-y-3 text-sm text-zinc-600">{children}</div>}
      </div>
    </div>
  )
}

function GateScreens() {
  const { status, errorMessage, firebaseUser, signOut } = useAuth()
  const { t } = useI18n()

  if (status === 'unconfigured') {
    return (
      <MessageScreen title={t('auth.configMissing')} body={t('auth.configHelp')}>
        <code className="block rounded-lg bg-zinc-100 p-3 text-xs">
          VITE_FIREBASE_API_KEY
          <br />
          VITE_FIREBASE_AUTH_DOMAIN
          <br />
          VITE_FIREBASE_PROJECT_ID
          <br />
          VITE_FIREBASE_STORAGE_BUCKET
          <br />
          VITE_FIREBASE_MESSAGING_SENDER_ID
          <br />
          VITE_FIREBASE_APP_ID
        </code>
        <p>{t('auth.configCopy')}</p>
      </MessageScreen>
    )
  }
  if (status === 'error') {
    return <MessageScreen title={t('common.error')} body={errorMessage ?? undefined} />
  }
  if (status === 'no-profile') {
    return (
      <MessageScreen title={t('auth.noProfile')} body={t('auth.noProfileHelp')}>
        <code className="block select-all rounded-lg bg-zinc-100 p-3 text-xs">{firebaseUser?.uid}</code>
        <button type="button" className="btn-secondary" onClick={() => void signOut()}>
          {t('common.logout')}
        </button>
      </MessageScreen>
    )
  }
  if (status === 'inactive') {
    return (
      <MessageScreen title={t('auth.inactive')}>
        <button type="button" className="btn-secondary" onClick={() => void signOut()}>
          {t('common.logout')}
        </button>
      </MessageScreen>
    )
  }
  return null
}

/** Subscribes to Firestore default language only when Firebase is configured & user is signed in. */
function PreferencesSync() {
  const { status } = useAuth()
  const { applyDefaultLang } = useI18n()

  useEffect(() => {
    if (!isFirebaseConfigured || status !== 'signedIn') return
    try {
      return watchPreferences(
        (prefs) => applyDefaultLang(prefs.defaultLanguage),
        () => undefined,
      )
    } catch {
      return undefined
    }
  }, [status, applyDefaultLang])

  return null
}

function HomeRedirect() {
  const { profile } = useAuth()
  if (!profile) return null
  if (profile.role === 'driver') return <Navigate to="/entry" replace />
  return <DashboardPage />
}

export default function App() {
  const { status, profile } = useAuth()

  if (status !== 'signedIn') {
    if (status === 'signedOut') {
      return (
        <Suspense fallback={<Splash />}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="*" element={<Navigate to="/login" replace />} />
          </Routes>
        </Suspense>
      )
    }
    if (status === 'loading') return <Splash />
    return <GateScreens />
  }

  const managerRoles = ['admin', 'manager'] as const

  return (
    <Suspense fallback={<Splash />}>
      <PreferencesSync />
      <Routes>
        <Route path="/login" element={<Navigate to={homeFor(profile!.role)} replace />} />
        <Route element={<RequireAuth />}>
          <Route element={<Shell />}>
            <Route index element={<HomeRedirect />} />
            <Route path="entry" element={<DailyEntryPage />} />
            <Route
              path="logs"
              element={
                <RequireRole roles={[...managerRoles]}>
                  <VehicleLogsPage />
                </RequireRole>
              }
            />
            <Route
              path="logs/:logId/edit"
              element={
                <RequireRole roles={[...managerRoles]}>
                  <DailyEntryPage />
                </RequireRole>
              }
            />
            <Route
              path="ledger"
              element={
                <RequireRole roles={[...managerRoles]}>
                  <LedgerPage />
                </RequireRole>
              }
            />
            <Route
              path="transactions/new"
              element={
                <RequireRole roles={[...managerRoles]}>
                  <TransactionFormPage />
                </RequireRole>
              }
            />
            <Route
              path="transactions/:txnId/edit"
              element={
                <RequireRole roles={[...managerRoles]}>
                  <TransactionFormPage />
                </RequireRole>
              }
            />
            <Route path="driver-report" element={<DriverReportPage />} />
            <Route
              path="import"
              element={
                <RequireRole roles={['admin']}>
                  <ImportPage />
                </RequireRole>
              }
            />
            <Route
              path="settings"
              element={
                <RequireRole roles={['admin']}>
                  <SettingsPage />
                </RequireRole>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Route>
      </Routes>
    </Suspense>
  )
}
