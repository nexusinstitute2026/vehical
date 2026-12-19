import { useState, type FormEvent } from 'react'
import { useProfile } from '@/app/authContext'
import {
  ConfirmDialog,
  EntityCard,
  EntityCardList,
  EntityTable,
  StatusPill,
} from '@/components/entity'
import { ErrorState, LoadingState, PageHeader } from '@/components/ui'
import { Notice, type NoticeTone } from '@/components/Notice'
import { errorMessageKey } from '@/components/errorMessage'
import { Icon } from '@/components/icons'
import { useAsyncData } from '@/hooks/useAsync'
import { driverInputSchema, fieldErrors, parseNumberInput } from '@/domain/schemas'
import { isValidDriverPhone } from '@/domain/driver'
import {
  driverStatus,
  filterDrivers,
  type DriverStatus,
  type DriverStatusFilter,
} from '@/domain/entityStatus'
import { AppError } from '@/lib/errors'
import { formatLkr } from '@/lib/format'
import { useI18n, type MessageKey } from '@/lib/i18n'
import { listVehicles } from '@/services/catalog'
import {
  createDriver,
  listDrivers,
  removeDriver,
  setDriverStatus,
  updateDriver,
} from '@/services/drivers'
import type { DriverProfile, Vehicle } from '@/types/models'

type Banner = { tone: NoticeTone; text: string }
type PendingAction =
  | { kind: 'status'; driver: DriverProfile; status: DriverStatus }
  | { kind: 'remove'; driver: DriverProfile }

const EMPTY_DRIVERS: DriverProfile[] = []
const EMPTY_VEHICLES: Vehicle[] = []
const FILTERS: { id: DriverStatusFilter; label: MessageKey }[] = [
  { id: 'all', label: 'drivers.filter.all' },
  { id: 'active', label: 'drivers.filter.active' },
  { id: 'suspended', label: 'drivers.filter.suspended' },
  { id: 'hidden', label: 'drivers.filter.hidden' },
]

function FieldError({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p role="alert" className="mt-1 text-xs font-medium text-danger">
      {message}
    </p>
  )
}

/**
 * Modular CRUD Phase 1: Drivers main-menu page (admin/manager; writes are
 * admin-only by rules, so a manager sees a read-only list). Settings →
 * Drivers redirects here — one implementation.
 */
