import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '@/app/authContext'
import { LanguageToggle } from '@/app/LanguageToggle'
import { Icon, type IconName } from '@/components/icons'
import { useConnectionStatus } from '@/hooks/useConnectionStatus'
import type { ConnectionStatus } from '@/lib/firebase'
import { useI18n, type MessageKey } from '@/lib/i18n'
import type { Role } from '@/types/models'

interface NavItem {
  to: string
  label: MessageKey
  icon: IconName
  roles: Role[]
  end?: boolean
}

const NAV: NavItem[] = [
  { to: '/', label: 'nav.dashboard', icon: 'dashboard', roles: ['admin', 'manager'], end: true },
  { to: '/entry', label: 'nav.entry', icon: 'entry', roles: ['admin', 'manager', 'driver'] },
  { to: '/logs', label: 'nav.logs', icon: 'truck', roles: ['admin', 'manager'] },
  { to: '/ledger', label: 'nav.ledger', icon: 'ledger', roles: ['admin', 'manager'] },
  {
    to: '/transactions/new',
    label: 'nav.addTransaction',
    icon: 'plus',
    roles: ['admin', 'manager'],
  },
  {
    to: '/driver-report',
    label: 'nav.driverReport',
    icon: 'driver',
    roles: ['admin', 'manager', 'driver'],
  },
  { to: '/import', label: 'nav.import', icon: 'import', roles: ['admin'] },
  { to: '/settings', label: 'nav.settings', icon: 'settings', roles: ['admin'] },
]

/** The four destinations that earn a permanent spot in the phone bottom bar. */
const MOBILE_PRIMARY = ['/', '/entry', '/ledger', '/logs']

function statusMeta(status: ConnectionStatus): {
  pillClass: string
  dotClass: string
  fullKey: MessageKey
  shortKey: MessageKey
} {
  if (status === 'offline') {
    return {
      pillClass: 'bg-amber-100 text-amber-900 ring-1 ring-amber-200',
      dotClass: 'bg-amber-500',
      fullKey: 'common.offline',
      shortKey: 'common.offlineShort',
    }
  }
  if (status === 'syncing') {
    return {
      pillClass: 'bg-sky-100 text-sky-900 ring-1 ring-sky-200',
      dotClass: 'bg-sky-500 animate-pulse',
      fullKey: 'common.syncing',
      shortKey: 'common.syncingShort',
    }
  }
  return {
    pillClass: 'bg-emerald-100 text-emerald-900 ring-1 ring-emerald-200',
    dotClass: 'bg-emerald-500',
    fullKey: 'common.online',
    shortKey: 'common.onlineShort',
  }
}

function initials(name: string): string {
  const parts = name.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean)
  const letters = parts.slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '')
  return letters.join('') || 'LK'
}

function LogoMark({ size = 'h-11 w-11 text-base' }: { size?: string }) {
  return (
    <span
      aria-hidden
      className={`relative flex ${size} shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-br from-amber-300 via-orange-400 to-rose-400 font-black tracking-tight text-white shadow-lg shadow-orange-400/40 ring-2 ring-white/60`}
    >
      LK
      <span className="absolute -right-2 -top-3 h-6 w-6 rounded-full bg-white/35 blur-[2px]" />
    </span>
  )
}

