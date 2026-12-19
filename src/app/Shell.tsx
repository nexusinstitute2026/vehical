import { Fragment, useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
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
  group: 'ops' | 'finance' | 'system'
  end?: boolean
}

/** Admin/manager structure (Phase 2; Loans Phase 8, Reminders Phase 9).
 * Check my data added in Phase 10. The driver nav below never includes
 * Loans, Reminders or Check my data. */
const NAV: NavItem[] = [
  { to: '/', label: 'nav.home', icon: 'home', roles: ['admin', 'manager'], group: 'ops', end: true },
  { to: '/daily', label: 'nav.dailyIncome', icon: 'truck', roles: ['admin', 'manager'], group: 'ops' },
  { to: '/expenses', label: 'nav.expenses', icon: 'receipt', roles: ['admin', 'manager'], group: 'ops' },
  { to: '/other-income', label: 'nav.otherIncome', icon: 'coins', roles: ['admin', 'manager'], group: 'ops' },
  { to: '/driver-fuel', label: 'nav.driverFuel', icon: 'fuel', roles: ['admin', 'manager'], group: 'ops' },
  { to: '/driver-account', label: 'nav.driverAccount', icon: 'driver', roles: ['admin', 'manager'], group: 'ops' },
  { to: '/drivers', label: 'nav.drivers', icon: 'driver', roles: ['admin', 'manager'], group: 'ops' },
  { to: '/vehicles', label: 'nav.vehicles', icon: 'truck', roles: ['admin', 'manager'], group: 'ops' },
  { to: '/accounts', label: 'nav.accounts', icon: 'ledger', roles: ['admin', 'manager'], group: 'finance' },
  { to: '/money-accounts', label: 'nav.moneyAccounts', icon: 'wallet', roles: ['admin', 'manager'], group: 'finance' },
  { to: '/loans', label: 'nav.loans', icon: 'scale', roles: ['admin', 'manager'], group: 'finance' },
  { to: '/categories', label: 'nav.categories', icon: 'receipt', roles: ['admin', 'manager'], group: 'finance' },
  { to: '/reminders', label: 'nav.reminders', icon: 'bell', roles: ['admin', 'manager'], group: 'finance' },
  { to: '/check-data', label: 'nav.checkData', icon: 'shield', roles: ['admin', 'manager'], group: 'system' },
  { to: '/settings', label: 'nav.settings', icon: 'settings', roles: ['admin'], group: 'system' },
]

/** The driver sees only these two, everywhere. */
const DRIVER_NAV: NavItem[] = [
  { to: '/daily/add', label: 'nav.addDay', icon: 'entry', roles: ['driver'], group: 'ops' },
  { to: '/driver-fuel', label: 'nav.myEarnings', icon: 'wallet', roles: ['driver'], group: 'ops' },
]

const NAV_GROUPS: { key: NavItem['group']; label: string }[] = [
  { key: 'ops', label: 'Operations' },
  { key: 'finance', label: 'Finance' },
  { key: 'system', label: 'System' },
]

/** Phone bottom bar: Home | Daily | [+] | Expenses | More. */
const MOBILE_PRIMARY: { to: string; label: MessageKey; icon: IconName; end?: boolean }[] = [
  { to: '/', label: 'nav.home', icon: 'home', end: true },
  { to: '/daily', label: 'nav.daily', icon: 'truck' },
  { to: '/expenses', label: 'nav.expenses', icon: 'receipt' },
]

