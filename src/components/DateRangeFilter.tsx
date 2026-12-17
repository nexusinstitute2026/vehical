import { useI18n, type MessageKey } from '@/lib/i18n'
import { presetRange, type DatePreset } from '@/lib/dates'
import type { DateFilterValue } from '@/components/dateFilter'

const PRESETS: { key: DatePreset; label: MessageKey }[] = [
  { key: 'all', label: 'common.allTime' },
  { key: 'today', label: 'common.today' },
  { key: 'week', label: 'common.week' },
  { key: 'month', label: 'common.month' },
  { key: 'custom', label: 'common.custom' },
]

/**
 * Preset chips plus two native date inputs for Custom. Controlled: the parent
 * keeps the value and re-queries whenever `range` changes.
 */
export function DateRangeFilter({
  value,
  onChange,
  idPrefix = 'range',
  className = '',
}: {
  value: DateFilterValue
  onChange: (next: DateFilterValue) => void
  idPrefix?: string
  className?: string
}) {
  const { t } = useI18n()

  function choose(preset: DatePreset) {
    if (preset === 'custom') {
      onChange({ preset, range: value.range })
    } else {
      onChange({ preset, range: presetRange(preset) })
    }
  }

  const chip = (active: boolean) =>
    `min-h-11 shrink-0 rounded-full px-4 text-sm font-extrabold transition focus:outline-none focus-visible:ring-4 focus-visible:ring-amber-300/70 active:scale-[0.97] ${
      active
        ? 'bg-gradient-to-r from-teal-600 to-emerald-500 text-white shadow-lg shadow-emerald-600/30'
        : 'border-2 border-teal-600/15 bg-white text-teal-950/70 hover:border-teal-500/40 hover:bg-teal-50'
    }`

  return (
    <div className={`space-y-2 ${className}`}>
      <div
        role="group"
        aria-label={t('common.date')}
        className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1"
      >
        {PRESETS.map((preset) => (
          <button
            key={preset.key}
            type="button"
            aria-pressed={value.preset === preset.key}
            className={chip(value.preset === preset.key)}
            onClick={() => choose(preset.key)}
          >
            {t(preset.label)}
          </button>
        ))}
      </div>
      {value.preset === 'custom' && (
        <div className="grid grid-cols-2 gap-2 sm:max-w-md">
          <div>
            <label className="label text-xs" htmlFor={`${idPrefix}-from`}>
              {t('common.from')}
            </label>
            <input
              id={`${idPrefix}-from`}
              type="date"
              className="input"
              value={value.range.from ?? ''}
              max={value.range.to ?? undefined}
              onChange={(event) =>
                onChange({
                  preset: 'custom',
                  range: { from: event.target.value || null, to: value.range.to },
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
              value={value.range.to ?? ''}
              min={value.range.from ?? undefined}
              onChange={(event) =>
                onChange({
                  preset: 'custom',
                  range: { from: value.range.from, to: event.target.value || null },
                })
              }
            />
          </div>
        </div>
      )}
    </div>
  )
}