export function Shell() {
  const { profile, signOut } = useAuth()
  const { t } = useI18n()
  const connectionStatus = useConnectionStatus()
  const location = useLocation()
  const [moreOpen, setMoreOpen] = useState(false)

  useEffect(() => {
    if (!moreOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [moreOpen])

  if (!profile) return null

  const items = NAV.filter((item) => item.roles.includes(profile.role))
  const meta = statusMeta(connectionStatus)
  const displayName = profile.displayName || profile.email
  const home = profile.role === 'driver' ? '/entry' : '/'

  const primary =
    profile.role === 'driver'
      ? items
      : MOBILE_PRIMARY.map((to) => items.find((item) => item.to === to)).filter(
          (item): item is NavItem => Boolean(item),
        )
  const overflow = items.filter((item) => !primary.includes(item))
  const overflowActive = overflow.some(
    (item) => location.pathname === item.to || location.pathname.startsWith(`${item.to}/`),
  )

  const sidebarLink = (item: NavItem) => (
    <NavLink
      key={item.to}
      to={item.to}
      end={item.end}
      className={({ isActive }) =>
        `group flex min-h-12 items-center gap-3 rounded-2xl px-3.5 text-sm font-bold transition duration-200 focus:outline-none focus-visible:ring-4 focus-visible:ring-amber-300/70 ${
          isActive
            ? 'bg-white text-teal-900 shadow-lg shadow-teal-950/25'
            : 'text-teal-50/85 hover:bg-white/15 hover:text-white'
        }`
      }
    >
      {({ isActive }) => (
        <>
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition ${
              isActive
                ? 'bg-gradient-to-br from-amber-300 to-orange-400 text-white shadow-md shadow-orange-400/40'
                : 'bg-white/15 text-teal-50 group-hover:bg-white/25'
            }`}
          >
            <Icon name={item.icon} className="h-5 w-5" />
          </span>
          <span className="min-w-0 truncate">{t(item.label)}</span>
          {isActive && <Icon name="chevronRight" className="ml-auto h-4 w-4 text-orange-500" />}
        </>
      )}
    </NavLink>
  )

  return (
    <div className="min-h-screen">
      <div className="mx-auto flex max-w-[1440px]">
        {/* ---------- Desktop sidebar ---------- */}
        <aside className="sticky top-0 hidden h-screen w-72 shrink-0 p-4 pr-0 lg:block print:hidden">
          <div className="relative flex h-full flex-col overflow-hidden rounded-[2rem] bg-gradient-to-b from-teal-700 via-teal-600 to-emerald-600 p-5 text-white shadow-2xl shadow-teal-900/30">
            <span
              aria-hidden
              className="absolute -right-16 -top-16 h-48 w-48 rounded-full bg-amber-300/30 blur-2xl"
            />
            <span
              aria-hidden
              className="absolute -bottom-20 -left-16 h-52 w-52 rounded-full bg-sky-300/25 blur-2xl"
            />
            <NavLink to={home} className="relative flex items-center gap-3">
              <LogoMark size="h-12 w-12 text-lg" />
              <span className="min-w-0">
                <span className="block truncate text-lg font-black leading-tight tracking-tight">
                  {t('app.name')}
                </span>
                <span className="block truncate text-xs font-bold text-teal-100/90">
                  {t('app.company')} · {t('app.tagline')}
                </span>
              </span>
            </NavLink>

            <nav
              aria-label={t('nav.sections')}
              className="relative mt-8 flex flex-1 flex-col gap-1.5 overflow-y-auto"
            >
              {items.map(sidebarLink)}
            </nav>

            <div className="relative mt-6 rounded-3xl bg-white/15 p-4 ring-1 ring-white/25 backdrop-blur">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-300 to-cyan-400 text-sm font-black text-sky-950 shadow-md shadow-sky-900/20">
                  {initials(displayName)}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-extrabold">{displayName}</p>
                  <p className="truncate text-xs font-semibold text-teal-100/90">
                    {t(`settings.role.${profile.role}`)}
                  </p>
                </div>
              </div>
              <p className="mt-3 flex items-center gap-1.5 text-[11px] font-bold text-teal-50/90" role="status">
                <span className={`h-2 w-2 shrink-0 rounded-full ${meta.dotClass}`} aria-hidden />
                {t(meta.fullKey)}
              </p>
              <button
                type="button"
                onClick={() => void signOut()}
                className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl bg-white font-extrabold text-teal-900 shadow-md shadow-teal-950/20 transition hover:bg-amber-100 focus:outline-none focus-visible:ring-4 focus-visible:ring-amber-300/70 active:scale-[0.98]"
              >
                <Icon name="logout" className="h-4.5 w-4.5" />
                {t('common.logout')}
              </button>
            </div>
          </div>
        </aside>

        {/* ---------- Main column ---------- */}
        <div className="min-w-0 flex-1">
          <header className="sticky top-0 z-30 px-3 pt-3 sm:px-5 lg:px-8 lg:pt-5 print:hidden">
            <div className="flex items-center gap-2 rounded-[1.6rem] border border-white/70 bg-white/80 px-3 py-2.5 shadow-[0_16px_40px_-22px_rgba(4,80,64,0.45)] ring-1 ring-teal-900/5 backdrop-blur-xl sm:gap-3 sm:px-4">
              <NavLink to={home} className="flex shrink-0 items-center gap-2.5 lg:hidden">
                <LogoMark size="h-10 w-10 text-sm" />
                <span className="hidden min-[420px]:block">
                  <span className="block text-sm font-black leading-tight tracking-tight text-teal-950">
                    {t('app.name')}
                  </span>
                  <span className="block text-[11px] font-bold leading-tight text-teal-900/55">
                    {t('app.company')}
                  </span>
                </span>
              </NavLink>
              <p className="hidden truncate text-sm font-extrabold text-teal-950 lg:block">
                {t('app.tagline')}
                <span className="ml-2 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-black tracking-wide text-amber-900 ring-1 ring-amber-200">
                  KE0595
                </span>
              </p>

              <div className="ml-auto flex min-w-0 items-center gap-1.5 sm:gap-2.5">
                <span
                  role="status"
                  aria-live="polite"
                  className={`pill shrink-0 ${meta.pillClass}`}
                  title={t(meta.fullKey)}
                >
                  <span className={`h-2 w-2 rounded-full ${meta.dotClass}`} aria-hidden />
                  <span className="hidden md:inline">{t(meta.fullKey)}</span>
                  <span className="md:hidden">{t(meta.shortKey)}</span>
                </span>
                <LanguageToggle />
                <span
                  className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-400 to-cyan-500 text-xs font-black text-white shadow-md shadow-sky-500/30 sm:flex"
                  title={`${displayName} · ${t(`settings.role.${profile.role}`)}`}
                  aria-hidden
                >
                  {initials(displayName)}
                </span>
                <button
                  type="button"
                  onClick={() => void signOut()}
                  aria-label={t('common.logout')}
                  title={t('common.logout')}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-teal-900/70 transition hover:bg-rose-50 hover:text-rose-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-amber-300/70 lg:hidden"
                >
                  <Icon name="logout" className="h-5 w-5" />
                </button>
              </div>
            </div>
          </header>

          <main className="px-4 pb-32 pt-5 sm:px-6 lg:px-8 lg:pb-12 lg:pt-6">
            <Outlet />
          </main>
        </div>
      </div>

      {/* ---------- Phone bottom navigation ---------- */}
      <nav
        aria-label={t('nav.sections')}
        className="fixed inset-x-3 bottom-3 z-40 lg:hidden print:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="mx-auto flex max-w-md items-stretch gap-1 rounded-[1.9rem] border border-white/80 bg-white/92 p-1.5 shadow-[0_24px_50px_-18px_rgba(4,60,48,0.55)] ring-1 ring-teal-900/10 backdrop-blur-xl">
          {primary.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-[1.45rem] px-1 text-[10px] font-extrabold leading-tight transition focus:outline-none focus-visible:ring-4 focus-visible:ring-amber-300/70 ${
                  isActive
                    ? 'bg-gradient-to-br from-teal-600 to-emerald-500 text-white shadow-lg shadow-emerald-600/35'
                    : 'text-teal-950/60 hover:bg-teal-50 hover:text-teal-900'
                }`
              }
            >
              <Icon name={item.icon} className="h-6 w-6" />
              <span className="w-full truncate text-center">{t(item.label)}</span>
            </NavLink>
          ))}
          {overflow.length > 0 && (
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen(true)}
              className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-[1.45rem] px-1 text-[10px] font-extrabold leading-tight transition focus:outline-none focus-visible:ring-4 focus-visible:ring-amber-300/70 ${
                overflowActive
                  ? 'bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-lg shadow-orange-500/35'
                  : 'text-teal-950/60 hover:bg-amber-50 hover:text-teal-900'
              }`}
            >
              <Icon name="more" className="h-6 w-6" />
              <span>{t('nav.more')}</span>
            </button>
          )}
        </div>
      </nav>

      {/* ---------- "More" sheet ---------- */}
      {moreOpen && overflow.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-teal-950/45 p-3 backdrop-blur-sm lg:hidden print:hidden"
          onClick={() => setMoreOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('nav.more')}
            className="animate-sheet w-full max-w-md rounded-[2rem] bg-white p-5 shadow-2xl shadow-teal-950/40"
            onClick={(event) => event.stopPropagation()}
            style={{ paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom))' }}
          >
            <div className="mx-auto mb-4 h-1.5 w-12 rounded-full bg-teal-900/15" aria-hidden />
            <div className="mb-4 flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-400 to-cyan-500 text-sm font-black text-white shadow-md shadow-sky-500/30">
                {initials(displayName)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-extrabold text-teal-950">{displayName}</p>
                <p className="text-xs font-bold text-teal-900/55">
                  {t(`settings.role.${profile.role}`)}
                </p>
              </div>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={() => setMoreOpen(false)}
                className="flex h-10 w-10 items-center justify-center rounded-2xl bg-teal-50 text-teal-900 transition hover:bg-teal-100 focus:outline-none focus-visible:ring-4 focus-visible:ring-amber-300/70"
              >
                <Icon name="x" className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {overflow.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setMoreOpen(false)}
                  className={({ isActive }) =>
                    `flex min-h-[4.5rem] flex-col items-start justify-center gap-2 rounded-3xl p-4 text-sm font-extrabold transition focus:outline-none focus-visible:ring-4 focus-visible:ring-amber-300/70 ${
                      isActive
                        ? 'bg-gradient-to-br from-teal-600 to-emerald-500 text-white shadow-lg shadow-emerald-600/35'
                        : 'bg-teal-50/80 text-teal-950 hover:bg-amber-50'
                    }`
                  }
                >
                  <Icon name={item.icon} className="h-6 w-6" />
                  <span>{t(item.label)}</span>
                </NavLink>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void signOut()}
              className="btn-secondary mt-4 w-full"
            >
              <Icon name="logout" className="h-4 w-4" />
              {t('common.logout')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
