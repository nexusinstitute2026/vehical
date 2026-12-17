import { describe, expect, it } from 'vitest'
import { en } from '@/lib/i18n/en'
import { si } from '@/lib/i18n/si'

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]).sort()
}

describe('i18n dictionaries (en vs si parity)', () => {
  const enKeys = Object.keys(en).sort()
  const siKeys = Object.keys(si).sort()

  it('have the exact same key set', () => {
    expect(siKeys).toEqual(enKeys)
  })

  it('have non-empty trimmed string values for every key', () => {
    for (const key of enKeys) {
      const k = key as keyof typeof en
      expect(typeof en[k], `en[${key}] type`).toBe('string')
      expect(en[k].trim().length, `en[${key}] non-empty`).toBeGreaterThan(0)
      expect(typeof si[k], `si[${key}] type`).toBe('string')
      expect(si[k].trim().length, `si[${key}] non-empty`).toBeGreaterThan(0)
    }
  })

  it('preserve identical {placeholder} variables between en and si', () => {
    for (const key of enKeys) {
      const k = key as keyof typeof en
      expect(placeholders(si[k]), `placeholders for ${key}`).toEqual(placeholders(en[k]))
    }
  })

  it('include required Sinhala driver labels', () => {
    const allSi = Object.values(si).join('\n')
    expect(allSi).toContain('මුදල')
    expect(allSi).toContain('සනාත කිරීම')
    expect(allSi).toContain('මනු කියැවීම')
  })
})
