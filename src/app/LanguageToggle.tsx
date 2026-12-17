import { useI18n } from '@/lib/i18n'

/** One-tap English / Sinhala switch. The choice is remembered on the device. */
export function LanguageToggle() {
  const { lang, setLang, t } = useI18n()
  return (
    <div
      role="group"
      aria-label={t('common.language')}
      className="inline-flex overflow-hidden rounded-full border border-zinc-300 bg-white text-xs font-semibold"
    >
      <button
        type="button"
        aria-pressed={lang === 'en'}
        onClick={() => setLang('en')}
        className={`min-h-9 px-3 transition ${
          lang === 'en' ? 'bg-brand-700 text-white' : 'text-zinc-600 hover:bg-zinc-100'
        }`}
      >
        EN
      </button>
      <button
        type="button"
        aria-pressed={lang === 'si'}
        onClick={() => setLang('si')}
        className={`min-h-9 px-3 transition ${
          lang === 'si' ? 'bg-brand-700 text-white' : 'text-zinc-600 hover:bg-zinc-100'
        }`}
      >
        සිං
      </button>
    </div>
  )
}
