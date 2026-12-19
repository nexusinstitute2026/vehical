import type { ReactNode } from 'react'
import { useEffect } from 'react'
import { Icon, type IconName } from '@/components/icons'
import { useI18n } from '@/lib/i18n'

export function PageHeader({
  title,
  subtitle,
  actions,
  icon,
}: {
  title: string
  subtitle?: string
  actions?: ReactNode
  icon?: IconName
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 items-start gap-3">
        {icon && (
          <span
            className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-primary-soft text-primary"
            aria-hidden
          >
            <Icon name={icon} className="h-5 w-5" />
          </span>
        )}
        <div className="min-w-0">
          <h1 className="font-display text-3xl font-medium text-ink-900 sm:text-4xl">{title}</h1>
          {subtitle && <p className="mt-1 max-w-2xl text-sm text-ink-500">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export type KpiTone =
  | 'default'
  | 'positive'
  | 'negative'
  | 'amber'
  | 'sky'
  | 'rose'
  | 'violet'
  | 'teal'

export function KpiCard({
  label,
  value,
  hint,
  tone = 'default',
  icon,
  hero = false,
}: {
  label: string
  value: string
  hint?: string
  tone?: KpiTone
  icon?: IconName
  hero?: boolean
}) {
  const valueClass = hero
    ? 'text-on-primary'
    : tone === 'positive'
      ? 'text-success'
      : tone === 'negative'
        ? 'text-danger'
        : 'text-ink-900'
  return (
    <div className={`${hero ? 'card-hero' : 'card-interactive'} animate-fade-up p-4 sm:p-5`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p
            className={`text-[12px] font-semibold uppercase tracking-wider ${
              hero ? 'text-on-primary/85' : 'text-ink-500'
            }`}
          >
            {label}
          </p>
          <p className={`tnum mt-1.5 break-words font-display text-[28px] font-medium ${valueClass}`}>
            {value}
          </p>
          {hint && (
            <p className={`mt-1 text-xs ${hero ? 'text-on-primary/80' : 'text-ink-500'}`}>{hint}</p>
          )}
        </div>
        {icon && (
          <span
            className={`shrink-0 ${hero ? 'text-on-primary/90' : 'text-ink-400'}`}
            aria-hidden
          >
            <Icon name={icon} className="h-5 w-5" />
          </span>
        )}
      </div>
    </div>
  )
}

export function LoadingState({ label }: { label?: string }) {
  const { t } = useI18n()
  return (
    <div role="status" className="card flex items-center gap-3 p-5 text-sm text-ink-500">
      <span className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-line border-t-primary" />
      {label ?? t('common.loading')}
    </div>
  )
}

export function EmptyState({ title, hint }: { title?: string; hint?: string }) {
  const { t } = useI18n()
  return (
    <div className="card px-6 py-10 text-center">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary-soft text-primary">
        <Icon name="inbox" className="h-6 w-6" />
      </span>
      <p className="mt-3 font-display text-lg font-medium text-ink-900">{title ?? t('common.empty')}</p>
      {hint && <p className="mx-auto mt-1 max-w-sm text-sm text-ink-500">{hint}</p>}
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useI18n()
  return (
    <div role="alert" className="rounded-xl border border-danger/25 bg-danger-soft p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <Icon name="alert" className="mt-0.5 h-5 w-5 shrink-0 text-danger" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-danger">{t('common.error')}</p>
          <p className="mt-1 break-words text-sm text-danger">{message}</p>
          {onRetry && (
            <button type="button" className="btn-secondary mt-3" onClick={onRetry}>
              {t('common.retry')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export function InlineError({ message }: { message: string }) {
  return (
    <p
      role="alert"
      className="flex items-start gap-2 rounded-lg border border-danger/25 bg-danger-soft px-3 py-2.5 text-sm text-danger"
    >
      <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{message}</span>
    </p>
  )
}

export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode
  tone?: 'neutral' | 'brand' | 'warning' | 'danger' | 'sky' | 'amber' | 'rose' | 'emerald'
}) {
  const classes = {
    neutral: 'bg-subtle text-ink-700',
    brand: 'bg-brand-50 text-brand-700',
    warning: 'bg-warning-soft text-warning',
    danger: 'bg-danger-soft text-danger',
    sky: 'bg-subtle text-ink-700',
    amber: 'bg-warning-soft text-warning',
    rose: 'bg-danger-soft text-danger',
    emerald: 'bg-success-soft text-success',
  }[tone]
  return (
    <span className={`pill ${classes}`}>
      <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
      {children}
    </span>
  )
}

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel,
  destructive = false,
  busy = false,
  confirmDisabled = false,
  children,
  onConfirm,
  onCancel,
}: {
  open: boolean
  title: string
  body?: string
  confirmLabel: string
  cancelLabel: string
  destructive?: boolean
  busy?: boolean
  /** Extra gate on the confirm button (e.g. typed confirmation not yet entered). */
  confirmDisabled?: boolean
  children?: ReactNode
  onConfirm: () => void
  onCancel: () => void
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onCancel])

  if (!open) return null
  return (
    <div className="animate-fade-in fixed inset-0 z-[70] flex items-end justify-center bg-overlay p-4 backdrop-blur-[2px] sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="animate-dialog-pop w-full max-w-md rounded-2xl bg-surface p-5 shadow-xl sm:p-6"
      >
        <h2 className="font-display text-xl font-medium text-ink-900">{title}</h2>
        {body && <p className="mt-2 text-sm text-ink-500">{body}</p>}
        {children}
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={destructive ? 'btn-danger' : 'btn-primary'}
            onClick={onConfirm}
            disabled={busy || confirmDisabled}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

export function SectionCard({
  title,
  description,
  actions,
  icon,
  children,
}: {
  title?: string
  description?: string
  actions?: ReactNode
  icon?: IconName
  children: ReactNode
}) {
  return (
    <section className="card overflow-hidden">
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-4 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            {icon && (
              <span className="shrink-0 text-ink-400" aria-hidden>
                <Icon name={icon} className="h-5 w-5" />
              </span>
            )}
            <div className="min-w-0">
              {title && <h2 className="font-display text-xl font-medium text-ink-900">{title}</h2>}
              {description && <p className="mt-0.5 text-sm text-ink-500">{description}</p>}
            </div>
          </div>
          {actions}
        </div>
      )}
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  )
}
