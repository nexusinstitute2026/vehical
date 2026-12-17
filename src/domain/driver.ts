/**
 * Phase 11 driver switchover helpers (pure, unit-tested):
 * - normalising the driver's phone number for a wa.me link,
 * - building the ready-made Sinhala WhatsApp reminder,
 * - deciding which install guide (Android / iPhone) to show first.
 */

/** Public app link sent to the driver (WhatsApp message + guides). */
export const APP_URL = 'https://vehical-fee.web.app'

/**
 * Turns a phone number as typed in Settings into the digits-only
 * international form wa.me needs, or null when it cannot be one.
 * Sri Lankan numbers are the common case: "077 123 4567" -> "94771234567",
 * "+94 77 123 4567" and "94771234567" stay as they are. Any other
 * international number of 9-15 digits is accepted as typed.
 */
export function normalizeDriverPhone(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (trimmed === '') return null
  if (!/^\+?[0-9\s()-]+$/.test(trimmed)) return null
  const digits = trimmed.replace(/\D/g, '')
  // Local Sri Lankan form: 0 + 9 digits.
  if (/^0\d{9}$/.test(digits)) return `94${digits.slice(1)}`
  // Already international (with or without the +).
  if (/^[1-9]\d{8,14}$/.test(digits)) return digits
  return null
}

/** True when the field may be saved: empty is allowed, otherwise it must normalise. */
export function isValidDriverPhone(raw: string | null | undefined): boolean {
  if (!raw || raw.trim() === '') return true
  return normalizeDriverPhone(raw) !== null
}

/**
 * wa.me link with a ready Sinhala reminder for a missing day. The message is
 * always Sinhala (it is for the driver), whatever language Home is in.
 */
export function whatsappReminderUrl(
  phone: string | null | undefined,
  missingDate: string,
): string | null {
  const digits = normalizeDriverPhone(phone)
  if (!digits) return null
  const message =
    `ආයුබෝවන්, ${missingDate} දිනයේ මුදල සහ මනු කියැවීම තවම ලැබී නැත. ` +
    `කරුණාකර LK Fleet යෙදුමෙන් එය යවන්න: ${APP_URL}`
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`
}

export type InstallPlatform = 'android' | 'ios' | 'other'

/** Which install steps to show first, from the browser's user agent. */
export function installPlatform(userAgent: string): InstallPlatform {
  if (/android/i.test(userAgent)) return 'android'
  if (/iphone|ipad|ipod/i.test(userAgent)) return 'ios'
  // iPadOS Safari reports as Macintosh but has touch points; the caller
  // passes maxTouchPoints so those iPads still get the iPhone steps.
  return 'other'
}

export function installPlatformFor(
  userAgent: string,
  maxTouchPoints: number,
): InstallPlatform {
  const platform = installPlatform(userAgent)
  if (platform === 'other' && /macintosh/i.test(userAgent) && maxTouchPoints > 1) {
    return 'ios'
  }
  return platform
}