export function DriversPage() {
  const { t } = useI18n()
  const profile = useProfile()
  const canWrite = profile.role === 'admin'
  const query = useAsyncData(async () => {
    const [drivers, vehicles] = await Promise.all([listDrivers(true), listVehicles(true)])
    return { drivers, vehicles }
  }, [])
  const drivers = query.data?.drivers ?? EMPTY_DRIVERS
  const vehicles = query.data?.vehicles ?? EMPTY_VEHICLES

  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<DriverStatusFilter>('all')
  const [showHidden, setShowHidden] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<DriverProfile | null>(null)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [notes, setNotes] = useState('')
  const [target, setTarget] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [banner, setBanner] = useState<Banner | null>(null)
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [unassignPending, setUnassignPending] = useState<{
    action: PendingAction
    vehicles: string
  } | null>(null)
  const [historyPending, setHistoryPending] = useState<{
    driver: DriverProfile
    references: string
  } | null>(null)

  const visible = filterDrivers(drivers, { search, filter, showHidden })

  function assignedPlates(driver: DriverProfile): string {
    const plates = vehicles
      .filter((vehicle) => vehicle.currentDriverId === driver.id)
      .map((vehicle) => vehicle.plateNumber)
    return plates.length > 0 ? plates.join(', ') : '—'
  }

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
    setFormOpen(true)
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setBanner(null)
    const parsed = driverInputSchema.safeParse({
      name: name.trim(),
      phone: phone.trim(),
      notes,
      securityDepositTargetLkr: target.trim() === '' ? null : parseNumberInput(target),
      status: editing ? driverStatus(editing) : 'active',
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
      setFormOpen(false)
      setEditing(null)
      setBanner({ tone: 'success', text: t('drivers.saved') })
      query.reload()
    } catch (reason) {
      setBanner({ tone: 'error', text: t(errorMessageKey(reason, 'settings.driverError')) })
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
          status: driverStatus(driver),
        },
        profile.uid,
      )
      setBanner({ tone: 'success', text: t('settings.copyVehicleTargetDone') })
      query.reload()
    } catch (reason) {
      setBanner({ tone: 'error', text: t(errorMessageKey(reason, 'settings.driverError')) })
    } finally {
      setBusyId(null)
    }
  }

  async function runAction(action: PendingAction, unassign: boolean) {
    setBanner(null)
    setBusyId(action.driver.id)
    try {
      if (action.kind === 'status') {
        await setDriverStatus(action.driver.id, action.status, profile.uid, { unassign })
        setBanner({ tone: 'success', text: t('drivers.statusSaved') })
      } else {
        await removeDriver(action.driver.id, profile.uid, { unassign })
        setBanner({ tone: 'success', text: t('drivers.removed') })
      }
      setPending(null)
      setUnassignPending(null)
      query.reload()
    } catch (reason) {
      if (reason instanceof AppError && reason.code === 'driver_assigned') {
        const assigned = (reason.details?.vehicles as { plateNumber: string }[]) ?? []
        setPending(null)
        setUnassignPending({
          action,
          vehicles: assigned.map((vehicle) => vehicle.plateNumber).join(', '),
        })
      } else if (reason instanceof AppError && reason.code === 'driver_has_history') {
        const references = (reason.details?.references as string[]) ?? []
        setPending(null)
        setUnassignPending(null)
        setHistoryPending({ driver: action.driver, references: references.join(', ') })
      } else {
        setPending(null)
        setUnassignPending(null)
        setBanner({
          tone: 'error',
          text: t(errorMessageKey(reason, 'settings.driverError')),
        })
      }
    } finally {
      setBusyId(null)
    }
  }

  function rowActions(driver: DriverProfile) {
    if (!canWrite) return null
    const status = driverStatus(driver)
    const busy = busyId === driver.id
    const copyTarget =
      driver.securityDepositTargetLkr == null
        ? vehicles.find(
            (vehicle) =>
              vehicle.currentDriverId === driver.id &&
              (vehicle.securityDepositTargetLkr ?? 0) > 0,
          )?.securityDepositTargetLkr
        : null
    return (
      <div className="flex flex-wrap gap-1.5">
        {copyTarget != null && (
          <button
            type="button"
            className="btn-secondary min-h-9 px-2.5 text-xs"
            disabled={busy}
            onClick={() => void copyVehicleTarget(driver, copyTarget)}
          >
            {t('settings.copyVehicleTarget', { amount: formatLkr(copyTarget) })}
          </button>
        )}
        <button
          type="button"
          className="btn-secondary min-h-9 px-2.5 text-xs"
          disabled={busy}
          onClick={() => startEdit(driver)}
        >
          {t('common.edit')}
        </button>
        {status === 'active' && (
          <>
            <button
              type="button"
              className="btn-secondary min-h-9 px-2.5 text-xs"
              disabled={busy}
              onClick={() => setPending({ kind: 'status', driver, status: 'suspended' })}
            >
              {t('drivers.suspend')}
            </button>
            <button
              type="button"
              className="btn-secondary min-h-9 px-2.5 text-xs"
              disabled={busy}
              onClick={() => setPending({ kind: 'status', driver, status: 'hidden' })}
            >
              {t('drivers.hide')}
            </button>
          </>
        )}
        {status === 'suspended' && (
          <>
            <button
              type="button"
              className="btn-secondary min-h-9 px-2.5 text-xs"
              disabled={busy}
              onClick={() => setPending({ kind: 'status', driver, status: 'active' })}
            >
              {t('drivers.reactivate')}
            </button>
            <button
              type="button"
              className="btn-secondary min-h-9 px-2.5 text-xs"
              disabled={busy}
              onClick={() => setPending({ kind: 'status', driver, status: 'hidden' })}
            >
              {t('drivers.hide')}
            </button>
          </>
        )}
        {status === 'hidden' && (
          <button
            type="button"
            className="btn-secondary min-h-9 px-2.5 text-xs"
            disabled={busy}
            onClick={() => setPending({ kind: 'status', driver, status: 'active' })}
          >
            {t('drivers.unhide')}
          </button>
        )}
        <button
          type="button"
          className="btn-ghost min-h-9 px-2.5 text-xs text-danger"
          disabled={busy}
          onClick={() => setPending({ kind: 'remove', driver })}
        >
          {t('drivers.remove')}
        </button>
      </div>
    )
  }

  const addButton = canWrite ? (
    <button type="button" className="btn-primary" onClick={() => startEdit(null)}>
      <Icon name="plus" className="h-4 w-4" />
      {t('drivers.add')}
    </button>
  ) : null

  const initialLoading = query.loading && !query.data
  const emptyTitle =
    drivers.length === 0 ? t('drivers.noDrivers') : t('drivers.noMatch')

  const pendingTitle = pending
    ? pending.kind === 'remove'
      ? t('drivers.confirmRemoveTitle', { name: pending.driver.name })
      : pending.status === 'suspended'
        ? t('drivers.confirmSuspendTitle', { name: pending.driver.name })
        : pending.status === 'hidden'
          ? t('drivers.confirmHideTitle', { name: pending.driver.name })
          : t('drivers.confirmReactivateTitle', { name: pending.driver.name })
    : ''
  const pendingBody = pending
    ? pending.kind === 'remove'
      ? t('drivers.confirmRemoveBody')
      : pending.status === 'suspended'
        ? t('drivers.confirmSuspendBody')
        : pending.status === 'hidden'
          ? t('drivers.confirmHideBody')
          : t('drivers.confirmReactivateBody')
    : ''

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('drivers.title')}
        subtitle={t('drivers.subtitle')}
        icon="driver"
        actions={addButton}
      />

      {!canWrite && <Notice tone="info">{t('drivers.readOnlyNote')}</Notice>}
      {banner && (
        <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
          {banner.text}
        </Notice>
      )}

      {formOpen && canWrite && (
        <form
          onSubmit={onSubmit}
          noValidate
          className="card space-y-3 p-4 sm:p-5"
        >
          <h2 className="font-display text-xl font-medium text-ink-900">
            {editing ? t('drivers.edit') : t('drivers.add')}
          </h2>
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
          <p className="text-xs text-ink-500">{t('settings.driverDepositTargetHelp')}</p>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? t('common.saving') : editing ? t('common.save') : t('drivers.add')}
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={saving}
              onClick={() => {
                setFormOpen(false)
                setEditing(null)
              }}
            >
              {t('common.cancel')}
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-56">
          <label className="sr-only" htmlFor="drivers-search">
            {t('common.search')}
          </label>
          <input
            id="drivers-search"
            type="search"
            className="input"
            placeholder={t('drivers.searchPlaceholder')}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <div
          role="group"
          aria-label={t('common.filter')}
          className="flex gap-1 overflow-x-auto rounded-xl border border-line bg-surface p-1"
        >
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={filter === item.id}
              onClick={() => setFilter(item.id)}
              className={`min-h-9 shrink-0 whitespace-nowrap rounded-lg px-3 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25 ${
                filter === item.id
                  ? 'bg-primary text-on-primary'
                  : 'text-ink-500 hover:bg-page hover:text-ink-900'
              }`}
            >
              {t(item.label)}
            </button>
          ))}
        </div>
        <label className="flex min-h-9 items-center gap-2 text-sm text-ink-700">
          <input
            type="checkbox"
            className="h-4 w-4 accent-primary"
            checked={showHidden}
            onChange={(event) => setShowHidden(event.target.checked)}
          />
          {t('drivers.showHidden')}
        </label>
      </div>

      {initialLoading ? (
        <LoadingState />
      ) : query.error && !query.data ? (
        <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
      ) : (
        <>
          <EntityTable
            rows={visible}
            emptyTitle={emptyTitle}
            emptyHint={drivers.length === 0 ? t('drivers.noDriversHint') : undefined}
            emptyAction={drivers.length === 0 ? addButton : undefined}
            actions={canWrite ? rowActions : undefined}
            columns={[
              {
                key: 'name',
                header: t('drivers.name'),
                render: (driver) => (
                  <span className="font-semibold text-ink-900">{driver.name}</span>
                ),
              },
              {
                key: 'phone',
                header: t('drivers.phone'),
                render: (driver) => <span className="tnum">{driver.phone || '—'}</span>,
              },
              {
                key: 'vehicle',
                header: t('drivers.assignedVehicle'),
                render: (driver) => assignedPlates(driver),
              },
              {
                key: 'target',
                header: t('drivers.depositTarget'),
                render: (driver) =>
                  driver.securityDepositTargetLkr == null
                    ? '—'
                    : formatLkr(driver.securityDepositTargetLkr),
              },
              {
                key: 'status',
                header: t('common.status'),
                render: (driver) => <StatusPill status={driverStatus(driver)} />,
              },
            ]}
          />
          <EntityCardList
            rows={visible}
            emptyTitle={emptyTitle}
            emptyHint={drivers.length === 0 ? t('drivers.noDriversHint') : undefined}
            emptyAction={drivers.length === 0 ? addButton : undefined}
            renderCard={(driver) => (
              <EntityCard
                key={driver.id}
                title={driver.name}
                subtitle={
                  <>
                    {driver.phone || '—'} · {assignedPlates(driver)}
                    {driver.securityDepositTargetLkr != null
                      ? ` · ${t('drivers.depositTarget')}: ${formatLkr(driver.securityDepositTargetLkr)}`
                      : ''}
                  </>
                }
                status={driverStatus(driver)}
                actions={rowActions(driver)}
              />
            )}
          />
        </>
      )}

      <ConfirmDialog
        open={pending !== null}
        title={pendingTitle}
        body={pendingBody}
        confirmLabel={
          pending?.kind === 'remove'
            ? t('drivers.remove')
            : pending?.status === 'suspended'
              ? t('drivers.suspend')
              : pending?.status === 'hidden'
                ? t('drivers.hide')
                : t('drivers.reactivate')
        }
        cancelLabel={t('common.cancel')}
        destructive={pending?.kind === 'remove'}
        busy={busyId !== null}
        onConfirm={() => pending && void runAction(pending, false)}
        onCancel={() => setPending(null)}
      />

      <ConfirmDialog
        open={unassignPending !== null}
        title={
          unassignPending
            ? t('drivers.unassignTitle', {
                name: unassignPending.action.driver.name,
                vehicles: unassignPending.vehicles,
              })
            : ''
        }
        body={t('drivers.unassignBody')}
        confirmLabel={t('drivers.unassignAndContinue')}
        cancelLabel={t('common.cancel')}
        busy={busyId !== null}
        onConfirm={() =>
          unassignPending && void runAction(unassignPending.action, true)
        }
        onCancel={() => setUnassignPending(null)}
      />

      <ConfirmDialog
        open={historyPending !== null}
        title={t('drivers.hasHistoryTitle')}
        body={
          historyPending
            ? t('drivers.hasHistoryBody', {
                name: historyPending.driver.name,
                references: historyPending.references,
              })
            : ''
        }
        confirmLabel={t('drivers.suspend')}
        cancelLabel={t('common.close')}
        busy={busyId !== null}
        onConfirm={() => {
          if (!historyPending) return
          const driver = historyPending.driver
          setHistoryPending(null)
          void runAction({ kind: 'status', driver, status: 'suspended' }, false)
        }}
        onCancel={() => setHistoryPending(null)}
      >
        {historyPending && (
          <div className="mt-4">
            <button
              type="button"
              className="btn-secondary"
              disabled={busyId !== null}
              onClick={() => {
                const driver = historyPending.driver
                setHistoryPending(null)
                void runAction({ kind: 'status', driver, status: 'hidden' }, false)
              }}
            >
              {t('drivers.hide')}
            </button>
          </div>
        )}
      </ConfirmDialog>
    </div>
  )
}
