import type { ReactNode } from 'react'
import { useEffect } from 'react'
import { Icon, IconChip, type IconName } from '@/components/icons'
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
    <div className="animate-pop mb-6 flex flex-wrap items-center justify-between gap-4">
      <div className="flex min-w-0 items-center gap-3.5">
        {icon && (
          <IconChip
            name={icon}
            className="from-teal-500 via-emerald-500 to-sky-500 text-white shadow-emerald-600/30"
            iconClassName="h-6 w-6"
          />
        )}
        <div className="min-w-0">
          <h1 className="text-[26px] font-black leading-tight tracking-tight text-teal-950 sm:text-[32px]">
            {title}
          </h1>
          <span
            aria-hidden
            className="mt-1 block h-1.5 w-16 rounded-full bg-gradient-to-r from-amber-400 via-orange-400 to-rose-400"
          />
          {subtitle && (
            <p className="mt-2 max-w-2xl text-sm font-medium leading-relaxed text-teal-950/60">
              {subtitle}
            </p>
          )}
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

const KPI_TONES: Record<
  KpiTone,
  { card: string; bar: string; chip: string; value: string; label: string }
> = {
  default: {
    card: 'from-white to-teal-50/80',
    bar: 'from-teal-400 to-emerald-400',
    chip: 'from-teal-500 to-emerald-500 text-white shadow-teal-600/30',
    value: 'text-teal-950',
    label: 'text-teal-900/55',
  },
  teal: {
    card: 'from-teal-50 to-emerald-50',
    bar: 'from-teal-500 to-emerald-400',
    chip: 'from-teal-600 to-emerald-500 text-white shadow-teal-600/30',
    value: 'text-teal-950',
    label: 'text-teal-800/70',
  },
  positive: {
    card: 'from-emerald-50 to-lime-50',
    bar: 'from-emerald-500 to-lime-400',
    chip: 'from-emerald-500 to-lime-500 text-white shadow-emerald-600/30',
    value: 'text-emerald-800',
    label: 'text-emerald-800/65',
  },
  negative: {
    card: 'from-rose-50 to-orange-50',
    bar: 'from-rose-500 to-orange-400',
    chip: 'from-rose-500 to-orange-500 text-white shadow-rose-500/30',
    value: 'text-rose-700',
    label: 'text-rose-800/65',
  },
  rose: {
    card: 'from-rose-50 to-pink-50',
    bar: 'from-rose-400 to-pink-400',
    chip: 'from-rose-500 to-pink-500 text-white shadow-rose-500/30',
    value: 'text-rose-800',
    label: 'text-rose-800/65',
  },
  amber: {
    card: 'from-amber-50 to-yellow-50',
    bar: 'from-amber-400 to-orange-400',
    chip: 'from-amber-400 to-orange-500 text-white shadow-amber-500/40',
    value: 'text-amber-900',
    label: 'text-amber-900/60',
  },
  sky: {
    card: 'from-sky-50 to-cyan-50',
    bar: 'from-sky-400 to-cyan-400',
    chip: 'from-sky-500 to-cyan-500 text-white shadow-sky-500/30',
    value: 'text-sky-900',
    label: 'text-sky-900/60',
  },
  violet: {
    card: 'from-violet-50 to-fuchsia-50',
    bar: 'from-violet-400 to-fuchsia-400',
    chip: 'from-violet-500 to-fuchsia-500 text-white shadow-violet-500/30',
    value: 'text-violet-900',
    label: 'text-violet-900/60',
  },
}

export function KpiCard({
  label,
  value,
  hint,
  tone = 'default',
  icon,
}: {
  label: string
  value: string
  hint?: string
  tone?: KpiTone
  icon?: IconName
}) {
  const styles = KPI_TONES[tone]
  return (
    <div
      className={`animate-pop relative overflow-hidden rounded-[1.75rem] bg-gradient-to-br p-5 shadow-[0_18px_40px_-20px_rgba(4,80,64,0.4)] ring-1 ring-white/70 ${styles.card}`}
    >
      <span
        aria-hidden
        className={`absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r ${styles.bar}`}
      />
      <span
        aria-hidden
        className="absolute -right-8 -top-10 h-28 w-28 rounded-full bg-white/50 blur-xl"
      />
      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={`text-[11px] font-extrabold uppercase tracking-widest ${styles.label}`}>
            {label}
          </p>
          <p
            className={`tnum mt-2 break-words text-[22px] font-black leading-tight tracking-tight sm:text-2xl ${styles.value}`}
          >
            {value}
          </p>
          {hint && <p className="mt-1.5 text-xs font-semibold text-slate-500">{hint}</p>}
        </div>
        {icon && <IconChip name={icon} className={styles.chip} />}
      </div>
    </div>
  )
}

