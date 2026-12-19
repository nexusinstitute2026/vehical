import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { homeFor, useAuth } from '@/app/authContext'
import { RequireAuth, RequireRole } from '@/app/guards'
import { Shell } from '@/app/Shell'
import { PeriodProvider } from '@/app/PeriodProvider'
import { legacyRedirect } from '@/app/legacyRedirects'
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
const TransactionListPage = lazy(() =>
  import('@/features/transactions/TransactionListPage').then((m) => ({
    default: m.TransactionListPage,
  })),
)
const DriverReportPage = lazy(() =>
  import('@/features/driver/DriverReportPage').then((m) => ({ default: m.DriverReportPage })),
)
const DriversPage = lazy(() =>
  import('@/features/drivers/DriversPage').then((m) => ({ default: m.DriversPage })),
)
const VehiclesPage = lazy(() =>
  import('@/features/vehicles/VehiclesPage').then((m) => ({ default: m.VehiclesPage })),
)
const MoneyAccountsPage = lazy(() =>
  import('@/features/money-accounts/MoneyAccountsPage').then((m) => ({
    default: m.MoneyAccountsPage,
  })),
)
const CategoriesPage = lazy(() =>
  import('@/features/categories/CategoriesPage').then((m) => ({
    default: m.CategoriesPage,
  })),
)
const DriverAccountPage = lazy(() =>
  import('@/features/driver-account/DriverAccountPage').then((m) => ({
    default: m.DriverAccountPage,
  })),
)
const LoansPage = lazy(() =>
  import('@/features/loans/LoansPage').then((m) => ({ default: m.LoansPage })),
)
const RemindersPage = lazy(() =>
  import('@/features/reminders/RemindersPage').then((m) => ({ default: m.RemindersPage })),
)
const CheckDataPage = lazy(() =>
  import('@/features/check/CheckDataPage').then((m) => ({ default: m.CheckDataPage })),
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
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-line border-t-primary" />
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
        <h1 className="mt-5 font-display text-2xl font-medium text-ink-900">{title}</h1>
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
  const { status, profile } = useAuth()
  const { applyDefaultLang } = useI18n()

  useEffect(() => {
    if (!isFirebaseConfigured || status !== 'signedIn') return
    // Phase 11: a driver defaults to Sinhala (DriverLanguageDefault below),
    // not to the owner's stored default language.
    if (profile?.role === 'driver') return
    try {
      return watchPreferences(
        (prefs) => applyDefaultLang(prefs.defaultLanguage),
        () => undefined,
      )
    } catch {
      return undefined
    }
  }, [status, profile?.role, applyDefaultLang])

  return null
}

/**
 * Phase 11: a driver login opens in Sinhala by default. applyDefaultLang
 * does not save a preference, so an explicit EN/සිං toggle by the driver
 * (which does save) always wins on later visits.
 */
function DriverLanguageDefault() {
  const { status, profile } = useAuth()
  const { applyDefaultLang } = useI18n()

  useEffect(() => {
    if (status === 'signedIn' && profile?.role === 'driver') {
      applyDefaultLang('si')
    }
  }, [status, profile?.role, applyDefaultLang])

  return null
}

function HomeRedirect() {
  const { profile } = useAuth()
  if (!profile) return null
  if (profile.role === 'driver') return <Navigate to="/daily/add" replace />
  return <DashboardPage />
}

/** Old URLs (/entry, /logs, /ledger, ...) redirect to the new structure. */
function LegacyRedirect() {
  const location = useLocation()
  const target = legacyRedirect(location.pathname, location.search)
  return <Navigate to={target ?? '/'} replace />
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
      <DriverLanguageDefault />
      <PeriodProvider>
      <Routes>
        <Route path="/login" element={<Navigate to={homeFor(profile!.role)} replace />} />
        <Route element={<RequireAuth />}>
          <Route element={<Shell />}>
            <Route index element={<HomeRedirect />} />
            <Route
              path="daily"
              element={
                <RequireRole roles={[...managerRoles]}>
                  <VehicleLogsPage />
                </RequireRole>
              }
            />
            <Route path="daily/add" element={<DailyEntryPage />} />
            <Route
              path="daily/:logId/edit"
              element={
                <RequireRole roles={[...managerRoles]}>
                  <DailyEntryPage />
                </RequireRole>
              }
            />
            <Route
              path="expenses"
              element={
                <RequireRole roles={[...managerRoles]}>
                  <TransactionListPage kind="expenses" />
                </RequireRole>
              }
            />
            <Route
              path="expenses/new"
              element={
                <RequireRole roles={[...managerRoles]}>
                  <TransactionFormPage presetType="expense" />
                </RequireRole>
              }
            />
            <Route
              path="other-income"
              element={
                <RequireRole roles={[...managerRoles]}>
                  <TransactionListPage kind="otherIncome" />
                </RequireRole>
              }
            />
            <Route
              path="other-income/new"
              element={
                <RequireRole roles={[...managerRoles]}>
                  <TransactionFormPage presetType="income" />
                </RequireRole>
              }
            />
            <Route
              path="accounts"
              element={
                <RequireRole roles={[...managerRoles]}>
                  <LedgerPage />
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
            <Route path="driver-fuel" element={<DriverReportPage />} />
            <Route
              path="drivers"
              element={
                <RequireRole roles={[...managerRoles]}>
                  <DriversPage />
                </RequireRole>
              }
            />
            <Route
              path="vehicles"
              element={
                <RequireRole roles={[...managerRoles]}>
                  <VehiclesPage />
                </RequireRole>
              }
            />
            <Route
              path="money-accounts"
              element={
                <RequireRole roles={[...managerRoles]}>
                  <MoneyAccountsPage />
                </RequireRole>
              }
            />
            <Route
              path="categories"
              element={
                <RequireRole roles={[...managerRoles]}>
                  <CategoriesPage />
                </RequireRole>
              }
            />
            <Route
              path="driver-account"
              element={
                <RequireRole roles={[...managerRoles]}>
                  <DriverAccountPage />
                </RequireRole>
              }
            />
            <Route
              path="loans"
              element={
                <RequireRole roles={[...managerRoles]}>
                  <LoansPage />
                </RequireRole>
              }
            />
            <Route
              path="reminders"
              element={
                <RequireRole roles={[...managerRoles]}>
                  <RemindersPage />
                </RequireRole>
              }
            />
            <Route
              path="check-data"
              element={
                <RequireRole roles={[...managerRoles]}>
                  <CheckDataPage />
                </RequireRole>
              }
            />
            {/* Import lives inside Settings (Phase 6); old URL lands on its tab. */}
            <Route
              path="settings/import"
              element={<Navigate to="/settings?tab=import" replace />}
            />
            <Route
              path="settings"
              element={
                <RequireRole roles={['admin']}>
                  <SettingsPage />
                </RequireRole>
              }
            />
            {/* Legacy URLs redirect to the new structure, query preserved. */}
            <Route path="entry" element={<LegacyRedirect />} />
            <Route path="logs" element={<LegacyRedirect />} />
            <Route path="logs/:logId/edit" element={<LegacyRedirect />} />
            <Route path="ledger" element={<LegacyRedirect />} />
            <Route path="transactions/new" element={<LegacyRedirect />} />
            <Route path="driver-report" element={<LegacyRedirect />} />
            <Route path="import" element={<LegacyRedirect />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Route>
      </Routes>
      </PeriodProvider>
    </Suspense>
  )
}
