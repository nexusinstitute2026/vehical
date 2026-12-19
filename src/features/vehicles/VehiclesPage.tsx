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
import { fieldErrors, vehicleInputSchema } from '@/domain/schemas'
import { isValidDriverPhone } from '@/domain/driver'
import {
  accountStatus,
  driverStatus,
  filterVehicles,
  pickerAccounts,
  pickerDrivers,
  vehicleStatus,
  type VehicleStatus,
  type VehicleStatusFilter,
} from '@/domain/entityStatus'
import { AppError } from '@/lib/errors'
import { formatLkr } from '@/lib/format'
import { useI18n, type MessageKey } from '@/lib/i18n'
import { listAccounts } from '@/services/catalog'
import { listDrivers } from '@/services/drivers'
import {
  createVehicle,
  listVehicles,
  removeVehicle,
  setVehicleStatus,
  updateVehicle,
} from '@/services/vehicles'
import type { Account, DriverProfile, Vehicle } from '@/types/models'

type Banner = { tone: NoticeTone; text: string }
type PendingAction =
  | { kind: 'status'; vehicle: Vehicle; status: VehicleStatus }
  | { kind: 'remove'; vehicle: Vehicle }

const EMPTY_VEHICLES: Vehicle[] = []
const EMPTY_ACCOUNTS: Account[] = []
const EMPTY_DRIVERS: DriverProfile[] = []
const FILTERS: { id: VehicleStatusFilter; label: MessageKey }[] = [
  { id: 'all', label: 'vehicles.filter.all' },
  { id: 'active', label: 'vehicles.filter.active' },
  { id: 'inactive', label: 'vehicles.filter.inactive' },
  { id: 'hidden', label: 'vehicles.filter.hidden' },
]
const STATUSES: VehicleStatus[] = ['active', 'inactive', 'hidden']

function FieldError({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p role="alert" className="mt-1 text-xs font-medium text-danger">
      {message}
    </p>
  )
}

/**
 * Modular CRUD Phase 2: Vehicles main-menu page (admin/manager; writes are
 * admin-only by rules, so a manager sees a read-only list). Settings →
 * Vehicles redirects here — one implementation.
 */
