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
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="card animate-pop flex items-center gap-4 px-6 py-5 text-sm font-extrabold text-teal-950">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-300 via-orange-400 to-rose-400 text-base font-black text-white shadow-lg shadow-orange-400/40">LK</span>
        <span className="h-5 w-5 animate-spin rounded-full border-[3px] border-teal-200 border-t-teal-600" />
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
      <div className="card animate-pop relative w-full max-w-md overflow-hidden p-7">
        <span aria-hidden className="absolute inset-x-0 top-0 h-2 bg-gradient-to-r from-teal-500 via-emerald-400 to-amber-400" />
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-[1.3rem] bg-gradient-to-br from-amber-300 via-orange-400 to-rose-400 text-lg font-black text-white shadow-xl shadow-orange-400/40">
          LK
        </div>
        <h1 className="text-2xl font-black tracking-tight text-teal-950">{title}</h1>
        {body && <p className="mt-2 break-words text-sm leading-relaxed text-slate-600">{body}</p>}
        {children && <div className="mt-4 space-y-3 text-sm text-slate-600">{children}</div>}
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
        <code className="block rounded-2xl bg-teal-50 p-4 text-xs font-bold text-teal-900">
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
        <code className="block select-all break-all rounded-2xl bg-amber-50 p-4 text-xs font-bold text-amber-900">{firebaseUser?.uid}</code>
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
