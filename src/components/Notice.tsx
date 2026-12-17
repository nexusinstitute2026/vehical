import type { ReactNode } from 'react'
import { Icon, type IconName } from '@/components/icons'
import { useI18n } from '@/lib/i18n'

export type NoticeTone = 'success' | 'error' | 'info' | 'warning'

const TONES: Record<NoticeTone, string> = {
  success: 'border-emerald-200 bg-gradient-to-r from-emerald-50 to-lime-50 text-emerald-900',
  error: 'border-rose-200 bg-gradient-to-r from-rose-50 to-orange-50 text-rose-800',
  info: 'border-sky-200 bg-gradient-to-r from-sky-50 to-cyan-50 text-sky-900',
  warning: 'border-amber-200 bg-gradient-to-r from-amber-50 to-yellow-50 text-amber-900',
}

const TONE_ICONS: Record<NoticeTone, IconName> = {
  success: 'check',
  error: 'alert',
  info: 'sparkle',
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
      className={`animate-pop flex flex-wrap items-start justify-between gap-3 rounded-[1.4rem] border-2 px-4 py-3.5 text-sm font-semibold shadow-sm ${TONES[tone]}`}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/80 shadow-sm" aria-hidden>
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
              className="rounded-xl px-2 py-1 text-xs font-semibold underline-offset-2 hover:underline"
            >
              {dismissLabel ?? t('common.dismiss')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
