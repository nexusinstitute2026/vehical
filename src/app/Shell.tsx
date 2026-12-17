import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '@/app/authContext'
import { LanguageToggle } from '@/app/LanguageToggle'
import { Icon, type IconName } from '@/components/icons'
import { LogoMark } from '@/components/Logo'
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
      pillClass: 'bg-warning-soft text-warning',
      dotClass: 'bg-warning',
      fullKey: 'common.offline',
      shortKey: 'common.offlineShort',
    }
  }
  if (status === 'syncing') {
    return {
      pillClass: 'bg-info-soft text-info',
      dotClass: 'bg-info animate-pulse',
      fullKey: 'common.syncing',
      shortKey: 'common.syncingShort',
    }
  }
  return {
    pillClass: 'bg-success-soft text-success',
    dotClass: 'bg-success',
    fullKey: 'common.online',
    shortKey: 'common.onlineShort',
  }
}

function initials(name: string): string {
  const parts = name.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean)
  const letters = parts.slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '')
  return letters.join('') || 'LK'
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
        `relative flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${
          isActive ? 'bg-sidebar-hover text-white' : 'text-white/65 hover:bg-sidebar-hover hover:text-white'
        }`
      }
    >
      {({ isActive }) => (
        <>
          {isActive && (
            <span aria-hidden className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full bg-brand-400" />
          )}
          <Icon name={item.icon} className="h-5 w-5 shrink-0" />
          <span className="min-w-0 truncate">{t(item.label)}</span>
        </>
      )}
    </NavLink>
  )

  return (
    <div className="flex min-h-screen">
      {/* ---------- Desktop sidebar ---------- */}
      <aside className="sticky top-0 hidden h-screen w-[248px] shrink-0 flex-col bg-sidebar text-white lg:flex print:hidden">
        <NavLink to={home} className="flex items-center gap-3 px-5 py-5">
          <LogoMark />
          <span className="min-w-0">
            <span className="block truncate text-[15px] font-semibold leading-snug">
              {t('app.name')}
            </span>
            <span className="block truncate text-xs text-white/50">{t('app.company')}</span>
          </span>
        </NavLink>

        <nav aria-label={t('nav.sections')} className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-2">
          {items.map(sidebarLink)}
        </nav>

        <div className="border-t border-white/10 p-4">
          <div className="flex items-center gap-3 px-1">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs font-semibold text-white">
              {initials(displayName)}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{displayName}</p>
              <p className="truncate text-xs text-white/50">
                {t(`settings.role.${profile.role}`)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void signOut()}
            className="mt-3 flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 text-sm font-medium text-white/65 transition-colors duration-150 hover:bg-sidebar-hover hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
          >
            <Icon name="logout" className="h-5 w-5" />
            {t('common.logout')}
          </button>
        </div>
      </aside>

      {/* ---------- Main column ---------- */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-14 items-center gap-2 border-b border-line bg-white px-4 py-2 sm:gap-3 sm:px-6 print:hidden">
          <NavLink to={home} className="flex shrink-0 items-center gap-2.5 lg:hidden">
            <LogoMark size="h-9 w-9 text-[13px]" />
            <span className="hidden min-[420px]:block">
              <span className="block text-sm font-semibold leading-snug text-ink-900">
                {t('app.name')}
              </span>
              <span className="block text-xs leading-snug text-ink-500">{t('app.company')}</span>
            </span>
          </NavLink>
          <p className="hidden items-center gap-2.5 text-sm text-ink-500 lg:flex">
            {t('app.tagline')}
            <span className="rounded-md border border-line bg-subtle px-2 py-0.5 text-xs font-medium text-ink-700">
              KE0595
            </span>
          </p>

          <div className="ml-auto flex min-w-0 items-center gap-2 sm:gap-3">
            <span
              role="status"
              aria-live="polite"
              className={`pill shrink-0 ${meta.pillClass}`}
              title={t(meta.fullKey)}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} aria-hidden />
              <span className="hidden md:inline">{t(meta.fullKey)}</span>
              <span className="md:hidden">{t(meta.shortKey)}</span>
            </span>
            <span className="rounded-md border border-line bg-subtle px-2 py-0.5 text-xs font-medium text-ink-700 lg:hidden">
              KE0595
            </span>
            <LanguageToggle />
            <span
              className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-full bg-subtle text-xs font-semibold text-ink-700 ring-1 ring-line sm:flex"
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
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-ink-500 transition-colors duration-150 hover:bg-subtle hover:text-ink-900 focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-600/25 lg:hidden"
            >
              <Icon name="logout" className="h-5 w-5" />
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 pb-28 pt-6 sm:px-6 lg:px-8 lg:pb-12">
          <Outlet />
        </main>
      </div>

      {/* ---------- Phone bottom navigation ---------- */}
      <nav
        aria-label={t('nav.sections')}
        className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white lg:hidden print:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="mx-auto flex max-w-md items-stretch">
          {primary.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `flex min-h-14 flex-1 flex-col items-center justify-center gap-1 px-1 py-1.5 text-[11px] font-medium leading-snug transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-600 ${
                  isActive ? 'text-brand-700' : 'text-ink-500 hover:text-ink-900'
                }`
              }
            >
              <Icon name={item.icon} className="h-5 w-5" />
              <span className="w-full truncate text-center">{t(item.label)}</span>
            </NavLink>
          ))}
          {overflow.length > 0 && (
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen(true)}
              className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-1 px-1 py-1.5 text-[11px] font-medium leading-snug transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-600 ${
                overflowActive ? 'text-brand-700' : 'text-ink-500 hover:text-ink-900'
              }`}
            >
              <Icon name="more" className="h-5 w-5" />
              <span>{t('nav.more')}</span>
            </button>
          )}
        </div>
      </nav>

      {/* ---------- "More" sheet ---------- */}
      {moreOpen && overflow.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-ink-900/50 lg:hidden print:hidden"
          onClick={() => setMoreOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('nav.more')}
            className="w-full max-w-md rounded-t-xl bg-white p-5 shadow-xl"
            onClick={(event) => event.stopPropagation()}
            style={{ paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom))' }}
          >
            <div className="mb-4 flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-subtle text-sm font-semibold text-ink-700 ring-1 ring-line">
                {initials(displayName)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-ink-900">{displayName}</p>
                <p className="text-xs text-ink-500">{t(`settings.role.${profile.role}`)}</p>
              </div>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={() => setMoreOpen(false)}
                className="flex h-10 w-10 items-center justify-center rounded-lg text-ink-500 transition-colors duration-150 hover:bg-subtle hover:text-ink-900 focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-600/25"
              >
                <Icon name="x" className="h-5 w-5" />
              </button>
            </div>
            <div className="flex flex-col gap-1">
              {overflow.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setMoreOpen(false)}
                  className={({ isActive }) =>
                    `flex min-h-12 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-600/25 ${
                      isActive ? 'bg-brand-50 text-brand-700' : 'text-ink-700 hover:bg-subtle'
                    }`
                  }
                >
                  <Icon name={item.icon} className="h-5 w-5 shrink-0" />
                  <span>{t(item.label)}</span>
                </NavLink>
              ))}
            </div>
            <button type="button" onClick={() => void signOut()} className="btn-secondary mt-4 w-full">
              <Icon name="logout" className="h-4 w-4" />
              {t('common.logout')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
