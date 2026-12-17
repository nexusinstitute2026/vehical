import { describe, expect, it } from 'vitest'
import { legacyRedirect } from './legacyRedirects'

describe('legacy URL redirects', () => {
  it('maps every old section to its new home', () => {
    expect(legacyRedirect('/entry', '')).toBe('/daily/add')
    expect(legacyRedirect('/logs', '')).toBe('/daily')
    expect(legacyRedirect('/ledger', '')).toBe('/accounts')
    expect(legacyRedirect('/driver-report', '')).toBe('/driver-fuel')
    expect(legacyRedirect('/import', '')).toBe('/settings?tab=import')
  })

  it('preserves query params such as edit ids and created banners', () => {
    expect(legacyRedirect('/entry', '?edit=abc123')).toBe('/daily/add?edit=abc123')
    expect(legacyRedirect('/ledger', '?created=1')).toBe('/accounts?created=1')
    expect(legacyRedirect('/logs/xyz/edit', '?from=ledger')).toBe('/daily/xyz/edit?from=ledger')
  })

  it('sends the old add-transaction URL to the preset form', () => {
    expect(legacyRedirect('/transactions/new', '')).toBe('/expenses/new')
    expect(legacyRedirect('/transactions/new', '?type=expense')).toBe('/expenses/new')
    expect(legacyRedirect('/transactions/new', '?type=income')).toBe('/other-income/new')
    expect(legacyRedirect('/transactions/new', '?type=income&returnTo=/accounts')).toBe(
      '/other-income/new?returnTo=%2Faccounts',
    )
  })

  it('leaves current URLs alone', () => {
    expect(legacyRedirect('/', '')).toBeNull()
    expect(legacyRedirect('/daily', '')).toBeNull()
    expect(legacyRedirect('/expenses/new', '')).toBeNull()
    expect(legacyRedirect('/transactions/abc/edit', '')).toBeNull()
    expect(legacyRedirect('/settings/import', '')).toBeNull()
  })
})