export function LoadingState({ label }: { label?: string }) {
  const { t } = useI18n()
  return (
    <div
      role="status"
      className="card flex items-center gap-4 p-6 text-sm font-bold text-teal-900/70"
    >
      <span className="relative flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-teal-500 to-emerald-500 text-white shadow-lg shadow-teal-600/30">
        <span className="h-5 w-5 animate-spin rounded-full border-[3px] border-white/40 border-t-white" />
      </span>
      {label ?? t('common.loading')}
    </div>
  )
}

export function EmptyState({ title, hint }: { title?: string; hint?: string }) {
  const { t } = useI18n()
  return (
    <div className="card animate-pop px-6 py-10 text-center">
      <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-[1.4rem] bg-gradient-to-br from-amber-300 via-orange-300 to-rose-300 text-white shadow-lg shadow-orange-400/40">
        <Icon name="inbox" className="h-8 w-8" />
      </span>
      <p className="mt-4 text-base font-extrabold text-teal-950">{title ?? t('common.empty')}</p>
      {hint && (
        <p className="mx-auto mt-1.5 max-w-sm text-sm font-medium leading-relaxed text-slate-500">
          {hint}
        </p>
      )}
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useI18n()
  return (
    <div
      role="alert"
      className="animate-pop rounded-[1.75rem] border-2 border-rose-200 bg-gradient-to-br from-rose-50 to-orange-50 p-5 shadow-[0_18px_40px_-22px_rgba(190,24,60,0.45)]"
    >
      <div className="flex items-start gap-3.5">
        <IconChip
          name="alert"
          className="from-rose-500 to-orange-500 text-white shadow-rose-500/30"
        />
        <div className="min-w-0">
          <p className="text-base font-extrabold text-rose-800">{t('common.error')}</p>
          <p className="mt-1 break-words text-sm font-medium leading-relaxed text-rose-700">
            {message}
          </p>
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
      className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700"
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
    neutral: 'bg-slate-100 text-slate-700 ring-1 ring-slate-200',
    brand: 'bg-teal-100 text-teal-900 ring-1 ring-teal-200',
    warning: 'bg-amber-100 text-amber-900 ring-1 ring-amber-200',
    danger: 'bg-rose-100 text-rose-800 ring-1 ring-rose-200',
    sky: 'bg-sky-100 text-sky-900 ring-1 ring-sky-200',
    amber: 'bg-amber-100 text-amber-900 ring-1 ring-amber-200',
    rose: 'bg-rose-100 text-rose-800 ring-1 ring-rose-200',
    emerald: 'bg-emerald-100 text-emerald-900 ring-1 ring-emerald-200',
  }[tone]
  return <span className={`pill ${classes}`}>{children}</span>
}

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel,
  destructive = false,
  busy = false,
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
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-teal-950/45 p-4 backdrop-blur-sm sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="animate-sheet w-full max-w-md rounded-[1.75rem] bg-white p-6 shadow-2xl shadow-teal-950/30"
      >
        <IconChip
          name={destructive ? 'alert' : 'check'}
          className={
            destructive
              ? 'from-rose-500 to-orange-500 text-white shadow-rose-500/30'
              : 'from-teal-500 to-emerald-500 text-white shadow-teal-600/30'
          }
        />
        <h2 className="mt-4 text-lg font-black tracking-tight text-teal-950">{title}</h2>
        {body && (
          <p className="mt-2 text-sm font-medium leading-relaxed text-slate-600">{body}</p>
        )}
        <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={destructive ? 'btn-danger' : 'btn-primary'}
            onClick={onConfirm}
            disabled={busy}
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
    <section className="card animate-pop overflow-hidden">
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-teal-900/5 bg-gradient-to-r from-teal-50/90 via-white to-amber-50/90 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            {icon && (
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-teal-500 to-emerald-500 text-white shadow-md shadow-teal-600/25">
                <Icon name={icon} className="h-5 w-5" />
              </span>
            )}
            <div className="min-w-0">
              {title && (
                <h2 className="text-[15px] font-extrabold tracking-tight text-teal-950">
                  {title}
                </h2>
              )}
              {description && (
                <p className="mt-0.5 text-xs font-medium text-slate-500">{description}</p>
              )}
            </div>
          </div>
          {actions}
        </div>
      )}
      <div className="p-5">{children}</div>
    </section>
  )
}
