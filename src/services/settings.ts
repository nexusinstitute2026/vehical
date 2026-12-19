import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore'
import { getDb } from '@/lib/firebase'
import { DEFAULT_DAILY_RENT_LKR, DEFAULT_RATES, round2 } from '@/domain/calc'
import { sanitizeRepaymentCategories } from '@/domain/ledger'
import { deriveRepaymentCategories, type CategoryLike } from '@/domain/categories'
import {
  DEFAULT_REPAYMENT_CATEGORIES,
  type AppPreferences,
  type FleetRates,
  type RateHistoryEntry,
  type RepaymentCategoriesSetting,
} from '@/types/models'
import type { RatesInput } from '@/domain/schemas'
import { serverNow } from '@/services/users'
import { writeAudit } from '@/services/audit'

const SETTINGS = 'settings'
const RATES_DOC = 'fleetRates'
const PREFS_DOC = 'preferences'
const REPAYMENT_CATEGORIES_DOC = 'repaymentCategories'

const DEFAULT_PREFERENCES: AppPreferences = {
  defaultLanguage: 'en',
  updatedAt: null,
  updatedBy: '',
}

export async function getRates(): Promise<FleetRates> {
  const snap = await getDoc(doc(getDb(), SETTINGS, RATES_DOC))
  if (!snap.exists()) {
    return {
      ...DEFAULT_RATES,
      defaultDailyRentLkr: DEFAULT_DAILY_RENT_LKR,
      effectiveFrom: '2026-11-12',
      updatedAt: null,
      updatedBy: '',
    }
  }
  return snap.data() as FleetRates
}

export function watchRates(
  onChange: (rates: FleetRates) => void,
  onError?: (error: unknown) => void,
): Unsubscribe {
  return onSnapshot(
    doc(getDb(), SETTINGS, RATES_DOC),
    (snap) => {
      if (!snap.exists()) {
        onChange({ ...DEFAULT_RATES, effectiveFrom: '2026-11-12', updatedAt: null, updatedBy: '' })
        return
      }
      onChange(snap.data() as FleetRates)
    },
    (error) => onError?.(error),
  )
}

/**
 * Saves current rates and appends a history entry in one batch. Historical logs
 * are never touched: they keep the rateSnapshot they were saved with.
 */
export async function saveRates(input: RatesInput, actorUid: string): Promise<void> {
  const db = getDb()
  const ratesRef = doc(db, SETTINGS, RATES_DOC)
  const historyRef = doc(collection(db, SETTINGS, RATES_DOC, 'rateHistory'))
  const before = await getRates()

  const batch = writeBatch(db)
  batch.set(
    ratesRef,
    {
      fuelEfficiencyKmPerLiter: round2(input.fuelEfficiencyKmPerLiter),
      driverRatePerKmLkr: round2(input.driverRatePerKmLkr),
      fuelPricePerLiterLkr: round2(input.fuelPricePerLiterLkr),
      ...(input.defaultDailyRentLkr !== undefined
        ? { defaultDailyRentLkr: round2(input.defaultDailyRentLkr) }
        : {}),
      effectiveFrom: input.effectiveFrom,
      updatedAt: serverTimestamp(),
      updatedBy: actorUid,
    },
    { merge: true },
  )
  batch.set(historyRef, {
    fuelEfficiencyKmPerLiter: round2(input.fuelEfficiencyKmPerLiter),
    driverRatePerKmLkr: round2(input.driverRatePerKmLkr),
    fuelPricePerLiterLkr: round2(input.fuelPricePerLiterLkr),
    effectiveFrom: input.effectiveFrom,
    changedAt: serverTimestamp(),
    changedBy: actorUid,
  })
  await batch.commit()

  await writeAudit({
    actorUid,
    action: 'rates.update',
    collection: SETTINGS,
    docId: RATES_DOC,
    before,
    after: input,
  })
}

export async function listRateHistory(max = 20): Promise<RateHistoryEntry[]> {
  const snap = await getDocs(
    query(
      collection(getDb(), SETTINGS, RATES_DOC, 'rateHistory'),
      orderBy('changedAt', 'desc'),
      limit(max),
    ),
  )
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RateHistoryEntry, 'id'>) }))
}

