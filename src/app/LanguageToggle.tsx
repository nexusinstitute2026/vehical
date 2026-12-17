import { useI18n } from '@/lib/i18n'

/** One-tap English / Sinhala switch. The choice is remembered on the device. */
export function LanguageToggle() {
  const { lang, setLang, t } = useI18n()
  const segment = (active: boolean) =>
    `min-h-8 rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 ${
      active ? 'bg-primary text-on-primary' : 'text-ink-500 hover:text-ink-900'
    }`
  return (
    <div
      role="group"
      aria-label={t('common.language')}
      className="inline-flex shrink-0 gap-0.5 rounded-lg border border-line bg-surface p-1"
    >
      <button type="button" aria-pressed={lang === 'en'} onClick={() => setLang('en')} className={segment(lang === 'en')}>
        EN
      </button>
      <button type="button" aria-pressed={lang === 'si'} onClick={() => setLang('si')} className={segment(lang === 'si')}>
        සිං
      </button>
    </div>
  )
}
