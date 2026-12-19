import { lazy, Suspense, useState, type FormEvent, type ReactNode } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { useProfile } from '@/app/authContext'
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from '@/components/ui'
import { Notice, type NoticeTone } from '@/components/Notice'
import { errorMessageKey } from '@/components/errorMessage'
import { useAsyncData } from '@/hooks/useAsync'
import { fieldErrors, parseNumberInput } from '@/domain/schemas'
import { DEFAULT_DAILY_RENT_LKR } from '@/domain/calc'
import { ratesInputSchema } from '@/domain/schemas'
import { formatBusinessDate } from '@/lib/dates'
import { formatLkr, formatNumber } from '@/lib/format'
import { useI18n, type Lang, type MessageKey } from '@/lib/i18n'
import { listRecentAudit } from '@/services/audit'
import { listVehicles } from '@/services/catalog'
import { pickerVehicles, vehicleStatus } from '@/domain/entityStatus'
import {
  getPreferences,
  getRates,
  listRateHistory,
  savePreferences,
  saveRates,
} from '@/services/settings'
import {
  countLiveBusinessData,
  isResetConfirmation,
  removeOldBusinessData,
  ResetPartialError,
  totalResetCounts,
  type ResetCollection,
} from '@/services/dataReset'
import { listUsers, updateUserFlags } from '@/services/users'
import {
  type AppUser,
  type AuditLog,
  type FleetRates,
  type RateHistoryEntry,
  type Role,
  type Vehicle,
} from '@/types/models'
import {
  buildBackup,
  downloadBackup,
  downloadTransactionsCsv,
  downloadVehicleLogsCsv,
} from './backup'

type Banner = { tone: NoticeTone; text: string }

const ROLES: Role[] = ['admin', 'manager', 'driver']
const EMPTY_VEHICLES: Vehicle[] = []
const EMPTY_USERS: AppUser[] = []
const EMPTY_HISTORY: RateHistoryEntry[] = []
const EMPTY_AUDIT: AuditLog[] = []

function roleLabelKey(role: Role): MessageKey {
  return role === 'admin'
    ? 'settings.role.admin'
    : role === 'manager'
      ? 'settings.role.manager'
      : 'settings.role.driver'
}

function errorText(t: (key: MessageKey) => string, reason: unknown, fallback: MessageKey): string {
  return t(errorMessageKey(reason, fallback))
}

function formatTimestamp(
  timestamp: { toDate: () => Date } | null | undefined,
  locale: string,
): string {
  if (!timestamp || typeof timestamp.toDate !== 'function') return '—'
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Colombo',
    }).format(timestamp.toDate())
  } catch {
    return '—'
  }
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p role="alert" className="mt-1 text-xs font-medium text-danger">
      {message}
    </p>
  )
}

function SettingsCard({
  id,
  title,
  description,
  children,
}: {
  id: string
  title: string
  description?: string
  children: ReactNode
}) {
  return (
    <section id={id} className="card animate-fade-up scroll-mt-24 overflow-hidden">
      <div className="border-b border-line px-4 py-3 sm:px-5">
        <h2 className="font-display text-xl font-medium text-ink-900">{title}</h2>
        {description && <p className="mt-0.5 text-xs text-ink-500">{description}</p>}
      </div>
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  )
}

function ActiveToggle({
  active,
  busy,
  onClick,
}: {
  active: boolean
  busy: boolean
  onClick: () => void
}) {
  const { t } = useI18n()
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={busy}
      onClick={onClick}
      className={`pill min-h-9 px-3 transition focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-600/25 disabled:opacity-50 ${
        active
          ? 'bg-success-soft text-success ring-1 ring-success/20 hover:bg-success-soft'
          : 'bg-subtle text-ink-700 hover:bg-page'
      }`}
    >
      <span
        className={`h-2 w-2 rounded-full ${active ? 'bg-success' : 'bg-ink-400'}`}
        aria-hidden
      />
      {active ? t('settings.active') : t('settings.inactive')}
    </button>
  )
}

/* ------------------------------------------------------------------ Rates */

