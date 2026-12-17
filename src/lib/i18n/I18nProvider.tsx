import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { en, type MessageKey } from './en'
import {
  dictionaries,
  hasSavedLangPreference,
  I18nContext,
  LANG_STORAGE_KEY,
  LOCALES,
  readInitialLang,
  type I18nValue,
  type Lang,
} from './context'

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(readInitialLang)

  const setLang = useCallback((next: Lang) => {
    setLangState(next)
    try {
      localStorage.setItem(LANG_STORAGE_KEY, next)
    } catch {
      // ignore storage failures
    }
    document.documentElement.lang = next === 'si' ? 'si' : 'en'
  }, [])

  const applyDefaultLang = useCallback((next: Lang) => {
    if (hasSavedLangPreference()) return
    setLangState(next)
    document.documentElement.lang = next === 'si' ? 'si' : 'en'
  }, [])

  const t = useCallback(
    (key: MessageKey, vars?: Record<string, string | number>) => {
      const dict = dictionaries[lang] ?? en
      let text = dict[key] ?? en[key] ?? key
      if (vars) {
        for (const [name, value] of Object.entries(vars)) {
          text = text.split(`{${name}}`).join(String(value))
        }
      }
      return text
    },
    [lang],
  )

  const value = useMemo<I18nValue>(
    () => ({ lang, locale: LOCALES[lang], setLang, applyDefaultLang, t }),
    [lang, setLang, applyDefaultLang, t],
  )

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}
