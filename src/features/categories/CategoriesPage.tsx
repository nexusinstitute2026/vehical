import { useState, type FormEvent } from 'react'
import { useProfile } from '@/app/authContext'
import {
  ConfirmDialog,
  EntityCard,
  EntityCardList,
  EntityTable,
  StatusPill,
} from '@/components/entity'
import { Badge, ErrorState, LoadingState, PageHeader } from '@/components/ui'
import { Notice, type NoticeTone } from '@/components/Notice'
import { errorMessageKey } from '@/components/errorMessage'
import { Icon } from '@/components/icons'
import { useAsyncData } from '@/hooks/useAsync'
import { categoryInputSchema, fieldErrors } from '@/domain/schemas'
import {
  categoryStatus,
  filterCategories,
  type CategoryStatusFilter,
} from '@/domain/categories'
import { AppError } from '@/lib/errors'
import { formatLkr, formatSignedLkr } from '@/lib/format'
import { useI18n, type MessageKey } from '@/lib/i18n'
import {
  createCategory,
  getCategoryUsage,
  listCategories,
  previewCategoryMigration,
  removeCategory,
  runCategoryMigration,
  setCategoryRepayment,
  setCategoryStatus,
  updateCategory,
  type CategoryMigrationPreview,
} from '@/services/categories'
import type { Category, CategoryKind, CategoryStatus } from '@/types/models'

type Banner = { tone: NoticeTone; text: string }
type PendingAction =
  | { kind: 'status'; category: Category; status: CategoryStatus }
  | { kind: 'remove'; category: Category }
type RepaymentPending = {
  category: Category
  turningOn: boolean
  count: number
  totalLkr: number
  loanLinkedCount: number
  profitDeltaLkr: number
}

