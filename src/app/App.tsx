import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { homeFor, useAuth } from '@/app/authContext'
import { RequireAuth, RequireRole } from '@/app/guards'
import { Shell } from '@/app/Shell'
import { LogoMark } from '@/components/Logo'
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
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="card flex items-center gap-4 px-6 py-5 text-sm font-medium text-ink-700">
        <LogoMark />
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-line border-t-brand-600" />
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
    <div className="flex min-h-screen items-center justify-center px-4 py-8">
      <div className="card w-full max-w-md p-6 sm:p-8">
        <LogoMark size="h-12 w-12 text-base" />
        <h1 className="mt-5 text-xl font-semibold leading-snug text-ink-900">{title}</h1>
        {body && <p className="mt-2 break-words text-sm text-ink-500">{body}</p>}
        {children && <div className="mt-4 space-y-3 text-sm text-ink-500">{children}</div>}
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
        <code className="block rounded-lg bg-subtle p-4 font-mono text-xs text-ink-700 ring-1 ring-line">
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
        <code className="block select-all break-all rounded-lg bg-subtle p-4 font-mono text-xs text-ink-700 ring-1 ring-line">{firebaseUser?.uid}</code>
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
