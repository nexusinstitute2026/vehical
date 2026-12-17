import { NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '@/app/authContext'
import { LanguageToggle } from '@/app/LanguageToggle'
import { useConnectionStatus } from '@/hooks/useConnectionStatus'
import type { ConnectionStatus } from '@/lib/firebase'
import { useI18n, type MessageKey } from '@/lib/i18n'
import type { Role } from '@/types/models'

interface NavItem {
  to: string
  label: MessageKey
  roles: Role[]
  end?: boolean
}

const NAV: NavItem[] = [
  { to: '/', label: 'nav.dashboard', roles: ['admin', 'manager'], end: true },
  { to: '/entry', label: 'nav.entry', roles: ['admin', 'manager', 'driver'] },
  { to: '/logs', label: 'nav.logs', roles: ['admin', 'manager'] },
  { to: '/ledger', label: 'nav.ledger', roles: ['admin', 'manager'] },
  { to: '/transactions/new', label: 'nav.addTransaction', roles: ['admin', 'manager'] },
  { to: '/driver-report', label: 'nav.driverReport', roles: ['admin', 'manager', 'driver'] },
  { to: '/import', label: 'nav.import', roles: ['admin'] },
  { to: '/settings', label: 'nav.settings', roles: ['admin'] },
]

function navClasses(active: boolean, mobile = false): string {
  const base = mobile
    ? 'shrink-0 rounded-full px-3.5 py-2 text-sm font-medium transition'
    : 'flex min-h-10 items-center rounded-lg px-3 text-sm font-medium transition'
  return active
    ? `${base} bg-brand-700 text-white`
    : `${base} text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900`
}

function statusMeta(status: ConnectionStatus): {
  pillClass: string
  dotClass: string
  fullKey: MessageKey
  shortKey: MessageKey
} {
  if (status === 'offline') {
    return {
      pillClass: 'bg-amber-100 text-amber-900',
      dotClass: 'bg-amber-500',
      fullKey: 'common.offline',
      shortKey: 'common.offlineShort',
    }
  }
  if (status === 'syncing') {
    return {
      pillClass: 'bg-sky-100 text-sky-900',
      dotClass: 'bg-sky-500 animate-pulse',
      fullKey: 'common.syncing',
      shortKey: 'common.syncingShort',
    }
  }
  return {
    pillClass: 'bg-brand-50 text-brand-800',
    dotClass: 'bg-brand-500',
    fullKey: 'common.online',
    shortKey: 'common.onlineShort',
  }
}

export function Shell() {
  const { profile, signOut } = useAuth()
  const { t } = useI18n()
  const connectionStatus = useConnectionStatus()
  if (!profile) return null

  const items = NAV.filter((item) => item.roles.includes(profile.role))
  const meta = statusMeta(connectionStatus)

  return (
    <div className="min-h-screen bg-zinc-50">
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/95 backdrop-blur print:hidden">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-2 px-3 sm:gap-3 sm:px-6">
          <NavLink
            to={profile.role === 'driver' ? '/entry' : '/'}
            className="flex shrink-0 items-center gap-2.5"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-700 text-sm font-black text-white">
              LK
            </span>
            <span className="hidden sm:block">
              <span className="block text-sm font-semibold leading-tight text-zinc-900">
                {t('app.name')}
              </span>
              <span className="block text-[11px] leading-tight text-zinc-500">
                {t('app.company')}
              </span>
            </span>
          </NavLink>

          <div className="ml-auto flex min-w-0 items-center gap-1.5 sm:gap-3">
            <span
              role="status"
              aria-live="polite"
              className={`pill shrink-0 ${meta.pillClass}`}
              title={t(meta.fullKey)}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} aria-hidden />
              <span className={connectionStatus === 'online' ? 'hidden md:inline' : 'hidden sm:inline'}>
                {t(meta.fullKey)}
              </span>
              <span className={connectionStatus === 'online' ? 'md:hidden' : 'sm:hidden'}>
                {t(meta.shortKey)}
              </span>
            </span>
            <LanguageToggle />
            <div className="hidden text-right sm:block">
              <p className="max-w-40 truncate text-xs font-semibold text-zinc-800">
                {profile.displayName || profile.email}
              </p>
              <p className="text-[11px] text-zinc-500">{t(`settings.role.${profile.role}`)}</p>
            </div>
            <button
              type="button"
              onClick={() => void signOut()}
              className="btn-ghost shrink-0 px-2 text-xs"
            >
              {t('common.logout')}
            </button>
          </div>
        </div>

        <nav aria-label={t('nav.sections')} className="md:hidden">
          <div className="flex gap-1.5 overflow-x-auto px-3 pb-2.5 pt-0.5 sm:px-4">
            {items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => navClasses(isActive, true)}
              >
                {t(item.label)}
              </NavLink>
            ))}
          </div>
        </nav>
      </header>

      <div className="mx-auto flex max-w-7xl">
        <aside className="sticky top-16 hidden h-[calc(100vh-4rem)] w-60 shrink-0 border-r border-zinc-200 bg-white px-3 py-4 md:block print:hidden">
          <nav aria-label={t('nav.sections')} className="flex flex-col gap-1">
            {items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => navClasses(isActive)}
              >
                {t(item.label)}
              </NavLink>
            ))}
          </nav>
          <div className="mt-6 rounded-xl bg-zinc-50 p-3">
            <p className="text-xs font-semibold text-zinc-700">
              {profile.displayName || profile.email}
            </p>
            <p className="mt-0.5 text-xs text-zinc-500">{t(`settings.role.${profile.role}`)}</p>
            <p className="mt-2 flex items-center gap-1.5 text-[11px] text-zinc-600" role="status">
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${meta.dotClass}`} aria-hidden />
              <span>{t(meta.fullKey)}</span>
            </p>
          </div>
        </aside>

        <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
