import type { ReactNode } from 'react'
import { useI18n } from '@/lib/i18n'

export type NoticeTone = 'success' | 'error' | 'info' | 'warning'

const TONES: Record<NoticeTone, string> = {
  success: 'border-brand-200 bg-brand-50 text-brand-900',
  error: 'border-red-200 bg-red-50 text-red-800',
  info: 'border-zinc-200 bg-zinc-50 text-zinc-700',
  warning: 'border-amber-200 bg-amber-50 text-amber-900',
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
      className={`flex flex-wrap items-start justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-sm ${TONES[tone]}`}
    >
      <div className="min-w-0 flex-1 space-y-1 break-words">{children}</div>
      {(action || onDismiss) && (
        <div className="flex shrink-0 items-center gap-2 print:hidden">
          {action}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="rounded-lg px-2 py-1 text-xs font-semibold underline-offset-2 hover:underline"
            >
              {dismissLabel ?? t('common.dismiss')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