export function VehiclesPage() {
  const { t } = useI18n()
  const profile = useProfile()
  const canWrite = profile.role === 'admin'
  const query = useAsyncData(async () => {
    const [vehicles, accounts, drivers] = await Promise.all([
      listVehicles(true),
      listAccounts(true),
      listDrivers(true),
    ])
    return { vehicles, accounts, drivers }
  }, [])
  const vehicles = query.data?.vehicles ?? EMPTY_VEHICLES
  const accounts = query.data?.accounts ?? EMPTY_ACCOUNTS
  const drivers = query.data?.drivers ?? EMPTY_DRIVERS

  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<VehicleStatusFilter>('all')
  const [showHidden, setShowHidden] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Vehicle | null>(null)
  const [plateNumber, setPlateNumber] = useState('')
  const [accountId, setAccountId] = useState('')
  const [currentDriverId, setCurrentDriverId] = useState('')
  const [driverName, setDriverName] = useState('')
  const [driverPhone, setDriverPhone] = useState('')
  const [status, setStatus] = useState<VehicleStatus>('active')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [banner, setBanner] = useState<Banner | null>(null)
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [historyPending, setHistoryPending] = useState<{
    vehicle: Vehicle
    references: string
  } | null>(null)

  const visible = filterVehicles(vehicles, { search, filter, showHidden })
  const accountNames = new Map(accounts.map((account) => [account.id, account.name]))
  const driverNames = new Map(drivers.map((driver) => [driver.id, driver.name]))
  const selectedAccountId = accountId || pickerAccounts(accounts)[0]?.id || ''

  function currentDriverLabel(vehicle: Vehicle): string {
    return (
      (vehicle.currentDriverId && driverNames.get(vehicle.currentDriverId)) ||
      vehicle.driverName ||
      '—'
    )
  }

  function startEdit(vehicle: Vehicle | null) {
    setEditing(vehicle)
    setPlateNumber(vehicle?.plateNumber ?? '')
    setAccountId(vehicle?.accountId ?? '')
    setCurrentDriverId(vehicle?.currentDriverId ?? '')
    setDriverName(vehicle?.driverName ?? '')
    setDriverPhone(vehicle?.driverPhone ?? '')
    setStatus(vehicle ? vehicleStatus(vehicle) : 'active')
    setErrors({})
    setBanner(null)
    setFormOpen(true)
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setBanner(null)
    const chosenDriver = drivers.find((driver) => driver.id === currentDriverId)
    const parsed = vehicleInputSchema.safeParse({
      plateNumber: plateNumber.trim(),
      accountId: selectedAccountId,
      currentDriverId: chosenDriver?.id ?? null,
      driverName: chosenDriver ? chosenDriver.name : driverName.trim(),
      driverPhone: chosenDriver ? chosenDriver.phone : driverPhone.trim(),
      status,
    })
    if (!parsed.success || !isValidDriverPhone(driverPhone)) {
      const next: Record<string, string> = {}
      if (!parsed.success) {
        for (const key of Object.keys(fieldErrors(parsed.error))) {
          next[key] =
            key === 'plateNumber'
              ? t('settings.plateRequired')
              : key === 'driverPhone'
                ? t('settings.driverPhoneInvalid')
                : t('common.required')
        }
      }
      if (!isValidDriverPhone(driverPhone)) next.driverPhone = t('settings.driverPhoneInvalid')
      setErrors(next)
      return
    }
    setErrors({})
    setSaving(true)
    try {
      const input = {
        accountId: parsed.data.accountId,
        currentDriverId: parsed.data.currentDriverId ?? null,
        driverName: parsed.data.driverName,
        driverPhone: parsed.data.driverPhone,
        status: parsed.data.status ?? status,
        actorUid: profile.uid,
      }
      if (editing) await updateVehicle(editing.id, input)
      else await createVehicle({ ...input, plateNumber: parsed.data.plateNumber })
      setFormOpen(false)
      setEditing(null)
      setBanner({ tone: 'success', text: t('vehicles.saved') })
      query.reload()
    } catch (reason) {
      setBanner({ tone: 'error', text: t(errorMessageKey(reason, 'vehicles.error')) })
    } finally {
      setSaving(false)
    }
  }

  async function runAction(action: PendingAction) {
    setBanner(null)
    setBusyId(action.vehicle.id)
    try {
      if (action.kind === 'status') {
        await setVehicleStatus(action.vehicle.id, action.status, profile.uid)
        setBanner({ tone: 'success', text: t('vehicles.statusSaved') })
      } else {
        await removeVehicle(action.vehicle.id, profile.uid)
        setBanner({ tone: 'success', text: t('vehicles.removed') })
      }
      setPending(null)
      query.reload()
    } catch (reason) {
      setPending(null)
      if (reason instanceof AppError && reason.code === 'vehicle_has_history') {
        const references = (reason.details?.references as string[]) ?? []
        setHistoryPending({ vehicle: action.vehicle, references: references.join(', ') })
      } else {
        setBanner({
          tone: 'error',
          text: t(errorMessageKey(reason, 'vehicles.error')),
        })
      }
    } finally {
      setBusyId(null)
    }
  }

  function rowActions(vehicle: Vehicle) {
    if (!canWrite) return null
    const vehicleState = vehicleStatus(vehicle)
    const busy = busyId === vehicle.id
    return (
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          className="btn-secondary min-h-9 px-2.5 text-xs"
          disabled={busy}
          onClick={() => startEdit(vehicle)}
        >
          {t('common.edit')}
        </button>
        {vehicleState === 'active' && (
          <>
            <button
              type="button"
              className="btn-secondary min-h-9 px-2.5 text-xs"
              disabled={busy}
              onClick={() => setPending({ kind: 'status', vehicle, status: 'inactive' })}
            >
              {t('vehicles.deactivate')}
            </button>
            <button
              type="button"
              className="btn-secondary min-h-9 px-2.5 text-xs"
              disabled={busy}
              onClick={() => setPending({ kind: 'status', vehicle, status: 'hidden' })}
            >
              {t('vehicles.hide')}
            </button>
          </>
        )}
        {vehicleState === 'inactive' && (
          <>
            <button
              type="button"
              className="btn-secondary min-h-9 px-2.5 text-xs"
              disabled={busy}
              onClick={() => setPending({ kind: 'status', vehicle, status: 'active' })}
            >
              {t('vehicles.reactivate')}
            </button>
            <button
              type="button"
              className="btn-secondary min-h-9 px-2.5 text-xs"
              disabled={busy}
              onClick={() => setPending({ kind: 'status', vehicle, status: 'hidden' })}
            >
              {t('vehicles.hide')}
            </button>
          </>
        )}
        {vehicleState === 'hidden' && (
          <button
            type="button"
            className="btn-secondary min-h-9 px-2.5 text-xs"
            disabled={busy}
            onClick={() => setPending({ kind: 'status', vehicle, status: 'active' })}
          >
            {t('vehicles.unhide')}
          </button>
        )}
        <button
          type="button"
          className="btn-ghost min-h-9 px-2.5 text-xs text-danger"
          disabled={busy}
          onClick={() => setPending({ kind: 'remove', vehicle })}
        >
          {t('vehicles.remove')}
        </button>
      </div>
    )
  }

  const addButton = canWrite ? (
    <button type="button" className="btn-primary" onClick={() => startEdit(null)}>
      <Icon name="plus" className="h-4 w-4" />
      {t('vehicles.add')}
    </button>
  ) : null

  const initialLoading = query.loading && !query.data
  const emptyTitle = vehicles.length === 0 ? t('vehicles.noVehicles') : t('vehicles.noMatch')

  const pendingTitle = pending
    ? pending.kind === 'remove'
      ? t('vehicles.confirmRemoveTitle', { plate: pending.vehicle.plateNumber })
      : pending.status === 'inactive'
        ? t('vehicles.confirmDeactivateTitle', { plate: pending.vehicle.plateNumber })
        : pending.status === 'hidden'
          ? t('vehicles.confirmHideTitle', { plate: pending.vehicle.plateNumber })
          : t('vehicles.confirmReactivateTitle', { plate: pending.vehicle.plateNumber })
    : ''
  const pendingBody = pending
    ? pending.kind === 'remove'
      ? t('vehicles.confirmRemoveBody')
      : pending.status === 'inactive'
        ? t('vehicles.confirmDeactivateBody')
        : pending.status === 'hidden'
          ? t('vehicles.confirmHideBody')
          : t('vehicles.confirmReactivateBody')
    : ''

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('vehicles.title')}
        subtitle={t('vehicles.subtitle')}
        icon="truck"
        actions={addButton}
      />

      {!canWrite && <Notice tone="info">{t('vehicles.readOnlyNote')}</Notice>}
      {banner && (
        <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
          {banner.text}
        </Notice>
      )}

      {formOpen && canWrite && (
        <form onSubmit={onSubmit} noValidate className="card space-y-3 p-4 sm:p-5">
          <h2 className="font-display text-xl font-medium text-ink-900">
            {editing ? t('vehicles.edit') : t('vehicles.add')}
          </h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label text-xs" htmlFor="vehicle-plate">
                {t('settings.plate')}
              </label>
              <input
                id="vehicle-plate"
                type="text"
                className="input uppercase"
                placeholder={t('settings.platePlaceholder')}
                value={plateNumber}
                disabled={editing !== null}
                onChange={(event) => setPlateNumber(event.target.value)}
              />
              <FieldError message={errors.plateNumber} />
              {editing && <p className="mt-1 text-xs text-ink-500">{t('vehicles.plateNote')}</p>}
            </div>
            <div>
              <label className="label text-xs" htmlFor="vehicle-account">
                {t('vehicles.incomeAccount')}
              </label>
              <select
                id="vehicle-account"
                className="input"
                value={selectedAccountId}
                onChange={(event) => setAccountId(event.target.value)}
              >
                <option value="">{t('common.account')}…</option>
                {pickerAccounts(accounts, accountId || null).map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name}
                    {accountStatus(account) !== 'active'
                      ? ` (${t(`entity.status.${accountStatus(account)}`)})`
                      : ''}
                  </option>
                ))}
              </select>
              <FieldError message={errors.accountId} />
              <p className="mt-1 text-xs text-ink-500">{t('vehicles.accountNote')}</p>
            </div>
            <div>
              <label className="label text-xs" htmlFor="vehicle-current-driver">
                {t('vehicles.currentDriver')}
              </label>
              <select
                id="vehicle-current-driver"
                className="input"
                value={currentDriverId}
                onChange={(event) => setCurrentDriverId(event.target.value)}
              >
                <option value="">{t('settings.noCurrentDriver')}</option>
                {pickerDrivers(drivers, editing?.currentDriverId).map((driver) => (
                  <option key={driver.id} value={driver.id}>
                    {driver.name}
                    {driverStatus(driver) !== 'active'
                      ? ` (${t(`entity.status.${driverStatus(driver)}`)})`
                      : ''}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-ink-500">
                {t('settings.currentDriverHelp')} {t('settings.driverChangeKeeps')}
              </p>
            </div>
            <div>
              <label className="label text-xs" htmlFor="vehicle-display-name">
                {t('vehicles.displayName')}
              </label>
              <input
                id="vehicle-display-name"
                type="text"
                className="input"
                value={driverName}
                onChange={(event) => setDriverName(event.target.value)}
              />
              <FieldError message={errors.driverName} />
            </div>
            <div>
              <label className="label text-xs" htmlFor="vehicle-driver-phone">
                {t('vehicles.driverPhone')}
              </label>
              <input
                id="vehicle-driver-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                className="input tnum"
                placeholder="077 123 4567"
                value={driverPhone}
                onChange={(event) => setDriverPhone(event.target.value)}
              />
              <FieldError message={errors.driverPhone} />
            </div>
            <div>
              <label className="label text-xs" htmlFor="vehicle-status">
                {t('common.status')}
              </label>
              <select
                id="vehicle-status"
                className="input"
                value={status}
                onChange={(event) => setStatus(event.target.value as VehicleStatus)}
              >
                {STATUSES.map((item) => (
                  <option key={item} value={item}>
                    {t(`entity.status.${item}`)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {editing && editing.securityDepositTargetLkr != null && (
            <p className="text-xs text-ink-500">
              {t('vehicles.legacyDepositTarget')}:{' '}
              {formatLkr(editing.securityDepositTargetLkr)} —{' '}
              {t('vehicles.legacyDepositTargetHelp')}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? t('common.saving') : editing ? t('common.save') : t('vehicles.add')}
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
          <label className="sr-only" htmlFor="vehicles-search">
            {t('common.search')}
          </label>
          <input
            id="vehicles-search"
            type="search"
            className="input"
            placeholder={t('vehicles.searchPlaceholder')}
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
          {t('vehicles.showHidden')}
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
            emptyHint={vehicles.length === 0 ? t('vehicles.noVehiclesHint') : undefined}
            emptyAction={vehicles.length === 0 ? addButton : undefined}
            actions={canWrite ? rowActions : undefined}
            columns={[
              {
                key: 'plate',
                header: t('vehicles.plate'),
                render: (vehicle) => (
                  <span className="font-semibold text-ink-900">{vehicle.plateNumber}</span>
                ),
              },
              {
                key: 'displayName',
                header: t('vehicles.displayName'),
                render: (vehicle) => vehicle.driverName || '—',
              },
              {
                key: 'account',
                header: t('vehicles.incomeAccount'),
                render: (vehicle) => accountNames.get(vehicle.accountId) ?? vehicle.accountId,
              },
              {
                key: 'driver',
                header: t('vehicles.currentDriver'),
                render: (vehicle) => currentDriverLabel(vehicle),
              },
              {
                key: 'phone',
                header: t('vehicles.driverPhone'),
                render: (vehicle) => (
                  <span className="tnum">{vehicle.driverPhone || '—'}</span>
                ),
              },
              {
                key: 'status',
                header: t('common.status'),
                render: (vehicle) => <StatusPill status={vehicleStatus(vehicle)} />,
              },
            ]}
          />
          <EntityCardList
            rows={visible}
            emptyTitle={emptyTitle}
            emptyHint={vehicles.length === 0 ? t('vehicles.noVehiclesHint') : undefined}
            emptyAction={vehicles.length === 0 ? addButton : undefined}
            renderCard={(vehicle) => (
              <EntityCard
                key={vehicle.id}
                title={vehicle.plateNumber}
                subtitle={
                  <>
                    {currentDriverLabel(vehicle)}
                    {vehicle.driverPhone ? ` · ${vehicle.driverPhone}` : ''} ·{' '}
                    {accountNames.get(vehicle.accountId) ?? vehicle.accountId}
                  </>
                }
                status={vehicleStatus(vehicle)}
                actions={rowActions(vehicle)}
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
            ? t('vehicles.remove')
            : pending?.status === 'inactive'
              ? t('vehicles.deactivate')
              : pending?.status === 'hidden'
                ? t('vehicles.hide')
                : t('vehicles.reactivate')
        }
        cancelLabel={t('common.cancel')}
        destructive={pending?.kind === 'remove'}
        busy={busyId !== null}
        onConfirm={() => pending && void runAction(pending)}
        onCancel={() => setPending(null)}
      />

      <ConfirmDialog
        open={historyPending !== null}
        title={t('vehicles.hasHistoryTitle')}
        body={
          historyPending
            ? t('vehicles.hasHistoryBody', {
                plate: historyPending.vehicle.plateNumber,
                references: historyPending.references,
              })
            : ''
        }
        confirmLabel={t('vehicles.deactivate')}
        cancelLabel={t('common.close')}
        busy={busyId !== null}
        onConfirm={() => {
          if (!historyPending) return
          const vehicle = historyPending.vehicle
          setHistoryPending(null)
          void runAction({ kind: 'status', vehicle, status: 'inactive' })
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
                const vehicle = historyPending.vehicle
                setHistoryPending(null)
                void runAction({ kind: 'status', vehicle, status: 'hidden' })
              }}
            >
              {t('vehicles.hide')}
            </button>
          </div>
        )}
      </ConfirmDialog>
    </div>
  )
}
