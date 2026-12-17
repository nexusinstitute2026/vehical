import type { TxnType } from '@/types/models'

/**
 * Remembers the account last used for each transaction type, so the Add
 * expense / Add other income form can default to it (Phase 4). Stored per
 * type in localStorage; failures (private mode, quota) are ignored.
 */

export interface KeyValueStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function storageKey(type: TxnType): string {
  return `lk-fleet:lastAccount:${type}`
}

function defaultStorage(): KeyValueStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function readLastAccount(
  type: TxnType,
  storage: KeyValueStorage | null = defaultStorage(),
): string | null {
  if (!storage) return null
  try {
    const value = storage.getItem(storageKey(type))
    return value && value.trim() ? value : null
  } catch {
    return null
  }
}

export function rememberLastAccount(
  type: TxnType,
  accountId: string,
  storage: KeyValueStorage | null = defaultStorage(),
): void {
  if (!storage || !accountId) return
  try {
    storage.setItem(storageKey(type), accountId)
  } catch {
    // Remembering the account is a convenience only; never block saving.
  }
}