function RatesForm({
  rates,
  onSaved,
  onError,
}: {
  rates: FleetRates
  onSaved: (message: string) => void
  onError: (message: string) => void
}) {
  const { t, locale } = useI18n()
  const profile = useProfile()

  const [efficiency, setEfficiency] = useState(() => String(rates.fuelEfficiencyKmPerLiter))
  const [driverRate, setDriverRate] = useState(() => String(rates.driverRatePerKmLkr))
  const [fuelPrice, setFuelPrice] = useState(() => String(rates.fuelPricePerLiterLkr))
  const [defaultDailyRent, setDefaultDailyRent] = useState(() =>
    String(rates.defaultDailyRentLkr ?? DEFAULT_DAILY_RENT_LKR),
  )
  const [effectiveFrom, setEffectiveFrom] = useState(() => rates.effectiveFrom)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    const candidate = {
      fuelEfficiencyKmPerLiter: parseNumberInput(efficiency) ?? Number.NaN,
      driverRatePerKmLkr: parseNumberInput(driverRate) ?? Number.NaN,
      fuelPricePerLiterLkr: parseNumberInput(fuelPrice) ?? Number.NaN,
      defaultDailyRentLkr: parseNumberInput(defaultDailyRent) ?? Number.NaN,
      effectiveFrom,
    }
    const parsed = ratesInputSchema.safeParse(candidate)
    if (!parsed.success) {
      const next: Record<string, string> = {}
      for (const key of Object.keys(fieldErrors(parsed.error))) {
        next[key] = key === 'effectiveFrom' ? t('settings.effectiveFromInvalid') : t('settings.rateInvalid')
      }
      setErrors(next)
      return
    }
    setErrors({})
    setSaving(true)
    try {
      await saveRates(parsed.data, profile.uid)
      onSaved(
        t('settings.ratesSaved', {
          date: formatBusinessDate(parsed.data.effectiveFrom, locale),
        }),
      )
    } catch (reason) {
      onError(errorText(t, reason, 'settings.ratesSaveError'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <div>
        <label className="label" htmlFor="rates-efficiency">
          {t('settings.efficiency')}
        </label>
        <input
          id="rates-efficiency"
          type="text"
          inputMode="decimal"
          className="input tnum"
          value={efficiency}
          onChange={(event) => {
            setEfficiency(event.target.value)
            setErrors((prev) => ({ ...prev, fuelEfficiencyKmPerLiter: '' }))
          }}
        />
        <FieldError message={errors.fuelEfficiencyKmPerLiter} />
      </div>
      <div>
        <label className="label" htmlFor="rates-driver">
          {t('settings.driverRate')}
        </label>
        <input
          id="rates-driver"
          type="text"
          inputMode="decimal"
          className="input tnum"
          value={driverRate}
          onChange={(event) => {
            setDriverRate(event.target.value)
            setErrors((prev) => ({ ...prev, driverRatePerKmLkr: '' }))
          }}
        />
        <FieldError message={errors.driverRatePerKmLkr} />
      </div>
      <div>
        <label className="label" htmlFor="rates-fuel">
          {t('settings.fuelPrice')}
        </label>
        <input
          id="rates-fuel"
          type="text"
          inputMode="decimal"
          className="input tnum"
          value={fuelPrice}
          onChange={(event) => {
            setFuelPrice(event.target.value)
            setErrors((prev) => ({ ...prev, fuelPricePerLiterLkr: '' }))
          }}
        />
        <FieldError message={errors.fuelPricePerLiterLkr} />
      </div>
      <div>
        <label className="label" htmlFor="rates-default-rent">
          {t('settings.defaultDailyRent')}
        </label>
        <input
          id="rates-default-rent"
          type="text"
          inputMode="decimal"
          className="input tnum"
          value={defaultDailyRent}
          onChange={(event) => {
            setDefaultDailyRent(event.target.value)
            setErrors((prev) => ({ ...prev, defaultDailyRentLkr: '' }))
          }}
        />
        <FieldError message={errors.defaultDailyRentLkr} />
      </div>
      <div>
        <label className="label" htmlFor="rates-effective">
          {t('settings.effectiveFrom')}
        </label>
        <input
          id="rates-effective"
          type="date"
          className="input"
          value={effectiveFrom}
          onChange={(event) => {
            setEffectiveFrom(event.target.value)
            setErrors((prev) => ({ ...prev, effectiveFrom: '' }))
          }}
        />
        <FieldError message={errors.effectiveFrom} />
      </div>
      <div className="sm:col-span-2 xl:col-span-4">
        <button type="submit" className="btn-primary sm:min-w-40" disabled={saving}>
          {saving ? t('common.saving') : t('common.save')}
        </button>
      </div>
    </form>
  )
}

function RatesSection() {
  const { t, locale } = useI18n()
  const query = useAsyncData(async () => {
    const [rates, history] = await Promise.all([getRates(), listRateHistory(20)])
    return { rates, history }
  }, [])

  const [banner, setBanner] = useState<Banner | null>(null)

  const history: RateHistoryEntry[] = query.data?.history ?? EMPTY_HISTORY
  const initialLoading = query.loading && !query.data
  const rates = query.data?.rates
  const ratesKey = rates
    ? `${rates.effectiveFrom}-${rates.fuelEfficiencyKmPerLiter}-${rates.driverRatePerKmLkr}-${rates.fuelPricePerLiterLkr}-${rates.defaultDailyRentLkr ?? DEFAULT_DAILY_RENT_LKR}`
    : 'empty'

  return (
    <SettingsCard id="settings-rates" title={t('settings.rates')} description={t('settings.ratesHelp')}>
      <div className="space-y-5">
        {banner && (
          <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
            {banner.text}
          </Notice>
        )}
        {initialLoading ? (
          <LoadingState />
        ) : query.error && !query.data ? (
          <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
        ) : (
          <>
            {rates && (
              <RatesForm
                key={ratesKey}
                rates={rates}
                onSaved={(text) => {
                  setBanner({ tone: 'success', text })
                  query.reload()
                }}
                onError={(text) => setBanner({ tone: 'error', text })}
              />
            )}

            <div>
              <h3 className="mb-2 text-sm font-semibold text-ink-900">{t('settings.history')}</h3>
              {history.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line p-4 text-sm text-ink-500">
                  {t('settings.noHistory')}
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-line">
                  <table className="w-full min-w-[560px]">
                    <thead>
                      <tr>
                        <th className="th">{t('settings.lastUpdated')}</th>
                        <th className="th text-right">{t('settings.efficiency')}</th>
                        <th className="th text-right">{t('settings.driverRate')}</th>
                        <th className="th text-right">{t('settings.fuelPrice')}</th>
                        <th className="th">{t('settings.effectiveFrom')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {history.map((entry) => (
                        <tr key={entry.id}>
                          <td className="td tnum text-ink-700">
                            {formatTimestamp(entry.changedAt, locale)}
                          </td>
                          <td className="td tnum text-right">
                            {formatNumber(entry.fuelEfficiencyKmPerLiter, 2)}
                          </td>
                          <td className="td tnum text-right">
                            {formatLkr(entry.driverRatePerKmLkr)}
                          </td>
                          <td className="td tnum text-right">
                            {formatLkr(entry.fuelPricePerLiterLkr)}
                          </td>
                          <td className="td tnum">{formatBusinessDate(entry.effectiveFrom, locale)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </SettingsCard>
  )
}

/* ------------------------------------------------------------------ Users */

function UsersSection() {
  const { t } = useI18n()
  const profile = useProfile()
  const query = useAsyncData(async () => {
    const [users, vehicles] = await Promise.all([listUsers(), listVehicles(true)])
    return { users, vehicles }
  }, [])
  const users: AppUser[] = query.data?.users ?? EMPTY_USERS
  const vehicles: Vehicle[] = query.data?.vehicles ?? EMPTY_VEHICLES

  const [banner, setBanner] = useState<Banner | null>(null)
  const [busyUid, setBusyUid] = useState<string | null>(null)
  const [copiedUid, setCopiedUid] = useState<string | null>(null)
  const [nameEdits, setNameEdits] = useState<Record<string, string>>({})

  async function patchUser(
    uid: string,
    patch: Partial<Pick<AppUser, 'role' | 'isActive' | 'vehicleId' | 'displayName'>>,
  ) {
    setBanner(null)
    setBusyUid(uid)
    try {
      await updateUserFlags(uid, patch, profile.uid)
      setBanner({ tone: 'success', text: t('settings.userUpdated') })
      query.reload()
    } catch (reason) {
      setBanner({ tone: 'error', text: errorText(t, reason, 'settings.userError') })
    } finally {
      setBusyUid(null)
    }
  }

  function copyUid(uid: string) {
    try {
      void navigator.clipboard?.writeText(uid)
      setCopiedUid(uid)
      window.setTimeout(() => setCopiedUid((current) => (current === uid ? null : current)), 1500)
    } catch {
      // Clipboard unavailable (non-secure context): the uid is still selectable text.
    }
  }

  const initialLoading = query.loading && !query.data

  return (
    <SettingsCard
      id="settings-users"
      title={t('settings.users')}
      description={t('settings.usersHelp')}
    >
      <div className="space-y-4">
        <p className="rounded-xl bg-brand-50 px-3 py-2 text-xs text-ink-700">
          {t('settings.firstAdminNote')}
        </p>
        <p className="rounded-xl bg-subtle px-3 py-2 text-xs text-ink-700">
          {t('settings.authLimitationNote')}
        </p>
        {banner && (
          <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
            {banner.text}
          </Notice>
        )}
        {initialLoading ? (
          <LoadingState />
        ) : query.error && !query.data ? (
          <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
        ) : users.length === 0 ? (
          <EmptyState title={t('settings.noUsers')} />
        ) : (
          <ul className="space-y-3">
            {users.map((user) => {
              const busy = busyUid === user.uid
              const isSelf = user.uid === profile.uid
              return (
                <li key={user.uid} className="rounded-xl border border-line p-3 sm:p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink-900">
                        {user.displayName || user.email}
                        {isSelf && (
                          <span className="ml-2 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-ink-700">
                            {t('settings.you')}
                          </span>
                        )}
                      </p>
                      <p className="truncate text-xs text-ink-500">{user.email}</p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-ink-400">
                        <span className="truncate font-mono" title={user.uid}>
                          {user.uid}
                        </span>
                        <button
                          type="button"
                          className="shrink-0 rounded px-1.5 py-0.5 font-sans font-semibold text-ink-500 hover:bg-brand-50 hover:text-ink-900"
                          onClick={() => copyUid(user.uid)}
                        >
                          {copiedUid === user.uid ? t('common.copied') : t('common.copy')}
                        </button>
                      </p>
                    </div>
                    <ActiveToggle
                      active={user.isActive !== false}
                      busy={busy || isSelf}
                      onClick={() => void patchUser(user.uid, { isActive: user.isActive === false })}
                    />
                  </div>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="label text-xs" htmlFor={`name-${user.uid}`}>
                        {t('settings.userDisplayName')}
                      </label>
                      <div className="flex gap-2">
                        <input
                          id={`name-${user.uid}`}
                          type="text"
                          className="input"
                          maxLength={80}
                          disabled={busy}
                          value={nameEdits[user.uid] ?? user.displayName ?? ''}
                          onChange={(event) =>
                            setNameEdits((prev) => ({
                              ...prev,
                              [user.uid]: event.target.value,
                            }))
                          }
                        />
                        <button
                          type="button"
                          className="btn-secondary shrink-0"
                          disabled={
                            busy ||
                            (nameEdits[user.uid] ?? user.displayName ?? '').trim() ===
                              (user.displayName ?? '') ||
                            (nameEdits[user.uid] ?? '').trim() === ''
                          }
                          onClick={() =>
                            void patchUser(user.uid, {
                              displayName: (nameEdits[user.uid] ?? '').trim(),
                            })
                          }
                        >
                          {t('common.save')}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="label text-xs" htmlFor={`role-${user.uid}`}>
                        {t('settings.userRole')}
                      </label>
                      <select
                        id={`role-${user.uid}`}
                        className="input"
                        disabled={busy || isSelf}
                        value={user.role}
                        onChange={(event) =>
                          void patchUser(user.uid, { role: event.target.value as Role })
                        }
                      >
                        {ROLES.map((role) => (
                          <option key={role} value={role}>
                            {t(roleLabelKey(role))}
                          </option>
                        ))}
                      </select>
                    </div>
                    {user.role === 'driver' && (
                      <div>
                        <label className="label text-xs" htmlFor={`vehicle-${user.uid}`}>
                          {t('settings.userVehicle')}
                        </label>
                        <select
                          id={`vehicle-${user.uid}`}
                          className="input"
                          disabled={busy}
                          value={user.vehicleId ?? ''}
                          onChange={(event) =>
                            void patchUser(user.uid, {
                              vehicleId: event.target.value === '' ? null : event.target.value,
                            })
                          }
                        >
                          <option value="">{t('settings.noVehicle')}</option>
                          {pickerVehicles(vehicles, user.vehicleId).map((vehicle) => (
                            <option key={vehicle.id} value={vehicle.id}>
                              {vehicle.plateNumber}
                              {vehicleStatus(vehicle) !== 'active'
                                ? ` (${t(`entity.status.${vehicleStatus(vehicle)}`)})`
                                : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </SettingsCard>
  )
}

/* ------------------------------------------------------- Language Default */

function LanguageDefaultSection() {
  const { t, applyDefaultLang } = useI18n()
  const profile = useProfile()
  const prefsQuery = useAsyncData(() => getPreferences(), [])
  const [selected, setSelected] = useState<Lang | null>(null)
  const [saving, setSaving] = useState(false)
  const [banner, setBanner] = useState<Banner | null>(null)

  const currentLang: Lang = selected ?? prefsQuery.data?.defaultLanguage ?? 'en'

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setBanner(null)
    setSaving(true)
    try {
      await savePreferences(currentLang, profile.uid)
      applyDefaultLang(currentLang)
      setBanner({ tone: 'success', text: t('settings.languageSaved') })
      prefsQuery.reload()
    } catch (reason) {
      setBanner({ tone: 'error', text: errorText(t, reason, 'settings.languageError') })
    } finally {
      setSaving(false)
    }
  }

  return (
    <SettingsCard
      id="settings-language"
      title={t('settings.languageDefault')}
      description={t('settings.languageDefaultHelp')}
    >
      <div className="space-y-4">
        {banner && (
          <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
            {banner.text}
          </Notice>
        )}
        {prefsQuery.loading && !prefsQuery.data ? (
          <LoadingState />
        ) : prefsQuery.error && !prefsQuery.data ? (
          <ErrorState message={t(errorMessageKey(prefsQuery.error))} onRetry={prefsQuery.reload} />
        ) : (
          <form onSubmit={onSubmit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="sm:w-64">
              <label className="label text-xs" htmlFor="settings-default-lang">
                {t('settings.languageDefault')}
              </label>
              <select
                id="settings-default-lang"
                className="input"
                value={currentLang}
                disabled={saving}
                onChange={(event) => setSelected(event.target.value as Lang)}
              >
                <option value="en">{t('settings.languageEn')}</option>
                <option value="si">{t('settings.languageSi')}</option>
              </select>
            </div>
            <button type="submit" className="btn-primary sm:min-w-32" disabled={saving}>
              {saving ? t('common.saving') : t('common.save')}
            </button>
          </form>
        )}
      </div>
    </SettingsCard>
  )
}

/* ----------------------------------------------------------------- Backup */

const RESET_COUNT_LABELS: { collection: ResetCollection; label: MessageKey }[] = [
  { collection: 'vehicleLogs', label: 'settings.resetCountLogs' },
  { collection: 'transactions', label: 'settings.resetCountTransactions' },
  { collection: 'loans', label: 'settings.resetCountLoans' },
  { collection: 'reminders', label: 'settings.resetCountReminders' },
  { collection: 'dataChecks', label: 'settings.resetCountDataChecks' },
  { collection: 'driverAccountEntries', label: 'settings.resetCountDriverEntries' },
]

function BackupSection() {
  const { t } = useI18n()
  const profile = useProfile()
  const isAdmin = profile.role === 'admin'
  const [busy, setBusy] = useState<'json' | 'txns' | 'logs' | null>(null)
  const [banner, setBanner] = useState<Banner | null>(null)
  // Backup-first gate: the reset button only opens after a full JSON backup
  // has been downloaded in this session.
  const [backupDone, setBackupDone] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [removing, setRemoving] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const countsQuery = useAsyncData(
    () => (isAdmin ? countLiveBusinessData() : Promise.resolve(null)),
    [isAdmin],
  )
  const counts = countsQuery.data
  const totalToRemove = counts ? totalResetCounts(counts) : 0

  async function handleJsonBackup() {
    setBusy('json')
    setBanner(null)
    try {
      const backup = await buildBackup(profile.uid)
      downloadBackup(backup)
      setBackupDone(true)
      setBanner({ tone: 'success', text: t('settings.backupDone') })
    } catch {
      setBanner({ tone: 'error', text: t('settings.backupFailed') })
    } finally {
      setBusy(null)
    }
  }

  async function handleCsvExport(kind: 'txns' | 'logs') {
    setBusy(kind)
    setBanner(null)
    try {
      if (kind === 'txns') await downloadTransactionsCsv()
      else await downloadVehicleLogsCsv()
      setBanner({ tone: 'success', text: t('settings.csvDone') })
    } catch {
      setBanner({ tone: 'error', text: t('settings.backupFailed') })
    } finally {
      setBusy(null)
    }
  }

  async function handleRemoveOldData() {
    setRemoving(true)
    setProgress({ done: 0, total: totalToRemove })
    try {
      const result = await removeOldBusinessData(profile.uid, undefined, (p) =>
        setProgress({ done: p.removed, total: p.total }),
      )
      setConfirmOpen(false)
      setTyped('')
      // A fresh backup is required before any further removal.
      setBackupDone(false)
      setBanner({
        tone: 'success',
        text: t(result.auditWritten ? 'settings.resetDone' : 'settings.resetDoneNoAudit', {
          total: result.totalRemoved,
        }),
      })
    } catch (error) {
      setConfirmOpen(false)
      setTyped('')
      if (error instanceof ResetPartialError) {
        setBanner({
          tone: 'error',
          text: t('settings.resetPartial', { removed: error.totalRemoved }),
        })
      } else {
        setBanner({ tone: 'error', text: t('settings.resetFailed') })
      }
    } finally {
      setRemoving(false)
      setProgress(null)
      countsQuery.reload()
    }
  }

  return (
    <SettingsCard id="settings-backup" title={t('settings.backup')} description={t('settings.backupHelp')}>
      <div className="space-y-4">
        {banner && (
          <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
            {banner.text}
          </Notice>
        )}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <button
            type="button"
            className="btn-primary w-full sm:w-auto"
            disabled={busy !== null}
            onClick={() => void handleJsonBackup()}
          >
            {busy === 'json' ? t('settings.backupBuilding') : t('settings.downloadBackup')}
          </button>
          <button
            type="button"
            className="btn-secondary w-full sm:w-auto"
            disabled={busy !== null}
            onClick={() => void handleCsvExport('txns')}
          >
            {busy === 'txns' ? t('settings.backupBuilding') : t('settings.exportTransactionsCsv')}
          </button>
          <button
            type="button"
            className="btn-secondary w-full sm:w-auto"
            disabled={busy !== null}
            onClick={() => void handleCsvExport('logs')}
          >
            {busy === 'logs' ? t('settings.backupBuilding') : t('settings.exportLogsCsv')}
          </button>
        </div>
        <p className="text-xs text-ink-500">{t('settings.csvBackupHelp')}</p>
        <p className="text-xs text-ink-500">{t('settings.auditNote')}</p>

        {isAdmin && (
          <div className="space-y-3 rounded-2xl border border-danger/30 bg-danger-soft/40 p-4">
            <div>
              <h3 className="font-display text-lg font-medium text-ink-900">
                {t('settings.resetTitle')}
              </h3>
              <p className="mt-1 text-sm text-ink-700">{t('settings.resetHelp')}</p>
              <p className="mt-1 text-sm font-medium text-ink-900">{t('settings.resetKeep')}</p>
            </div>

            {countsQuery.loading && !counts ? (
              <LoadingState />
            ) : countsQuery.error && !counts ? (
              <div className="space-y-2">
                <p role="alert" className="text-sm text-danger">
                  {t('settings.resetCountsFailed')}
                </p>
                <button
                  type="button"
                  className="btn-secondary min-h-9 px-3 text-xs"
                  onClick={countsQuery.reload}
                >
                  {t('common.refresh')}
                </button>
              </div>
            ) : counts ? (
              <>
                <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {RESET_COUNT_LABELS.map(({ collection, label }) => (
                    <div
                      key={collection}
                      className="rounded-xl border border-line bg-surface px-3 py-2"
                    >
                      <dt className="text-xs text-ink-500">{t(label)}</dt>
                      <dd className="tnum text-lg font-semibold text-ink-900">
                        {counts[collection].toLocaleString()}
                      </dd>
                    </div>
                  ))}
                  <div className="rounded-xl border border-danger/30 bg-surface px-3 py-2">
                    <dt className="text-xs text-ink-500">{t('settings.resetCountTotal')}</dt>
                    <dd className="tnum text-lg font-semibold text-danger">
                      {totalToRemove.toLocaleString()}
                    </dd>
                  </div>
                </dl>

                {totalToRemove === 0 ? (
                  <p className="text-sm text-ink-700">{t('settings.resetNothing')}</p>
                ) : (
                  <>
                    <p className="text-sm text-ink-700">
                      {backupDone ? t('settings.resetBackupReady') : t('settings.resetBackupFirst')}
                    </p>
                    <button
                      type="button"
                      className="btn-danger w-full sm:w-auto"
                      disabled={!backupDone || removing}
                      onClick={() => {
                        setTyped('')
                        setConfirmOpen(true)
                      }}
                    >
                      {t('settings.resetButton')}
                    </button>
                  </>
                )}
              </>
            ) : null}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title={t('settings.resetConfirmTitle', { total: totalToRemove })}
        body={t('settings.resetConfirmBody')}
        confirmLabel={
          removing && progress
            ? t('settings.resetRemoving', { done: progress.done, total: progress.total })
            : t('settings.resetButton')
        }
        cancelLabel={t('common.cancel')}
        destructive
        busy={removing}
        confirmDisabled={!isResetConfirmation(typed)}
        onConfirm={() => void handleRemoveOldData()}
        onCancel={() => {
          if (!removing) setConfirmOpen(false)
        }}
      >
        <div className="mt-4">
          <label className="label text-xs" htmlFor="settings-reset-type">
            {t('settings.resetTypeLabel')}
          </label>
          <input
            id="settings-reset-type"
            className="input"
            value={typed}
            disabled={removing}
            autoComplete="off"
            autoCapitalize="characters"
            placeholder="REMOVE"
            onChange={(event) => setTyped(event.target.value)}
          />
        </div>
      </ConfirmDialog>
    </SettingsCard>
  )
}

/* --------------------------------------------------------------- Audit Log */

function AuditLogSection() {
  const { t, locale } = useI18n()
  const query = useAsyncData(() => listRecentAudit(30), [])
  const entries = query.data ?? EMPTY_AUDIT
  const initialLoading = query.loading && !query.data

  return (
    <SettingsCard id="settings-audit" title={t('settings.audit')} description={t('settings.auditNote')}>
      {initialLoading ? (
        <LoadingState />
      ) : query.error && !query.data ? (
        <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
      ) : entries.length === 0 ? (
        <EmptyState title={t('settings.noAudit')} />
      ) : (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              type="button"
              className="btn-secondary min-h-9 px-3 text-xs"
              onClick={query.reload}
              disabled={query.loading}
            >
              {t('common.refresh')}
            </button>
          </div>
          <div className="hidden overflow-x-auto rounded-xl border border-line md:block">
            <table className="w-full min-w-[560px]">
              <thead>
                <tr>
                  <th className="th">{t('settings.auditTime')}</th>
                  <th className="th">{t('settings.auditAction')}</th>
                  <th className="th">{t('settings.auditTarget')}</th>
                  <th className="th">{t('settings.auditActor')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="td tnum text-ink-700">{formatTimestamp(entry.at, locale)}</td>
                    <td className="td font-mono text-xs font-medium text-ink-900">{entry.action}</td>
                    <td className="td font-mono text-xs text-ink-700">
                      {entry.collection}/{entry.docId}
                    </td>
                    <td className="td font-mono text-xs text-ink-500">{entry.actorUid}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="divide-y divide-line rounded-xl border border-line md:hidden">
            {entries.map((entry) => (
              <li key={entry.id} className="space-y-1 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-ink-900">{entry.action}</span>
                  <span className="text-ink-500 tnum">{formatTimestamp(entry.at, locale)}</span>
                </div>
                <p className="break-all font-mono text-ink-700">
                  {entry.collection}/{entry.docId}
                </p>
                <p className="break-all font-mono text-ink-400">{entry.actorUid}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </SettingsCard>
  )
}

/* -------------------------------------------------------------- Page shell */

const ImportPage = lazy(() =>
  import('@/features/import/ImportPage').then((m) => ({ default: m.ImportPage })),
)

type SettingsTab =
  | 'vehicles'
  | 'drivers'
  | 'accounts'
  | 'categories'
  | 'rates'
  | 'users'
  | 'import'
  | 'backup'

/** Settings tabs (Phase 6, spec 5.7). Import lives inside Settings (admin). */
const TABS: { id: SettingsTab; label: MessageKey }[] = [
  { id: 'vehicles', label: 'settings.vehicles' },
  { id: 'drivers', label: 'settings.drivers' },
  { id: 'accounts', label: 'settings.accounts' },
  { id: 'categories', label: 'settings.categories' },
  { id: 'rates', label: 'settings.rates' },
  { id: 'users', label: 'settings.users' },
  { id: 'import', label: 'settings.importData' },
  { id: 'backup', label: 'settings.backup' },
]

function isSettingsTab(value: string | null): value is SettingsTab {
  return TABS.some((tab) => tab.id === value)
}

export function SettingsPage() {
  const { t } = useI18n()
  const [searchParams, setSearchParams] = useSearchParams()
  const tabParam = searchParams.get('tab')
  // Modular CRUD Phases 1-4: Drivers, Vehicles, Money accounts and
  // Categories moved to the main menu; their old Settings tabs redirect
  // to the new pages. Rates is the first tab that stays in Settings.
  if (tabParam === 'drivers') return <Navigate to="/drivers" replace />
  if (tabParam === 'vehicles') return <Navigate to="/vehicles" replace />
  if (tabParam === 'accounts') return <Navigate to="/money-accounts" replace />
  if (tabParam === 'categories') return <Navigate to="/categories" replace />
  const tab: SettingsTab = isSettingsTab(tabParam) ? tabParam : 'rates'

  const selectTab = (next: SettingsTab) => {
    // Drivers/Vehicles/Money accounts/Categories tabs redirect via the
    // checks above.
    setSearchParams(next === 'rates' ? {} : { tab: next }, { replace: true })
  }

  return (
    <div className="space-y-5">
      <PageHeader title={t('settings.title')} subtitle={t('app.tagline')} icon="settings" />

      <div
        role="tablist"
        aria-label={t('settings.title')}
        className="flex gap-1 overflow-x-auto rounded-2xl border border-line bg-surface p-1"
      >
        {TABS.map((item) => {
          const active = tab === item.id
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`settings-tab-${item.id}`}
              aria-selected={active}
              aria-controls={`settings-panel-${item.id}`}
              onClick={() => selectTab(item.id)}
              className={`min-h-11 shrink-0 whitespace-nowrap rounded-xl px-4 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25 ${
                active ? 'bg-primary text-on-primary' : 'text-ink-500 hover:bg-page hover:text-ink-900'
              }`}
            >
              {t(item.label)}
            </button>
          )
        })}
      </div>

      <div
        role="tabpanel"
        id={`settings-panel-${tab}`}
        aria-labelledby={`settings-tab-${tab}`}
        className="min-w-0 space-y-5"
      >
        {tab === 'rates' && <RatesSection />}
        {tab === 'users' && <UsersSection />}
        {tab === 'import' && (
          <Suspense fallback={<LoadingState />}>
            <ImportPage embedded />
          </Suspense>
        )}
        {tab === 'backup' && (
          <>
            <BackupSection />
            {/* Existing functions kept with Backup: default language and audit log. */}
            <LanguageDefaultSection />
            <AuditLogSection />
          </>
        )}
      </div>
    </div>
  )
}
