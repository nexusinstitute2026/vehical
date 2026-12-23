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
import { accountInputSchema, fieldErrors, parseNumberInput } from '@/domain/schemas'
import {
  accountStatus,
  accountTypeChange,
  filterAccounts,
  openingBalanceChange,
  type AccountStatus,
  type AccountStatusFilter,
} from '@/domain/entityStatus'
import { AppError } from '@/lib/errors'
import { formatLkr } from '@/lib/format'
import { useI18n, type MessageKey } from '@/lib/i18n'
import {
  countAccountTransactions,
  createAccount,
  listAccounts,
  moveAccountRecords,
  previewMoveAccountRecords,
  removeAccount,
  setAccountStatus,
  setMainAccount,
  updateAccount,
  type MoveAccountPreview,
} from '@/services/accounts'
import type { Account, AccountType } from '@/types/models'

type Banner = { tone: NoticeTone; text: string }
type PendingAction =
  | { kind: 'status'; account: Account; status: AccountStatus }
  | { kind: 'remove'; account: Account }
  | { kind: 'setMain'; account: Account }
interface PendingEdit {
  account: Account
  input: {
    name: string
    type: AccountType
    openingBalanceLkr: number | null
    openingBalanceDate: string | null
  }
  /** Live transaction count; null when the type did not change. */
  transactionCount: number | null
}

const EMPTY_ACCOUNTS: Account[] = []
const ACCOUNT_TYPES: AccountType[] = ['vehicle', 'loan', 'investment', 'cash']
const FILTERS: { id: AccountStatusFilter; label: MessageKey }[] = [
  { id: 'all', label: 'moneyAccounts.filter.all' },
  { id: 'active', label: 'moneyAccounts.filter.active' },
  { id: 'inactive', label: 'moneyAccounts.filter.inactive' },
  { id: 'hidden', label: 'moneyAccounts.filter.hidden' },
]

function accountTypeLabelKey(type: AccountType): MessageKey {
  return type === 'vehicle'
    ? 'settings.accountType.vehicle'
    : type === 'loan'
      ? 'settings.accountType.loan'
      : type === 'investment'
        ? 'settings.accountType.investment'
        : 'settings.accountType.cash'
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p role="alert" className="mt-1 text-xs font-medium text-danger">
      {message}
    </p>
  )
}

/**
 * Modular CRUD Phase 3: Money accounts main-menu page (admin/manager;
 * writes are admin-only by rules, so a manager sees a read-only list).
 * Settings → Money accounts redirects here — one implementation. The
 * transaction ledger keeps the /accounts route under the name "Ledger".
 */