function normalizePreferences(raw: unknown): AppPreferences {
  const data = (raw ?? {}) as Partial<AppPreferences>
  return {
    defaultLanguage: data.defaultLanguage === 'si' ? 'si' : 'en',
    updatedAt: data.updatedAt ?? null,
    updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : '',
  }
}

export async function getPreferences(): Promise<AppPreferences> {
  const snap = await getDoc(doc(getDb(), SETTINGS, PREFS_DOC))
  if (!snap.exists()) return { ...DEFAULT_PREFERENCES }
  return normalizePreferences(snap.data())
}

export function watchPreferences(
  onChange: (prefs: AppPreferences) => void,
  onError?: (error: unknown) => void,
): Unsubscribe {
  return onSnapshot(
    doc(getDb(), SETTINGS, PREFS_DOC),
    (snap) => {
      if (!snap.exists()) {
        onChange({ ...DEFAULT_PREFERENCES })
        return
      }
      onChange(normalizePreferences(snap.data()))
    },
    (error) => onError?.(error),
  )
}

export async function savePreferences(
  defaultLanguage: 'en' | 'si',
  actorUid: string,
): Promise<void> {
  const before = await getPreferences()
  await setDoc(
    doc(getDb(), SETTINGS, PREFS_DOC),
    {
      defaultLanguage,
      updatedAt: serverTimestamp(),
      updatedBy: actorUid,
    },
    { merge: true },
  )
  await writeAudit({
    actorUid,
    action: 'preferences.update',
    collection: SETTINGS,
    docId: PREFS_DOC,
    before,
    after: { defaultLanguage },
  })
}

/**
 * Phase 7 legacy list: settings/repaymentCategories, defaulting to
 * Finance Lolc + Loan (BOC). An explicitly saved empty list is honoured.
 * Kept as the pre-migration fallback and as a migration source.
 */
export async function getLegacyRepaymentCategories(): Promise<string[]> {
  const snap = await getDoc(doc(getDb(), SETTINGS, REPAYMENT_CATEGORIES_DOC))
  if (!snap.exists()) return [...DEFAULT_REPAYMENT_CATEGORIES]
  const data = snap.data() as Partial<RepaymentCategoriesSetting>
  if (!Array.isArray(data.categories)) return [...DEFAULT_REPAYMENT_CATEGORIES]
  return sanitizeRepaymentCategories(data.categories)
}

/**
 * Modular CRUD Phase 4: which expense categories count as loan repayments
 * for true profit. The `categories` collection (isRepaymentCategory flag)
 * is the source once the one-time migration has run; before that the old
 * settings doc above is the fallback, so profit cannot change early. The
 * string[] signature is unchanged for ledger/dataChecks/dashboard.
 */
export async function getRepaymentCategories(): Promise<string[]> {
  const legacy = await getLegacyRepaymentCategories()
  try {
    const db = getDb()
    const [catSnap, marker] = await Promise.all([
      getDocs(collection(db, 'categories')),
      getDoc(doc(db, SETTINGS, 'categoriesMigration')),
    ])
    const categories = catSnap.docs.map(
      (snap) => ({ id: snap.id, ...(snap.data() as object) }) as CategoryLike,
    )
    return deriveRepaymentCategories(categories, legacy, marker.exists())
  } catch {
    // e.g. a role without categories read access: legacy list still works.
    return legacy
  }
}

export async function saveRepaymentCategories(
  categories: string[],
  actorUid: string,
): Promise<string[]> {
  const cleaned = sanitizeRepaymentCategories(categories)
  const before = await getLegacyRepaymentCategories()
  await setDoc(doc(getDb(), SETTINGS, REPAYMENT_CATEGORIES_DOC), {
    categories: cleaned,
    updatedAt: serverTimestamp(),
    updatedBy: actorUid,
  })
  await writeAudit({
    actorUid,
    action: 'repaymentCategories.update',
    collection: SETTINGS,
    docId: REPAYMENT_CATEGORIES_DOC,
    before: { categories: before },
    after: { categories: cleaned },
  })
  return cleaned
}

export { serverNow }
