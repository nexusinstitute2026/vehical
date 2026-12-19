import type { ReactNode } from 'react'
import { Badge, EmptyState } from '@/components/ui'
import { useI18n, type MessageKey } from '@/lib/i18n'
import type { EntityStatus } from '@/domain/entityStatus'

/**
 * Modular CRUD shared pattern (built once in Phase 1, reused by every
 * entity page): EntityTable (desktop) / EntityCard (mobile) / StatusPill /
 * ConfirmDialog. Stitch theme tokens/classes only.
 */
export { ConfirmDialog } from '@/components/ui'

const STATUS_LABEL: Record<EntityStatus | 'removed', MessageKey> = {
  active: 'entity.status.active',
  suspended: 'entity.status.suspended',
  inactive: 'entity.status.inactive',
  hidden: 'entity.status.hidden',
  removed: 'entity.status.removed',
}

const STATUS_TONE = {
  active: 'emerald',
  suspended: 'amber',
  inactive: 'neutral',
  hidden: 'neutral',
  removed: 'rose',
} as const

/** Status pill for master entities (drivers now; vehicles/accounts later). */
export function StatusPill({ status }: { status: EntityStatus | 'removed' }) {
  const { t } = useI18n()
  return <Badge tone={STATUS_TONE[status]}>{t(STATUS_LABEL[status])}</Badge>
}

export interface EntityColumn<T> {
  key: string
  header: string
  render: (row: T) => ReactNode
  className?: string
}

/**
 * Desktop table for an entity list. On small screens the caller renders
 * EntityCards instead (this table is hidden below `md`).
 */
export function EntityTable<T extends { id: string }>({
  columns,
  rows,
  actions,
  emptyTitle,
  emptyHint,
  emptyAction,
}: {
  columns: EntityColumn<T>[]
  rows: T[]
  actions?: (row: T) => ReactNode
  emptyTitle: string
  emptyHint?: string
  emptyAction?: ReactNode
}) {
  const { t } = useI18n()
  if (rows.length === 0) {
    return (
      <div className="hidden space-y-3 md:block">
        <EmptyState title={emptyTitle} hint={emptyHint} />
        {emptyAction && <div className="flex justify-center">{emptyAction}</div>}
      </div>
    )
  }
  return (
    <div className="card hidden overflow-x-auto md:block">
      <table className="w-full min-w-[640px]">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col" className={column.className}>
                {column.header}
              </th>
            ))}
            {actions && <th scope="col">{t('common.actions')}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              {columns.map((column) => (
                <td key={column.key} className={column.className}>
                  {column.render(row)}
                </td>
              ))}
              {actions && <td>{actions(row)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Mobile card for one entity row (hidden on `md` and up). */
export function EntityCard({
  title,
  subtitle,
  status,
  children,
  actions,
}: {
  title: string
  subtitle?: ReactNode
  status?: EntityStatus | 'removed'
  children?: ReactNode
  actions?: ReactNode
}) {
  return (
    <li className="card p-4 md:hidden">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-ink-900">{title}</p>
          {subtitle && <p className="mt-0.5 text-xs text-ink-500">{subtitle}</p>}
        </div>
        {status && <StatusPill status={status} />}
      </div>
      {children}
      {actions && <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}
    </li>
  )
}

/** Mobile card list wrapper with the same empty state as the table. */
export function EntityCardList<T extends { id: string }>({
  rows,
  renderCard,
  emptyTitle,
  emptyHint,
  emptyAction,
}: {
  rows: T[]
  renderCard: (row: T) => ReactNode
  emptyTitle: string
  emptyHint?: string
  emptyAction?: ReactNode
}) {
  if (rows.length === 0) {
    return (
      <div className="space-y-3 md:hidden">
        <EmptyState title={emptyTitle} hint={emptyHint} />
        {emptyAction && <div className="flex justify-center">{emptyAction}</div>}
      </div>
    )
  }
  return <ul className="space-y-3 md:hidden">{rows.map((row) => renderCard(row))}</ul>
}