export function MoneyAccountsPage() {
  const { t } = useI18n()
  const profile = useProfile()
  const canWrite = profile.role === 'admin'
  const query = useAsyncData(() => listAccounts(true), [])
  const accounts = query.data ?? EMPTY_ACCOUNTS

  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<AccountStatusFilter>('all')
  const [showHidden, setShowHidden] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Account | null>(null)
  const [id, setId] = useState('')
  const [name, setName] = useState('')
  const [type, setType] = useState<AccountType>('cash')
  const [openingBalance, setOpeningBalance] = useState('')
  const [openingDate, setOpeningDate] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [banner, setBanner] = useState<Banner | null>(null)
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [moveFrom, setMoveFrom] = useState<Account | null>(null)
  const [moveTargetId, setMoveTargetId] = useState('')
  const [movePreview, setMovePreview] = useState<MoveAccountPreview | null>(null)
  const [moveBusy, setMoveBusy] = useState(false)
  const [pendingEdit, setPendingEdit] = useState<PendingEdit | null>(null)
  const [historyPending, setHistoryPending] = useState<{
    account: Account
    references: string
  } | null>(null)

  const visible = filterAccounts(accounts, { search, filter, showHidden })

  function openingText(amount: number | null, date: string | null): string {
    if (amount == null || date == null) return t('moneyAccounts.openingNotSet')
    return `${formatLkr(amount)} (${date})`
  }

  function startEdit(account: Account | null) {
    setEditing(account)
    setId(account?.id ?? '')
    setName(account?.name ?? '')
    setType(account?.type ?? 'cash')
    setOpeningBalance(
      account?.openingBalanceLkr == null ? '' : String(account.openingBalanceLkr),
    )
    setOpeningDate(account?.openingBalanceDate ?? '')
    setErrors({})
    setBanner(null)
    setFormOpen(true)
  }

  async function saveEdit(edit: PendingEdit) {
    setSaving(true)
    try {
      await updateAccount(edit.account.id, edit.input, profile.uid)
      setPendingEdit(null)
      setFormOpen(false)
      setEditing(null)
      setBanner({ tone: 'success', text: t('moneyAccounts.saved') })
      query.reload()
    } catch (reason) {
      setPendingEdit(null)
      setBanner({
        tone: 'error',
        text: t(errorMessageKey(reason, 'settings.accountError')),
      })
    } finally {
      setSaving(false)
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setBanner(null)
    const parsed = accountInputSchema.safeParse({
      id: id.trim(),
      name: name.trim(),
      type,
      openingBalanceLkr:
        openingBalance.trim() === '' ? null : parseNumberInput(openingBalance),
      openingBalanceDate: openingDate.trim() === '' ? null : openingDate.trim(),
      status: editing ? accountStatus(editing) : 'active',
    })
    if (!parsed.success) {
      const raw = fieldErrors(parsed.error)
      const next: Record<string, string> = {}
      for (const key of Object.keys(raw)) {
        next[key] =
          key === 'id'
            ? t('settings.accountIdInvalid')
            : key === 'name'
              ? t('settings.accountNameRequired')
              : key.startsWith('openingBalance')
                ? t('settings.openingBalanceInvalid')
                : t('error.invalid')
      }
      setErrors(next)
      return
    }
    setErrors({})
    const input = {
      name: parsed.data.name,
      type: parsed.data.type,
      openingBalanceLkr: parsed.data.openingBalanceLkr ?? null,
      openingBalanceDate: parsed.data.openingBalanceDate ?? null,
    }
    if (!editing) {
      setSaving(true)
      try {
        await createAccount({ id: parsed.data.id, ...input, actorUid: profile.uid })
        setFormOpen(false)
        setBanner({ tone: 'success', text: t('moneyAccounts.saved') })
        query.reload()
      } catch (reason) {
        setBanner({
          tone: 'error',
          text: t(errorMessageKey(reason, 'settings.accountError')),
        })
      } finally {
        setSaving(false)
      }
      return
    }
    // Type and opening-balance changes move profit/cash figures: confirm
    // first, showing the transaction count and the cash change.
    const typeChange = accountTypeChange(editing.type, input.type)
    const openingChange = openingBalanceChange(
      { amountLkr: editing.openingBalanceLkr, date: editing.openingBalanceDate },
      { amountLkr: input.openingBalanceLkr, date: input.openingBalanceDate },
    )
    if (!typeChange.changed && !openingChange.changed) {
      await saveEdit({ account: editing, input, transactionCount: null })
      return
    }
    setSaving(true)
    try {
      const transactionCount = typeChange.changed
        ? await countAccountTransactions(editing.id)
        : null
      setPendingEdit({ account: editing, input, transactionCount })
    } catch (reason) {
      setBanner({
        tone: 'error',
        text: t(errorMessageKey(reason, 'settings.accountError')),
      })
    } finally {
      setSaving(false)
    }
  }

  async function runAction(action: PendingAction) {
    setBanner(null)
    setBusyId(action.account.id)
    try {
      if (action.kind === 'setMain') {
        await setMainAccount(action.account.id, profile.uid)
        setPending(null)
        setBanner({
          tone: 'success',
          text: t('accounts.setMainDone', { name: action.account.name }),
        })
        query.reload()
        return
      }
      if (action.kind === 'status') {
        await setAccountStatus(action.account.id, action.status, profile.uid)
        setBanner({ tone: 'success', text: t('moneyAccounts.statusSaved') })
      } else {
        await removeAccount(action.account.id, profile.uid)
        setBanner({ tone: 'success', text: t('moneyAccounts.removed') })
      }
      setPending(null)
      query.reload()
    } catch (reason) {
      if (reason instanceof AppError && reason.code === 'account_has_history') {
        const references = (reason.details?.references as string[]) ?? []
        setPending(null)
        setHistoryPending({ account: action.account, references: references.join(', ') })
      } else {
        setPending(null)
        setBanner({
          tone: 'error',
          text: t(errorMessageKey(reason, 'settings.accountError')),
        })
      }
    } finally {
      setBusyId(null)
    }
  }

  async function openMoveDialog(account: Account) {
    setMoveFrom(account)
    const fallbackTarget =
      accounts.find((a) => a.id !== account.id && accountStatus(a) === 'active')?.id ?? ''
    setMoveTargetId(fallbackTarget)
    setMovePreview(null)
    if (fallbackTarget) {
      try {
        setMovePreview(await previewMoveAccountRecords(account.id, fallbackTarget))
      } catch {
        setMovePreview(null)
      }
    }
  }

  async function confirmMoveRecords() {
    if (!moveFrom || !moveTargetId) {
      setBanner({ tone: 'error', text: t('accounts.moveRecordsSelectTarget') })
      return
    }
    setMoveBusy(true)
    try {
      const moved = await moveAccountRecords({
        fromAccountId: moveFrom.id,
        toAccountId: moveTargetId,
        actorUid: profile.uid,
      })
      const targetName = accounts.find((a) => a.id === moveTargetId)?.name ?? moveTargetId
      setMoveFrom(null)
      setMovePreview(null)
      setBanner({
        tone: 'success',
        text: t('accounts.moveRecordsDone', {
          txns: moved.txnsMoved,
          logs: moved.logsMoved,
          entries: moved.driverEntriesMoved,
          target: targetName,
        }),
      })
      query.reload()
    } catch (reason) {
      setMoveFrom(null)
      setBanner({
        tone: 'error',
        text: t(errorMessageKey(reason, 'accounts.moveRecordsError')),
      })
    } finally {
      setMoveBusy(false)
    }
  }

  function rowActions(account: Account) {
    if (!canWrite) return null
    const status = accountStatus(account)
    const busy = busyId === account.id
    const button = (
      label: MessageKey,
      onClick: () => void,
      danger = false,
    ) => (
      <button
        type="button"
        className={
          danger
            ? 'btn-ghost min-h-9 px-2.5 text-xs text-danger'
            : 'btn-secondary min-h-9 px-2.5 text-xs'
        }
        disabled={busy}
        onClick={onClick}
      >
        {t(label)}
      </button>
    )
    return (
      <div className="flex flex-wrap gap-1.5">
        {button('common.edit', () => startEdit(account))}
        {status === 'active' && !account.isMain &&
          button('accounts.setMain', () =>
            setPending({ kind: 'setMain', account }),
          )}
        {button('accounts.moveRecords', () => void openMoveDialog(account))}
        {status === 'active' && (
          <>
            {button('moneyAccounts.deactivate', () =>
              setPending({ kind: 'status', account, status: 'inactive' }),
            )}
            {button('moneyAccounts.hide', () =>
              setPending({ kind: 'status', account, status: 'hidden' }),
            )}
          </>
        )}
        {status === 'inactive' && (
          <>
            {button('moneyAccounts.reactivate', () =>
              setPending({ kind: 'status', account, status: 'active' }),
            )}
            {button('moneyAccounts.hide', () =>
              setPending({ kind: 'status', account, status: 'hidden' }),
            )}
          </>
        )}
        {status === 'hidden' &&
          button('moneyAccounts.unhide', () =>
            setPending({ kind: 'status', account, status: 'active' }),
          )}
        {button(
          'moneyAccounts.remove',
          () => setPending({ kind: 'remove', account }),
          true,
        )}
      </div>
    )
  }

  const addButton = canWrite ? (
    <button type="button" className="btn-primary" onClick={() => startEdit(null)}>
      <Icon name="plus" className="h-4 w-4" />
      {t('moneyAccounts.add')}
    </button>
  ) : null

  const initialLoading = query.loading && !query.data
  const emptyTitle =
    accounts.length === 0 ? t('moneyAccounts.noAccounts') : t('moneyAccounts.noMatch')

  const pendingTitle = pending
    ? pending.kind === 'setMain'
      ? t('accounts.setMainConfirmTitle', { name: pending.account.name })
      : pending.kind === 'remove'
      ? t('moneyAccounts.confirmRemoveTitle', { name: pending.account.name })
      : pending.status === 'inactive'
        ? t('moneyAccounts.confirmDeactivateTitle', { name: pending.account.name })
        : pending.status === 'hidden'
          ? t('moneyAccounts.confirmHideTitle', { name: pending.account.name })
          : t('moneyAccounts.confirmReactivateTitle', { name: pending.account.name })
    : ''
  const pendingBody = pending
    ? pending.kind === 'setMain'
      ? `${t('accounts.setMainConfirmBody')}${
          pending.account.type !== 'cash'
            ? ` ${t('accounts.setMainNonCashWarn', {
                type: t(accountTypeLabelKey(pending.account.type)),
              })}`
            : ''
        }`
      : pending.kind === 'remove'
      ? t('moneyAccounts.confirmRemoveBody')
      : pending.status === 'inactive'
        ? t('moneyAccounts.confirmDeactivateBody')
        : pending.status === 'hidden'
          ? t('moneyAccounts.confirmHideBody')
          : t('moneyAccounts.confirmReactivateBody')
    : ''

  const editTypeChange = pendingEdit
    ? accountTypeChange(pendingEdit.account.type, pendingEdit.input.type)
    : null
  const editOpeningChange = pendingEdit
    ? openingBalanceChange(
        {
          amountLkr: pendingEdit.account.openingBalanceLkr,
          date: pendingEdit.account.openingBalanceDate,
        },
        {
          amountLkr: pendingEdit.input.openingBalanceLkr,
          date: pendingEdit.input.openingBalanceDate,
        },
      )
    : null

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('moneyAccounts.title')}
        subtitle={t('moneyAccounts.subtitle')}
        icon="wallet"
        actions={addButton}
      />

      {!canWrite && <Notice tone="info">{t('moneyAccounts.readOnlyNote')}</Notice>}
      {banner && (
        <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
          {banner.text}
        </Notice>
      )}

      {formOpen && canWrite && (
        <form onSubmit={onSubmit} noValidate className="card space-y-3 p-4 sm:p-5">
          <h2 className="font-display text-xl font-medium text-ink-900">
            {editing ? t('moneyAccounts.edit') : t('moneyAccounts.add')}
          </h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label text-xs" htmlFor="money-account-id">
                {t('settings.accountId')}
              </label>
              <input
                id="money-account-id"
                type="text"
                className="input font-mono"
                placeholder={t('settings.accountIdPlaceholder')}
                value={id}
                disabled={editing !== null}
                onChange={(event) => setId(event.target.value)}
              />
              <FieldError message={errors.id} />
            </div>
            <div>
              <label className="label text-xs" htmlFor="money-account-name">
                {t('settings.accountName')}
              </label>
              <input
                id="money-account-name"
                type="text"
                className="input"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <FieldError message={errors.name} />
            </div>
            <div>
              <label className="label text-xs" htmlFor="money-account-type">
                {t('settings.accountType')}
              </label>
              <select
                id="money-account-type"
                className="input"
                value={type}
                onChange={(event) => setType(event.target.value as AccountType)}
              >
                {ACCOUNT_TYPES.map((value) => (
                  <option key={value} value={value}>
                    {t(accountTypeLabelKey(value))}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label text-xs" htmlFor="money-account-opening">
                {t('settings.openingBalance')}
              </label>
              <input
                id="money-account-opening"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                className="input tnum"
                value={openingBalance}
                onChange={(event) => setOpeningBalance(event.target.value)}
              />
              <FieldError message={errors.openingBalanceLkr} />
            </div>
            <div>
              <label className="label text-xs" htmlFor="money-account-opening-date">
                {t('settings.openingBalanceDate')}
              </label>
              <input
                id="money-account-opening-date"
                type="date"
                className="input"
                value={openingDate}
                onChange={(event) => setOpeningDate(event.target.value)}
              />
              <FieldError message={errors.openingBalanceDate} />
            </div>
          </div>
          <p className="text-xs text-ink-500">{t('settings.openingBalanceHelp')}</p>
          {editing && (
            <p className="text-xs text-ink-500">{t('moneyAccounts.editIdNote')}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving
                ? t('common.saving')
                : editing
                  ? t('common.save')
                  : t('moneyAccounts.add')}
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
          <label className="sr-only" htmlFor="money-accounts-search">
            {t('common.search')}
          </label>
          <input
            id="money-accounts-search"
            type="search"
            className="input"
            placeholder={t('moneyAccounts.searchPlaceholder')}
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
          {t('moneyAccounts.showHidden')}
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
            emptyHint={accounts.length === 0 ? t('moneyAccounts.noAccountsHint') : undefined}
            emptyAction={accounts.length === 0 ? addButton : undefined}
            actions={canWrite ? rowActions : undefined}
            columns={[
              {
                key: 'name',
                header: t('moneyAccounts.name'),
                render: (account) => (
                  <span>
                    <span className="font-semibold text-ink-900">{account.name}</span>{' '}
                    <span className="font-mono text-xs text-ink-500">{account.id}</span>
                  </span>
                ),
              },
              {
                key: 'type',
                header: t('moneyAccounts.type'),
                render: (account) => t(accountTypeLabelKey(account.type)),
              },
              {
                key: 'opening',
                header: t('moneyAccounts.openingBalance'),
                render: (account) =>
                  account.openingBalanceLkr == null ? (
                    '—'
                  ) : (
                    <span className="tnum">{formatLkr(account.openingBalanceLkr)}</span>
                  ),
              },
              {
                key: 'openingDate',
                header: t('moneyAccounts.openingDate'),
                render: (account) => account.openingBalanceDate ?? '—',
              },
              {
                key: 'status',
                header: t('common.status'),
                render: (account) => (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusPill status={accountStatus(account)} />
                    {account.isMain && (
                      <span className="pill bg-primary-soft text-primary font-semibold">
                        {t('accounts.mainBadge')}
                      </span>
                    )}
                  </div>
                ),
              },
            ]}
          />
          <EntityCardList
            rows={visible}
            emptyTitle={emptyTitle}
            emptyHint={accounts.length === 0 ? t('moneyAccounts.noAccountsHint') : undefined}
            emptyAction={accounts.length === 0 ? addButton : undefined}
            renderCard={(account) => (
              <EntityCard
                key={account.id}
                title={account.name}
                subtitle={
                  <>
                    <span className="font-mono">{account.id}</span> ·{' '}
                    {t(accountTypeLabelKey(account.type))}
                    {account.openingBalanceLkr != null && account.openingBalanceDate
                      ? ` · ${t('moneyAccounts.openingBalance')}: ${openingText(account.openingBalanceLkr, account.openingBalanceDate)}`
                      : ''}
                  </>
                }
                status={accountStatus(account)}
                actions={rowActions(account)}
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
          pending?.kind === 'setMain'
            ? t('accounts.setMain')
            : pending?.kind === 'remove'
            ? t('moneyAccounts.remove')
            : pending?.status === 'inactive'
              ? t('moneyAccounts.deactivate')
              : pending?.status === 'hidden'
                ? t('moneyAccounts.hide')
                : t('moneyAccounts.reactivate')
        }
        cancelLabel={t('common.cancel')}
        destructive={pending?.kind === 'remove'}
        busy={busyId !== null}
        onConfirm={() => pending && void runAction(pending)}
        onCancel={() => setPending(null)}
      />

      <ConfirmDialog
        open={moveFrom !== null}
        title={moveFrom ? t('accounts.moveRecordsTitle', { name: moveFrom.name }) : ''}
        confirmLabel={t('accounts.moveRecordsConfirm')}
        cancelLabel={t('common.cancel')}
        destructive
        busy={moveBusy}
        confirmDisabled={!moveTargetId}
        onConfirm={() => void confirmMoveRecords()}
        onCancel={() => {
          if (!moveBusy) {
            setMoveFrom(null)
            setMovePreview(null)
          }
        }}
      >
        {moveFrom && (
          <div className="mt-3 space-y-3">
            <div>
              <label className="label text-xs" htmlFor="move-account-target">
                {t('accounts.moveRecordsTarget')}
              </label>
              <select
                id="move-account-target"
                className="input"
                value={moveTargetId}
                disabled={moveBusy}
                onChange={(event) => {
                  const nextId = event.target.value
                  setMoveTargetId(nextId)
                  setMovePreview(null)
                  if (nextId) {
                    void previewMoveAccountRecords(moveFrom.id, nextId)
                      .then(setMovePreview)
                      .catch(() => setMovePreview(null))
                  }
                }}
              >
                <option value="">—</option>
                {accounts
                  .filter((a) => a.id !== moveFrom.id && accountStatus(a) === 'active')
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.id})
                    </option>
                  ))}
              </select>
            </div>
            {movePreview && (
              <div className="space-y-2">
                <p className="rounded-xl bg-brand-50 p-3 text-xs text-ink-700">
                  {t('accounts.moveRecordsPreview', {
                    txns: movePreview.txnsCount,
                    amount: formatLkr(movePreview.txnTotalAmountLkr),
                    logs: movePreview.logsCount,
                    entries: movePreview.driverEntriesCount,
                    vehicles: movePreview.vehiclesCount,
                  })}
                </p>
                {movePreview.excludedByTargetOpeningCount > 0 && (
                  <Notice tone="warning">
                    {t('accounts.moveRecordsExcludedWarn', {
                      count: movePreview.excludedByTargetOpeningCount,
                    })}
                  </Notice>
                )}
                {movePreview.sourceHasOpeningBalance && (
                  <Notice tone="info">{t('accounts.moveRecordsOpeningWarn')}</Notice>
                )}
              </div>
            )}
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={pendingEdit !== null}
        title={
          pendingEdit
            ? t('moneyAccounts.confirmEditTitle', { name: pendingEdit.account.name })
            : ''
        }
        confirmLabel={t('common.save')}
        cancelLabel={t('common.cancel')}
        busy={saving}
        onConfirm={() => pendingEdit && void saveEdit(pendingEdit)}
        onCancel={() => setPendingEdit(null)}
      >
        {pendingEdit && (
          <div className="space-y-2 text-sm text-ink-700">
            {editTypeChange?.changed && (
              <p>
                {t('moneyAccounts.typeChangeBody', {
                  fromType: t(accountTypeLabelKey(pendingEdit.account.type)),
                  toType: t(accountTypeLabelKey(pendingEdit.input.type)),
                  count: pendingEdit.transactionCount ?? 0,
                })}
              </p>
            )}
            {editOpeningChange?.changed && (
              <p>
                {t('moneyAccounts.openingChangeBody', {
                  old: openingText(
                    pendingEdit.account.openingBalanceLkr ?? null,
                    pendingEdit.account.openingBalanceDate ?? null,
                  ),
                  new: openingText(
                    pendingEdit.input.openingBalanceLkr,
                    pendingEdit.input.openingBalanceDate,
                  ),
                  delta: formatLkr(editOpeningChange.cashDeltaLkr),
                })}
              </p>
            )}
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={historyPending !== null}
        title={t('moneyAccounts.hasHistoryTitle')}
        body={
          historyPending
            ? t('moneyAccounts.hasHistoryBody', {
                name: historyPending.account.name,
                references: historyPending.references,
              })
            : ''
        }
        confirmLabel={t('moneyAccounts.deactivate')}
        cancelLabel={t('common.close')}
        busy={busyId !== null}
        onConfirm={() => {
          if (!historyPending) return
          const account = historyPending.account
          setHistoryPending(null)
          void runAction({ kind: 'status', account, status: 'inactive' })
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
                const account = historyPending.account
                setHistoryPending(null)
                void runAction({ kind: 'status', account, status: 'hidden' })
              }}
            >
              {t('moneyAccounts.hide')}
            </button>
          </div>
        )}
      </ConfirmDialog>
    </div>
  )
}
