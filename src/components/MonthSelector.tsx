import { usePeriod } from '@/app/periodContext'
import { Icon } from '@/components/icons'
import { currentMonthKey, stepPeriod } from '@/components/monthPeriod'
import { formatBusinessDate } from '@/lib/dates'
import { useI18n } from '@/lib/i18n'

/**
 * ‹ December 2026 › plus All time and Custom. Bound to the shared period,
 * so every page shows and changes the same selection.
 */
export function MonthSelector({ idPrefix = 'period' }: { idPrefix?: string }) {
  const { t, locale } = useI18n()
  const { period, setPeriod } = usePeriod()

  const label =
    period.kind === 'month'
      ? formatBusinessDate(`${period.month}-01`, locale, { month: 'long', year: 'numeric' })
      : period.kind === 'all'
        ? t('common.allTime')
        : t('common.custom')

  const stepButton =
    'flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-ink-500 transition-colors duration-150 hover:bg-subtle hover:text-ink-900 focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-600/25 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent'

  const chip = (active: boolean) =>
    `min-h-10 shrink-0 rounded-md px-3.5 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-600/25 ${
      active ? 'bg-primary text-on-primary' : 'text-ink-500 hover:text-ink-900'
    }`

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label={t('period.label')}
          className="flex items-center gap-1 rounded-lg border border-line bg-surface p-1"
        >
          <button
            type="button"
            aria-label={t('period.previousMonth')}
            className={stepButton}
            onClick={() => setPeriod(stepPeriod(period, -1))}
          >
            <Icon name="chevronLeft" className="h-5 w-5" />
          </button>
          <span
            aria-live="polite"
            className="min-w-36 px-1 text-center font-display text-base font-medium text-ink-900"
          >
            {label}
          </span>
          <button
            type="button"
            aria-label={t('period.nextMonth')}
            className={stepButton}
            disabled={period.kind === 'all'}
            onClick={() => setPeriod(stepPeriod(period, 1))}
          >
            <Icon name="chevronRight" className="h-5 w-5" />
          </button>
        </div>

        <div role="group" aria-label={t('period.label')} className="flex gap-1 rounded-lg border border-line bg-surface p-1">
          <button
            type="button"
            aria-pressed={period.kind === 'month' && period.month === currentMonthKey()}
            className={chip(period.kind === 'month' && period.month === currentMonthKey())}
            onClick={() => setPeriod({ kind: 'month', month: currentMonthKey() })}
          >
            {t('common.month')}
          </button>
          <button
            type="button"
            aria-pressed={period.kind === 'all'}
            className={chip(period.kind === 'all')}
            onClick={() => setPeriod({ kind: 'all' })}
          >
            {t('common.allTime')}
          </button>
          <button
            type="button"
            aria-pressed={period.kind === 'custom'}
            className={chip(period.kind === 'custom')}
            onClick={() =>
              setPeriod(
                period.kind === 'custom'
                  ? period
                  : { kind: 'custom', range: { from: null, to: null } },
              )
            }
          >
            {t('common.custom')}
          </button>
        </div>
      </div>

      {period.kind === 'custom' && (
        <div className="grid grid-cols-2 gap-2 sm:max-w-md">
          <div>
            <label className="label text-xs" htmlFor={`${idPrefix}-from`}>
              {t('common.from')}
            </label>
            <input
              id={`${idPrefix}-from`}
              type="date"
              className="input"
              value={period.range.from ?? ''}
              max={period.range.to ?? undefined}
              onChange={(event) =>
                setPeriod({
                  kind: 'custom',
                  range: { from: event.target.value || null, to: period.range.to },
                })
              }
            />
          </div>
          <div>
            <label className="label text-xs" htmlFor={`${idPrefix}-to`}>
              {t('common.to')}
            </label>
            <input
              id={`${idPrefix}-to`}
              type="date"
              className="input"
              value={period.range.to ?? ''}
              min={period.range.from ?? undefined}
              onChange={(event) =>
                setPeriod({
                  kind: 'custom',
                  range: { from: period.range.from, to: event.target.value || null },
                })
              }
            />
          </div>
        </div>
      )}
    </div>
  )
}
