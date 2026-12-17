import { createContext, useContext } from 'react'
import { en, type MessageKey } from './en'
import { si } from './si'

export type Lang = 'en' | 'si'

export const dictionaries: Record<Lang, Record<MessageKey, string>> = { en, si }
export const LANG_STORAGE_KEY = 'lk.lang'

export const LOCALES: Record<Lang, string> = {
  en: 'en-GB',
  si: 'si-LK',
}

export interface I18nValue {
  lang: Lang
  locale: string
  setLang: (lang: Lang) => void
  applyDefaultLang: (lang: Lang) => void
  t: (key: MessageKey, vars?: Record<string, string | number>) => string
}

export const I18nContext = createContext<I18nValue | null>(null)

export function hasSavedLangPreference(): boolean {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY)
    return saved === 'en' || saved === 'si'
  } catch {
    return false
  }
}

export function readInitialLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY)
    if (saved === 'en' || saved === 'si') return saved
  } catch {
    // private mode / storage disabled — fall through to English
  }
  return 'en'
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext)
  if (!value) throw new Error('useI18n must be used inside I18nProvider')
  return value
}

export type { MessageKey }
