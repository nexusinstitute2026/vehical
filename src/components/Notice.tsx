import type { ReactNode } from 'react'
import { Icon, type IconName } from '@/components/icons'
import { useI18n } from '@/lib/i18n'

export type NoticeTone = 'success' | 'error' | 'info' | 'warning'

const TONES: Record<NoticeTone, string> = {
  success: 'border-success/25 bg-success-soft text-success',
  error: 'border-danger/25 bg-danger-soft text-danger',
  info: 'border-info/25 bg-info-soft text-info',
  warning: 'border-warning/25 bg-warning-soft text-warning',
}

const TONE_ICONS: Record<NoticeTone, IconName> = {
  success: 'check',
  error: 'alert',
  info: 'check',
  warning: 'alert',
}

/** Inline status banner used for save confirmations, warnings and errors above a form or list. */
export function Notice({
  tone = 'info',
  children,
  onDismiss,
  dismissLabel,
  action,
}: {
  tone?: NoticeTone
  children: ReactNode
  onDismiss?: () => void
  dismissLabel?: string
  action?: ReactNode
}) {
  const { t } = useI18n()
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`flex flex-wrap items-start justify-between gap-3 rounded-xl border px-4 py-3.5 text-sm ${TONES[tone]}`}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="mt-0.5 shrink-0" aria-hidden>
          <Icon name={TONE_ICONS[tone]} className="h-4.5 w-4.5" />
        </span>
        <div className="min-w-0 flex-1 space-y-1 break-words">{children}</div>
      </div>
      {(action || onDismiss) && (
        <div className="flex shrink-0 items-center gap-2 print:hidden">
          {action}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="rounded-md px-2 py-1 text-xs font-medium underline-offset-2 hover:underline"
            >
              {dismissLabel ?? t('common.dismiss')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
