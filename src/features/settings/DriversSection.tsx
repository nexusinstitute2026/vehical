import { useState, type FormEvent, type ReactNode } from 'react'
import { useProfile } from '@/app/authContext'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui'
import { Notice, type NoticeTone } from '@/components/Notice'
import { errorMessageKey } from '@/components/errorMessage'
import { useAsyncData } from '@/hooks/useAsync'
import { driverInputSchema, fieldErrors, parseNumberInput } from '@/domain/schemas'
import { isValidDriverPhone } from '@/domain/driver'
import { formatLkr } from '@/lib/format'
import { useI18n } from '@/lib/i18n'
import { listVehicles } from '@/services/catalog'
import { createDriver, listDrivers, setDriverActive, updateDriver } from '@/services/drivers'
import type { DriverProfile, Vehicle } from '@/types/models'

type Banner = { tone: NoticeTone; text: string }

const EMPTY_DRIVERS: DriverProfile[] = []
const EMPTY_VEHICLES: Vehicle[] = []

function FieldError({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p role="alert" className="mt-1 text-xs font-medium text-danger">
      {message}
    </p>
  )
}

/** Settings → Drivers: one profile per person (admin/manager). */
export function DriversSection({
  card,
}: {
  card: (props: {
    id: string
    title: string
    description?: string
    children: ReactNode
  }) => ReactNode
}) {
  const { t } = useI18n()
  const profile = useProfile()
  const query = useAsyncData(async () => {
    const [drivers, vehicles] = await Promise.all([listDrivers(true), listVehicles(true)])
    return { drivers, vehicles }
  }, [])
  const drivers = query.data?.drivers ?? EMPTY_DRIVERS
  const vehicles = query.data?.vehicles ?? EMPTY_VEHICLES

  const [editing, setEditing] = useState<DriverProfile | null>(null)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [notes, setNotes] = useState('')
  const [target, setTarget] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [banner, setBanner] = useState<Banner | null>(null)
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  function startEdit(driver: DriverProfile | null) {
    setEditing(driver)
    setName(driver?.name ?? '')
    setPhone(driver?.phone ?? '')
    setNotes(driver?.notes ?? '')
    setTarget(
      driver?.securityDepositTargetLkr == null
        ? ''
        : String(driver.securityDepositTargetLkr),
    )
    setErrors({})
    setBanner(null)
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setBanner(null)
    const parsed = driverInputSchema.safeParse({
      name: name.trim(),
      phone: phone.trim(),
      notes,
      securityDepositTargetLkr: target.trim() === '' ? null : parseNumberInput(target),
      isActive: editing ? editing.isActive !== false : true,
    })
    if (!parsed.success || !isValidDriverPhone(phone)) {
      const next: Record<string, string> = {}
      if (!parsed.success) {
        for (const key of Object.keys(fieldErrors(parsed.error))) {
          next[key] =
            key === 'name'
              ? t('settings.driverNameRequired')
              : key === 'phone'
                ? t('settings.driverPhoneInvalid')
                : key === 'securityDepositTargetLkr'
                  ? t('settings.depositTargetInvalid')
                  : t('common.required')
        }
      }
      if (!isValidDriverPhone(phone)) next.phone = t('settings.driverPhoneInvalid')
      setErrors(next)
      return
    }
    setErrors({})
    setSaving(true)
    try {
      if (editing) await updateDriver(editing.id, parsed.data, profile.uid)
      else await createDriver(parsed.data, profile.uid)
      startEdit(null)
      setBanner({ tone: 'success', text: t('settings.driverSaved') })
      query.reload()
    } catch (reason) {
      setBanner({
        tone: 'error',
        text: t(errorMessageKey(reason, 'settings.driverError')),
      })
    } finally {
      setSaving(false)
    }
  }

  async function copyVehicleTarget(driver: DriverProfile, amount: number) {
    setBanner(null)
    setBusyId(driver.id)
    try {
      await updateDriver(
        driver.id,
        {
          name: driver.name,
          phone: driver.phone,
          notes: driver.notes,
          securityDepositTargetLkr: amount,
          isActive: driver.isActive !== false,
        },
        profile.uid,
      )
      setBanner({ tone: 'success', text: t('settings.copyVehicleTargetDone') })
      query.reload()
    } catch (reason) {
      setBanner({
        tone: 'error',
        text: t(errorMessageKey(reason, 'settings.driverError')),
      })
    } finally {
      setBusyId(null)
    }
  }

  async function toggle(driver: DriverProfile) {
    setBanner(null)
    setBusyId(driver.id)
    try {
      await setDriverActive(driver.id, driver.isActive === false, profile.uid)
      query.reload()
    } catch (reason) {
      setBanner({
        tone: 'error',
        text: t(errorMessageKey(reason, 'settings.driverError')),
      })
    } finally {
      setBusyId(null)
    }
  }

  const initialLoading = query.loading && !query.data

  return card({
    id: 'settings-drivers',
    title: t('settings.drivers'),
    description: t('settings.driversHelp'),
    children: (
      <div className="space-y-4">
        {banner && (
          <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
            {banner.text}
          </Notice>
        )}
        <form
          onSubmit={onSubmit}
          noValidate
          className="rounded-xl bg-brand-50 p-3 sm:p-4"
        >
          <h3 className="mb-3 text-sm font-semibold text-ink-900">
            {editing ? t('settings.editDriver') : t('settings.addDriver')}
          </h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label text-xs" htmlFor="driver-name">
                {t('settings.driverName')}
              </label>
              <input
                id="driver-name"
                type="text"
                className="input"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <FieldError message={errors.name} />
            </div>
            <div>
              <label className="label text-xs" htmlFor="driver-phone">
                {t('settings.driverPhoneLabel')}
              </label>
              <input
                id="driver-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                className="input tnum"
                placeholder="077 123 4567"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
              />
              <FieldError message={errors.phone} />
            </div>
            <div>
              <label className="label text-xs" htmlFor="driver-target">
                {t('settings.driverDepositTarget')}
              </label>
              <input
                id="driver-target"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                className="input tnum"
                placeholder="40000"
                value={target}
                onChange={(event) => setTarget(event.target.value)}
              />
              <FieldError message={errors.securityDepositTargetLkr} />
            </div>
            <div className="sm:col-span-3">
              <label className="label text-xs" htmlFor="driver-notes">
                {t('settings.driverNotes')}
              </label>
              <input
                id="driver-notes"
                type="text"
                className="input"
                maxLength={2000}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
            </div>
          </div>
          <p className="mt-2 text-xs text-ink-500">
            {t('settings.driverDepositTargetHelp')}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving
                ? t('common.saving')
                : editing
                  ? t('common.save')
                  : t('settings.addDriver')}
            </button>
            {editing && (
              <button
                type="button"
                className="btn-secondary"
                disabled={saving}
                onClick={() => startEdit(null)}
              >
                {t('common.cancel')}
              </button>
            )}
          </div>
        </form>

        {initialLoading ? (
          <LoadingState />
        ) : query.error && !query.data ? (
          <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
        ) : drivers.length === 0 ? (
          <EmptyState title={t('settings.noDrivers')} />
        ) : (
          <ul className="divide-y divide-line rounded-xl border border-line">
            {drivers.map((driver) => {
              const assigned = vehicles.filter(
                (vehicle) => vehicle.currentDriverId === driver.id,
              )
              return (
                <li key={driver.id} className="p-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink-900">{driver.name}</p>
                      <p className="text-xs text-ink-500">
                        {driver.phone || '—'}
                        {driver.securityDepositTargetLkr != null
                          ? ` · ${t('settings.depositTarget')}: ${formatLkr(driver.securityDepositTargetLkr)}`
                          : ''}
                        {' · '}
                        {assigned.length > 0
                          ? t('settings.driverAssignedTo', {
                              vehicles: assigned
                                .map((vehicle) => vehicle.plateNumber)
                                .join(', '),
                            })
                          : t('settings.driverNotAssigned')}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {driver.securityDepositTargetLkr == null &&
                        assigned.find(
                          (vehicle) => (vehicle.securityDepositTargetLkr ?? 0) > 0,
                        ) && (
                          <button
                            type="button"
                            className="btn-secondary min-h-10 px-3"
                            disabled={busyId === driver.id}
                            onClick={() =>
                              void copyVehicleTarget(
                                driver,
                                assigned.find(
                                  (vehicle) =>
                                    (vehicle.securityDepositTargetLkr ?? 0) > 0,
                                )!.securityDepositTargetLkr!,
                              )
                            }
                          >
                            {t('settings.copyVehicleTarget', {
                              amount: formatLkr(
                                assigned.find(
                                  (vehicle) =>
                                    (vehicle.securityDepositTargetLkr ?? 0) > 0,
                                )!.securityDepositTargetLkr!,
                              ),
                            })}
                          </button>
                        )}
                      <button
                        type="button"
                        className="btn-secondary min-h-10 px-3"
                        onClick={() => startEdit(driver)}
                      >
                        {t('common.edit')}
                      </button>
                      <button
                        type="button"
                        aria-pressed={driver.isActive !== false}
                        disabled={busyId === driver.id}
                        onClick={() => void toggle(driver)}
                        className={`pill min-h-10 px-3 transition focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-600/25 disabled:opacity-50 ${
                          driver.isActive !== false
                            ? 'bg-success-soft text-success ring-1 ring-success/20'
                            : 'bg-subtle text-ink-700 hover:bg-page'
                        }`}
                      >
                        {driver.isActive !== false
                          ? t('settings.active')
                          : t('settings.inactive')}
                      </button>
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    ),
  })
}
