import { useI18n } from '@/lib/i18n'

/** One-tap English / Sinhala switch. The choice is remembered on the device. */
export function LanguageToggle() {
  const { lang, setLang, t } = useI18n()
  return (
    <div
      role="group"
      aria-label={t('common.language')}
      className="inline-flex shrink-0 overflow-hidden rounded-full border-2 border-teal-600/15 bg-white/90 p-0.5 text-xs font-extrabold shadow-sm"
    >
      <button
        type="button"
        aria-pressed={lang === 'en'}
        onClick={() => setLang('en')}
        className={`min-h-9 rounded-full px-3 transition ${
          lang === 'en' ? 'bg-gradient-to-r from-teal-600 to-emerald-500 text-white shadow-md shadow-emerald-600/30' : 'text-teal-950/60 hover:bg-teal-50'
        }`}
      >
        EN
      </button>
      <button
        type="button"
        aria-pressed={lang === 'si'}
        onClick={() => setLang('si')}
        className={`min-h-9 rounded-full px-3 transition ${
          lang === 'si' ? 'bg-gradient-to-r from-amber-400 to-orange-500 text-white shadow-md shadow-orange-500/30' : 'text-teal-950/60 hover:bg-amber-50'
        }`}
      >
        සිං
      </button>
    </div>
  )
}
