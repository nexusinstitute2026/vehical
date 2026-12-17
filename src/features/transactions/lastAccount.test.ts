import { describe, expect, it } from 'vitest'
import { readLastAccount, rememberLastAccount, type KeyValueStorage } from './lastAccount'

function fakeStorage(): KeyValueStorage & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value)
    },
  }
}

describe('lastAccount', () => {
  it('remembers the last account separately per type', () => {
    const storage = fakeStorage()
    expect(readLastAccount('expense', storage)).toBeNull()
    rememberLastAccount('expense', 'KE0595', storage)
    rememberLastAccount('income', 'LOAN', storage)
    expect(readLastAccount('expense', storage)).toBe('KE0595')
    expect(readLastAccount('income', storage)).toBe('LOAN')
    rememberLastAccount('expense', 'CASH', storage)
    expect(readLastAccount('expense', storage)).toBe('CASH')
    expect(readLastAccount('income', storage)).toBe('LOAN')
  })

  it('ignores empty values and missing storage', () => {
    const storage = fakeStorage()
    rememberLastAccount('expense', '', storage)
    expect(readLastAccount('expense', storage)).toBeNull()
    expect(readLastAccount('expense', null)).toBeNull()
    expect(() => rememberLastAccount('expense', 'KE0595', null)).not.toThrow()
  })

  it('survives storage that throws', () => {
    const broken: KeyValueStorage = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    }
    expect(readLastAccount('income', broken)).toBeNull()
    expect(() => rememberLastAccount('income', 'LOAN', broken)).not.toThrow()
  })
})
