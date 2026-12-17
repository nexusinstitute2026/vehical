import { describe, expect, it } from 'vitest'
import {
  APP_URL,
  installPlatformFor,
  isValidDriverPhone,
  normalizeDriverPhone,
  whatsappReminderUrl,
} from './driver'

describe('normalizeDriverPhone', () => {
  it('turns a local Sri Lankan number into international digits', () => {
    expect(normalizeDriverPhone('0771234567')).toBe('94771234567')
    expect(normalizeDriverPhone('077 123 4567')).toBe('94771234567')
    expect(normalizeDriverPhone('077-123-4567')).toBe('94771234567')
  })

  it('keeps an already-international number', () => {
    expect(normalizeDriverPhone('+94 77 123 4567')).toBe('94771234567')
    expect(normalizeDriverPhone('94771234567')).toBe('94771234567')
    expect(normalizeDriverPhone('+1 (555) 123-4567')).toBe('15551234567')
  })

  it('rejects empty and impossible numbers', () => {
    expect(normalizeDriverPhone('')).toBeNull()
    expect(normalizeDriverPhone('   ')).toBeNull()
    expect(normalizeDriverPhone(null)).toBeNull()
    expect(normalizeDriverPhone(undefined)).toBeNull()
    expect(normalizeDriverPhone('07712')).toBeNull()
    expect(normalizeDriverPhone('call me')).toBeNull()
    expect(normalizeDriverPhone('077123456789012345')).toBeNull()
  })

  it('allows saving an empty phone but not a broken one', () => {
    expect(isValidDriverPhone('')).toBe(true)
    expect(isValidDriverPhone(null)).toBe(true)
    expect(isValidDriverPhone('0771234567')).toBe(true)
    expect(isValidDriverPhone('123')).toBe(false)
  })
})

describe('whatsappReminderUrl', () => {
  it('builds a wa.me link with the Sinhala message and app link', () => {
    const url = whatsappReminderUrl('077 123 4567', '2026-12-16')
    expect(url).not.toBeNull()
    expect(url!.startsWith('https://wa.me/94771234567?text=')).toBe(true)
    const text = decodeURIComponent(url!.split('?text=')[1])
    expect(text).toContain('2026-12-16')
    expect(text).toContain('මනු කියැවීම')
    expect(text).toContain(APP_URL)
  })

  it('returns null without a usable phone number', () => {
    expect(whatsappReminderUrl('', '2026-12-16')).toBeNull()
    expect(whatsappReminderUrl(null, '2026-12-16')).toBeNull()
    expect(whatsappReminderUrl('123', '2026-12-16')).toBeNull()
  })
})

describe('installPlatformFor', () => {
  it('detects Android and iPhone', () => {
    expect(installPlatformFor('Mozilla/5.0 (Linux; Android 14; Pixel 8)', 5)).toBe('android')
    expect(installPlatformFor('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)', 5)).toBe('ios')
  })

  it('treats a touch Macintosh (iPadOS) as iOS, a desktop as other', () => {
    expect(installPlatformFor('Mozilla/5.0 (Macintosh; Intel Mac OS X)', 5)).toBe('ios')
    expect(installPlatformFor('Mozilla/5.0 (Macintosh; Intel Mac OS X)', 0)).toBe('other')
    expect(installPlatformFor('Mozilla/5.0 (Windows NT 10.0)', 0)).toBe('other')
  })
})