const EMPTY_CATEGORIES: Category[] = []
const FILTERS: { id: CategoryStatusFilter; label: MessageKey }[] = [
  { id: 'all', label: 'categories.filter.all' },
  { id: 'active', label: 'categories.filter.active' },
  { id: 'inactive', label: 'categories.filter.inactive' },
  { id: 'hidden', label: 'categories.filter.hidden' },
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
 * Modular CRUD Phase 4: Categories main-menu page (admin/manager; writes
 * are admin-only by rules, so a manager sees a read-only list). Settings →
 * Categories redirects here — one implementation. Renaming never rewrites
 * past transactions; the repayment flag shows its profit impact first.
 */
export function CategoriesPage() {
  const { t } = useI18n()
  const profile = useProfile()
  const canWrite = profile.role === 'admin'
  const query = useAsyncData(() => listCategories(true), [])
  const categories = query.data ?? EMPTY_CATEGORIES

  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<CategoryStatusFilter>('all')
  const [kindFilter, setKindFilter] = useState<CategoryKind | 'all'>('all')
  const [showHidden, setShowHidden] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Category | null>(null)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<CategoryKind>('expense')
  const [repayment, setRepayment] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [banner, setBanner] = useState<Banner | null>(null)
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [inUsePending, setInUsePending] = useState<Category | null>(null)
  const [repaymentPending, setRepaymentPending] = useState<RepaymentPending | null>(null)
  const [migration, setMigration] = useState<CategoryMigrationPreview | null>(null)
  const [migrationBusy, setMigrationBusy] = useState(false)

  const visible = filterCategories(categories, {
    search,
    filter,
    showHidden,
    kind: kindFilter,
  })

  function kindLabel(value: CategoryKind): string {
    return t(value === 'income' ? 'categories.kind.income' : 'categories.kind.expense')
  }

  function startEdit(category: Category | null) {
    setEditing(category)
    setName(category?.name ?? '')
    setKind(category?.kind ?? 'expense')
    setRepayment(category?.isRepaymentCategory === true)
    setErrors({})
    setBanner(null)
    setFormOpen(true)
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setBanner(null)
    const parsed = categoryInputSchema.safeParse({
      name: name.trim(),
      kind: editing ? editing.kind : kind,
      isRepaymentCategory: repayment,
      status: editing ? categoryStatus(editing) : 'active',
    })
    if (!parsed.success) {
      const next: Record<string, string> = {}
      for (const key of Object.keys(fieldErrors(parsed.error))) {
        next[key] = key === 'name' ? t('categories.nameRequired') : t('categories.error')
      }
      setErrors(next)
      return
    }
    setErrors({})
    setSaving(true)
    try {
      if (editing) await updateCategory(editing.id, parsed.data, profile.uid)
      else await createCategory(parsed.data, profile.uid)
      setFormOpen(false)
      setEditing(null)
      setBanner({ tone: 'success', text: t('categories.saved') })
      query.reload()
    } catch (reason) {
      setBanner({ tone: 'error', text: t(errorMessageKey(reason, 'categories.error')) })
    } finally {
      setSaving(false)
    }
  }

  async function runAction(action: PendingAction) {
    setBanner(null)
    setBusyId(action.category.id)
    try {
      if (action.kind === 'status') {
        await setCategoryStatus(action.category.id, action.status, profile.uid)
        setBanner({ tone: 'success', text: t('categories.statusSaved') })
      } else {
        await removeCategory(action.category.id, profile.uid)
        setBanner({ tone: 'success', text: t('categories.removed') })
      }
      setPending(null)
      setInUsePending(null)
      query.reload()
    } catch (reason) {
      setPending(null)
      if (reason instanceof AppError && reason.code === 'category_in_use') {
        setInUsePending(action.category)
      } else {
        setBanner({
          tone: 'error',
          text: t(errorMessageKey(reason, 'categories.error')),
        })
      }
    } finally {
      setBusyId(null)
    }
  }

  async function startRepaymentToggle(category: Category) {
    setBanner(null)
    setBusyId(category.id)
    try {
      const usage = await getCategoryUsage(category)
      const turningOn = category.isRepaymentCategory !== true
      const impact = turningOn ? usage.impactOn : usage.impactOff
      setRepaymentPending({
        category,
        turningOn,
        count: impact.count,
        totalLkr: impact.totalLkr,
        loanLinkedCount: impact.loanLinkedCount,
        profitDeltaLkr: impact.profitDeltaLkr,
      })
    } catch (reason) {
      setBanner({ tone: 'error', text: t(errorMessageKey(reason, 'categories.error')) })
    } finally {
      setBusyId(null)
    }
  }

  async function confirmRepaymentToggle() {
    if (!repaymentPending) return
    setBanner(null)
    setBusyId(repaymentPending.category.id)
    try {
      await setCategoryRepayment(
        repaymentPending.category.id,
        repaymentPending.turningOn,
        profile.uid,
      )
      setRepaymentPending(null)
      setBanner({ tone: 'success', text: t('categories.repaymentSaved') })
      query.reload()
    } catch (reason) {
      setRepaymentPending(null)
      setBanner({ tone: 'error', text: t(errorMessageKey(reason, 'categories.error')) })
    } finally {
      setBusyId(null)
    }
  }

  async function checkMigration() {
    setBanner(null)
    setMigrationBusy(true)
    try {
      setMigration(await previewCategoryMigration())
    } catch (reason) {
      setBanner({
        tone: 'error',
        text: t(errorMessageKey(reason, 'categories.migrationError')),
      })
    } finally {
      setMigrationBusy(false)
    }
  }

  async function confirmMigration() {
    setBanner(null)
    setMigrationBusy(true)
    try {
      const result = await runCategoryMigration(profile.uid)
      setMigration(null)
      setBanner({
        tone: 'success',
        text: t('categories.migrationDone', {
          created: result.created,
          flagged: result.flagged,
        }),
      })
      query.reload()
    } catch (reason) {
      setMigration(null)
      setBanner({
        tone: 'error',
        text: t(errorMessageKey(reason, 'categories.migrationError')),
      })
    } finally {
      setMigrationBusy(false)
    }
  }

  function rowActions(category: Category) {
    if (!canWrite) return null
    const status = categoryStatus(category)
    const busy = busyId === category.id
    return (
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          className="btn-secondary min-h-9 px-2.5 text-xs"
          disabled={busy}
          onClick={() => startEdit(category)}
        >
          {t('common.edit')}
        </button>
        {category.kind === 'expense' && (
          <button
            type="button"
            className="btn-secondary min-h-9 px-2.5 text-xs"
            disabled={busy}
            onClick={() => void startRepaymentToggle(category)}
          >
            {category.isRepaymentCategory
              ? t('categories.unmarkRepayment')
              : t('categories.markRepayment')}
          </button>
        )}
        {status === 'active' && (
          <>
            <button
              type="button"
              className="btn-secondary min-h-9 px-2.5 text-xs"
              disabled={busy}
              onClick={() => setPending({ kind: 'status', category, status: 'inactive' })}
            >
              {t('categories.deactivate')}
            </button>
            <button
              type="button"
              className="btn-secondary min-h-9 px-2.5 text-xs"
              disabled={busy}
              onClick={() => setPending({ kind: 'status', category, status: 'hidden' })}
            >
              {t('categories.hide')}
            </button>
          </>
        )}
        {status === 'inactive' && (
          <>
            <button
              type="button"
              className="btn-secondary min-h-9 px-2.5 text-xs"
              disabled={busy}
              onClick={() => setPending({ kind: 'status', category, status: 'active' })}
            >
              {t('categories.reactivate')}
            </button>
            <button
              type="button"
              className="btn-secondary min-h-9 px-2.5 text-xs"
              disabled={busy}
              onClick={() => setPending({ kind: 'status', category, status: 'hidden' })}
            >
              {t('categories.hide')}
            </button>
          </>
        )}
        {status === 'hidden' && (
          <button
            type="button"
            className="btn-secondary min-h-9 px-2.5 text-xs"
            disabled={busy}
            onClick={() => setPending({ kind: 'status', category, status: 'active' })}
          >
            {t('categories.unhide')}
          </button>
        )}
        <button
          type="button"
          className="btn-ghost min-h-9 px-2.5 text-xs text-danger"
          disabled={busy}
          onClick={() => setPending({ kind: 'remove', category })}
        >
          {t('categories.remove')}
        </button>
      </div>
    )
  }

  const addButton = canWrite ? (
    <button type="button" className="btn-primary" onClick={() => startEdit(null)}>
      <Icon name="plus" className="h-4 w-4" />
      {t('categories.add')}
    </button>
  ) : null

  const initialLoading = query.loading && !query.data
  const emptyTitle =
    categories.length === 0 ? t('categories.noCategories') : t('categories.noMatch')

  const pendingTitle = pending
    ? pending.kind === 'remove'
      ? t('categories.confirmRemoveTitle', { name: pending.category.name })
      : pending.status === 'inactive'
        ? t('categories.confirmDeactivateTitle', { name: pending.category.name })
        : pending.status === 'hidden'
          ? t('categories.confirmHideTitle', { name: pending.category.name })
          : t('categories.confirmReactivateTitle', { name: pending.category.name })
    : ''
  const pendingBody = pending
    ? pending.kind === 'remove'
      ? t('categories.confirmRemoveBody')
      : pending.status === 'inactive'
        ? t('categories.confirmDeactivateBody')
        : pending.status === 'hidden'
          ? t('categories.confirmHideBody')
          : t('categories.confirmReactivateBody')
    : ''

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('categories.title')}
        subtitle={t('categories.subtitle')}
        icon="receipt"
        actions={addButton}
      />

      {!canWrite && <Notice tone="info">{t('categories.readOnlyNote')}</Notice>}
      {banner && (
        <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
          {banner.text}
        </Notice>
      )}

      {canWrite && (
        <section className="card space-y-2 p-4 sm:p-5">
          <h2 className="font-display text-xl font-medium text-ink-900">
            {t('categories.migrationTitle')}
          </h2>
          <p className="text-sm text-ink-500">{t('categories.migrationBody')}</p>
          {migration?.alreadyMigrated && (
            <p className="text-xs text-ink-500">{t('categories.migrationAlready')}</p>
          )}
          <button
            type="button"
            className="btn-secondary"
            disabled={migrationBusy}
            onClick={() => void checkMigration()}
          >
            {migrationBusy ? t('common.loading') : t('categories.migrationCheck')}
          </button>
        </section>
      )}

      {formOpen && canWrite && (
        <form onSubmit={onSubmit} noValidate className="card space-y-3 p-4 sm:p-5">
          <h2 className="font-display text-xl font-medium text-ink-900">
            {editing ? t('categories.edit') : t('categories.add')}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label text-xs" htmlFor="category-name">
                {t('categories.name')}
              </label>
              <input
                id="category-name"
                type="text"
                className="input"
                maxLength={80}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <FieldError message={errors.name} />
            </div>
            <div>
              <label className="label text-xs" htmlFor="category-kind">
                {t('categories.kind')}
              </label>
              <select
                id="category-kind"
                className="input"
                value={editing ? editing.kind : kind}
                disabled={editing !== null}
                onChange={(event) => {
                  const next = event.target.value as CategoryKind
                  setKind(next)
                  if (next === 'income') setRepayment(false)
                }}
              >
                <option value="expense">{t('categories.kind.expense')}</option>
                <option value="income">{t('categories.kind.income')}</option>
              </select>
              {editing && (
                <p className="mt-1 text-xs text-ink-500">{t('categories.kindFixedNote')}</p>
              )}
            </div>
          </div>
          {editing && editing.kind === 'expense' && (
            <p className="text-xs text-ink-500">
              {t('categories.repayment')}
              {': '}
              {editing.isRepaymentCategory
                ? t('categories.repaymentYes')
                : t('categories.repaymentNo')}
              {' · '}
              {t('categories.repaymentToggleNote')}
            </p>
          )}
          {!editing && kind === 'expense' && (
            <label className="flex min-h-9 items-start gap-2 text-sm text-ink-700">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-primary"
                checked={repayment}
                onChange={(event) => setRepayment(event.target.checked)}
              />
              <span>
                {t('categories.repayment')}
                <span className="block text-xs text-ink-500">
                  {t('categories.repaymentHelp')}
                </span>
              </span>
            </label>
          )}
          {editing && (
            <div className="space-y-1 text-xs text-ink-500">
              <p>{t('categories.renameNote')}</p>
              {editing.isRepaymentCategory && <p>{t('categories.renameRepaymentNote')}</p>}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? t('common.saving') : editing ? t('common.save') : t('categories.add')}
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
          <label className="sr-only" htmlFor="categories-search">
            {t('common.search')}
          </label>
          <input
            id="categories-search"
            type="search"
            className="input"
            placeholder={t('categories.searchPlaceholder')}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <label className="sr-only" htmlFor="categories-kind-filter">
          {t('categories.kind')}
        </label>
        <select
          id="categories-kind-filter"
          className="input w-auto"
          value={kindFilter}
          onChange={(event) => setKindFilter(event.target.value as CategoryKind | 'all')}
        >
          <option value="all">{t('categories.kind.all')}</option>
          <option value="expense">{t('categories.kind.expense')}</option>
          <option value="income">{t('categories.kind.income')}</option>
        </select>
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
          {t('categories.showHidden')}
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
            emptyHint={categories.length === 0 ? t('categories.noCategoriesHint') : undefined}
            emptyAction={categories.length === 0 ? addButton : undefined}
            actions={canWrite ? rowActions : undefined}
            columns={[
              {
                key: 'name',
                header: t('categories.name'),
                render: (category) => (
                  <span className="font-semibold text-ink-900">{category.name}</span>
                ),
              },
              {
                key: 'kind',
                header: t('categories.kind'),
                render: (category) => kindLabel(category.kind),
              },
              {
                key: 'repayment',
                header: t('categories.repayment'),
                render: (category) =>
                  category.isRepaymentCategory ? (
                    <Badge tone="sky">{t('categories.repaymentYes')}</Badge>
                  ) : (
                    t('categories.repaymentNo')
                  ),
              },
              {
                key: 'status',
                header: t('common.status'),
                render: (category) => <StatusPill status={categoryStatus(category)} />,
              },
            ]}
          />
          <EntityCardList
            rows={visible}
            emptyTitle={emptyTitle}
            emptyHint={categories.length === 0 ? t('categories.noCategoriesHint') : undefined}
            emptyAction={categories.length === 0 ? addButton : undefined}
            renderCard={(category) => (
              <EntityCard
                key={category.id}
                title={category.name}
                subtitle={
                  <>
                    {kindLabel(category.kind)}
                    {category.isRepaymentCategory
                      ? ` · ${t('categories.repaymentYes')}`
                      : ''}
                  </>
                }
                status={categoryStatus(category)}
                actions={rowActions(category)}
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
            ? t('categories.remove')
            : pending?.status === 'inactive'
              ? t('categories.deactivate')
              : pending?.status === 'hidden'
                ? t('categories.hide')
                : t('categories.reactivate')
        }
        cancelLabel={t('common.cancel')}
        destructive={pending?.kind === 'remove'}
        busy={busyId !== null}
        onConfirm={() => pending && void runAction(pending)}
        onCancel={() => setPending(null)}
      />

      <ConfirmDialog
        open={inUsePending !== null}
        title={t('categories.inUseTitle')}
        body={
          inUsePending
            ? t('categories.inUseBody', { name: inUsePending.name })
            : ''
        }
        confirmLabel={t('categories.deactivate')}
        cancelLabel={t('common.close')}
        busy={busyId !== null}
        onConfirm={() => {
          if (!inUsePending) return
          const category = inUsePending
          setInUsePending(null)
          void runAction({ kind: 'status', category, status: 'inactive' })
        }}
        onCancel={() => setInUsePending(null)}
      >
        {inUsePending && (
          <div className="mt-4">
            <button
              type="button"
              className="btn-secondary"
              disabled={busyId !== null}
              onClick={() => {
                const category = inUsePending
                setInUsePending(null)
                void runAction({ kind: 'status', category, status: 'hidden' })
              }}
            >
              {t('categories.hide')}
            </button>
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={repaymentPending !== null}
        title={
          repaymentPending
            ? t(
                repaymentPending.turningOn
                  ? 'categories.repaymentOnTitle'
                  : 'categories.repaymentOffTitle',
                { name: repaymentPending.category.name },
              )
            : ''
        }
        body={
          repaymentPending
            ? [
                t('categories.repaymentImpact', {
                  count: repaymentPending.count,
                  total: formatLkr(repaymentPending.totalLkr),
                  delta: formatSignedLkr(repaymentPending.profitDeltaLkr),
                }),
                repaymentPending.loanLinkedCount > 0
                  ? t('categories.repaymentImpactLoanLinked', {
                      count: repaymentPending.loanLinkedCount,
                    })
                  : '',
                t('categories.repaymentHelp'),
              ]
                .filter(Boolean)
                .join(' ')
            : ''
        }
        confirmLabel={
          repaymentPending?.turningOn
            ? t('categories.markRepayment')
            : t('categories.unmarkRepayment')
        }
        cancelLabel={t('common.cancel')}
        busy={busyId !== null}
        onConfirm={() => void confirmRepaymentToggle()}
        onCancel={() => setRepaymentPending(null)}
      />

      <ConfirmDialog
        open={migration !== null}
        title={t('categories.migrationConfirmTitle')}
        body={
          migration
            ? t('categories.migrationConfirmBody', {
                create: migration.toCreate.length,
                distinct: migration.counts.distinct,
                existing: migration.alreadyExisting,
                repayment: migration.counts.repaymentFlagged,
              })
            : ''
        }
        confirmLabel={t('categories.migrationRun')}
        cancelLabel={t('common.cancel')}
        busy={migrationBusy}
        onConfirm={() => void confirmMigration()}
        onCancel={() => setMigration(null)}
      />
    </div>
  )
}