const ADD_CHOICES: { to: string; label: MessageKey; icon: IconName }[] = [
  { to: '/daily/add', label: 'add.addDayRent', icon: 'truck' },
  { to: '/expenses/new', label: 'add.addExpense', icon: 'receipt' },
  { to: '/other-income/new', label: 'add.addOtherIncome', icon: 'coins' },
]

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
    pillClass: 'bg-success-soft text-on-success-soft',
    dotClass: 'bg-success animate-pulse-soft',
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
  const [addOpen, setAddOpen] = useState(false)

  useEffect(() => {
    if (!moreOpen && !addOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMoreOpen(false)
        setAddOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [moreOpen, addOpen])

  if (!profile) return null

  const isDriver = profile.role === 'driver'
  const items = isDriver ? DRIVER_NAV : NAV.filter((item) => item.roles.includes(profile.role))
  const meta = statusMeta(connectionStatus)
  const displayName = profile.displayName || profile.email
  const home = isDriver ? '/daily/add' : '/'

  const primary = isDriver ? items : MOBILE_PRIMARY
  const overflow = isDriver
    ? []
    : items.filter((item) => !MOBILE_PRIMARY.some((primaryItem) => primaryItem.to === item.to))
  const overflowActive = overflow.some(
    (item) => location.pathname === item.to || location.pathname.startsWith(`${item.to}/`),
  )

  const sidebarLink = (item: NavItem) => (
    <NavLink
      key={item.to}
      to={item.to}
      end={item.end}
      className={({ isActive }) =>
        `nav-link-motion group relative flex min-h-10 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
          isActive
            ? 'bg-primary-soft font-semibold text-primary'
            : 'text-ink-500 hover:bg-surface-low hover:text-ink-900'
        }`
      }
    >
      {({ isActive }) => (
        <>
          {isActive && (
            <span
              aria-hidden
              className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r-full bg-primary animate-scale-in"
            />
          )}
          <Icon
            name={item.icon}
            className={`h-[18px] w-[18px] shrink-0 transition-transform duration-150 ${
              isActive ? 'text-primary' : 'group-hover:scale-110'
            }`}
          />
          <span className="min-w-0 truncate">{t(item.label)}</span>
        </>
      )}
    </NavLink>
  )

  return (
    <div className="flex min-h-screen">
      {/* ---------- Desktop sidebar ---------- */}
      <aside className="sticky top-0 hidden h-screen w-[248px] shrink-0 flex-col border-r border-line bg-surface px-2 py-2 lg:flex print:hidden">
        <NavLink to={home} className="flex items-center gap-3 px-5 py-5">
          <LogoMark />
          <span className="min-w-0">
            <span className="block truncate font-display text-lg font-medium text-ink-900">
              {t('app.name')}
            </span>
            <span className="block truncate text-xs text-ink-500">{t('app.company')}</span>
          </span>
        </NavLink>

        {!isDriver && (
          <div className="px-3 pb-3">
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={addOpen}
              onClick={() => setAddOpen(true)}
              className="btn-accent min-h-10 w-full"
            >
              <Icon name="plus" className="h-4 w-4" />
              {t('common.add')}
            </button>
          </div>
        )}

        <nav aria-label={t('nav.sections')} className="flex flex-1 flex-col gap-4 overflow-y-auto px-3 py-1">
          {isDriver
            ? items.map(sidebarLink)
            : NAV_GROUPS.map((group) => {
                const groupItems = items.filter((item) => item.group === group.key)
                if (groupItems.length === 0) return null
                return (
                  <div key={group.key} className="flex flex-col gap-0.5">
                    <span className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-400">
                      {group.label}
                    </span>
                    {groupItems.map(sidebarLink)}
                  </div>
                )
              })}
        </nav>

        <div className="p-3">
          <div className="rounded-2xl border border-line bg-page px-4 py-3">
            <p className="text-xs font-medium uppercase tracking-wider text-ink-400">
              {t('common.vehicle')}
            </p>
            <p className="tnum mt-1 font-display text-2xl font-medium tracking-tight text-ink-900">
              KE 0595
            </p>
            <div className="mt-3 flex items-center gap-3 border-t border-line pt-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary">
                {initials(displayName)}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-ink-900">{displayName}</p>
                <p className="truncate text-xs text-ink-500">
                  {t(`settings.role.${profile.role}`)}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void signOut()}
              className="mt-3 flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 text-sm font-medium text-ink-500 transition-colors duration-150 hover:bg-surface hover:text-ink-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Icon name="logout" className="h-5 w-5" />
              {t('common.logout')}
            </button>
          </div>
        </div>
      </aside>

      {/* ---------- Main column ---------- */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-14 items-center gap-2 border-b border-line bg-bg/90 px-4 backdrop-blur py-2 sm:gap-3 sm:px-6 print:hidden">
          <NavLink to={home} className="flex shrink-0 items-center gap-2.5 lg:hidden">
            <LogoMark size="h-9 w-9 text-[13px]" />
            <span className="hidden min-[420px]:block">
              <span className="block font-display text-base font-medium text-ink-900">
                {t('app.name')}
              </span>
              <span className="block text-xs leading-snug text-ink-500">{t('app.company')}</span>
            </span>
          </NavLink>
          <p className="hidden items-center gap-2.5 text-sm text-ink-500 lg:flex">
            {t('app.tagline')}
            <span className="rounded-md border border-line bg-surface px-2 py-0.5 text-xs font-medium text-ink-700">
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
            <span className="rounded-md border border-line bg-surface px-2 py-0.5 text-xs font-medium text-ink-700 lg:hidden">
              KE0595
            </span>
            <LanguageToggle />
            <span
              className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary ring-1 ring-line sm:flex"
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
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-ink-500 transition-colors duration-150 hover:bg-surface hover:text-ink-900 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25 lg:hidden"
            >
              <Icon name="logout" className="h-5 w-5" />
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 pb-28 pt-6 sm:px-6 lg:px-8 lg:pb-12">
          <div key={location.pathname} className="animate-page-enter">
            <Outlet />
          </div>
        </main>
      </div>

      {/* ---------- Phone bottom navigation ---------- */}
      <nav
        aria-label={t('nav.sections')}
        className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface lg:hidden print:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="mx-auto flex max-w-md items-stretch">
          {primary.map((item, index) => (
            <Fragment key={item.to}>
            <NavLink
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `flex min-h-14 flex-1 flex-col items-center justify-center gap-1 px-1 py-1.5 text-[11px] font-medium leading-snug transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${
                  isActive ? 'text-primary' : 'text-ink-500 hover:text-ink-900'
                }`
              }
            >
              <Icon name={item.icon} className="h-5 w-5" />
              <span className="w-full truncate text-center">{t(item.label)}</span>
            </NavLink>
            {!isDriver && index === 1 && (
              <button
                type="button"
                aria-haspopup="dialog"
                aria-expanded={addOpen}
                aria-label={t('add.title')}
                onClick={() => setAddOpen(true)}
                className="flex min-h-14 flex-1 flex-col items-center justify-center px-1 py-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-secondary text-on-secondary shadow-md transition-transform duration-150 hover:scale-105 active:scale-95">
                  <Icon name="plus" className="h-6 w-6" />
                </span>
              </button>
            )}
            </Fragment>
          ))}
          {overflow.length > 0 && (
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen(true)}
              className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-1 px-1 py-1.5 text-[11px] font-medium leading-snug transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${
                overflowActive ? 'text-brand-700' : 'text-ink-500 hover:text-ink-900'
              }`}
            >
              <Icon name="more" className="h-5 w-5" />
              <span>{t('nav.more')}</span>
            </button>
          )}
        </div>
      </nav>

      {/* ---------- Add sheet (+ button) ---------- */}
      {addOpen && !isDriver && (
        <div
          className="animate-fade-in fixed inset-0 z-50 flex items-end justify-center bg-overlay backdrop-blur-[2px] sm:items-center print:hidden"
          onClick={() => setAddOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('add.title')}
            className="animate-sheet-up sm:animate-dialog-pop w-full max-w-md rounded-t-2xl bg-surface p-5 shadow-xl sm:rounded-2xl"
            onClick={(event) => event.stopPropagation()}
            style={{ paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom))' }}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="font-display text-xl font-medium text-ink-900">{t('add.title')}</h2>
              <button
                type="button"
                autoFocus
                aria-label={t('common.close')}
                onClick={() => setAddOpen(false)}
                className="flex h-10 w-10 items-center justify-center rounded-lg text-ink-500 transition-colors duration-150 hover:bg-subtle hover:text-ink-900 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25"
              >
                <Icon name="x" className="h-5 w-5" />
              </button>
            </div>
            <div className="flex flex-col gap-1">
              {ADD_CHOICES.map((choice) => (
                <Link
                  key={choice.to}
                  to={choice.to}
                  onClick={() => setAddOpen(false)}
                  className="flex min-h-14 items-center gap-3 rounded-lg px-3 text-[15px] font-medium text-ink-900 transition-colors duration-150 hover:bg-subtle focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line bg-primary-soft text-primary">
                    <Icon name={choice.icon} className="h-5 w-5" />
                  </span>
                  <span>{t(choice.label)}</span>
                  <Icon name="chevronRight" className="ml-auto h-5 w-5 text-ink-400" />
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ---------- "More" sheet ---------- */}
      {moreOpen && overflow.length > 0 && (
        <div
          className="animate-fade-in fixed inset-0 z-50 flex items-end justify-center bg-overlay backdrop-blur-[2px] lg:hidden print:hidden"
          onClick={() => setMoreOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('nav.more')}
            className="animate-sheet-up w-full max-w-md rounded-t-2xl bg-surface p-5 shadow-xl"
            onClick={(event) => event.stopPropagation()}
            style={{ paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom))' }}
          >
            <div className="mb-4 flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary-soft text-sm font-semibold text-primary ring-1 ring-line">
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
                className="flex h-10 w-10 items-center justify-center rounded-lg text-ink-500 transition-colors duration-150 hover:bg-subtle hover:text-ink-900 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25"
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
                    `flex min-h-12 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25 ${
                      isActive ? 'bg-primary text-on-primary' : 'text-ink-700 hover:bg-page'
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
