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
import { DEFAULT_RATES, round2 } from '@/domain/calc'
import type { AppPreferences, FleetRates, RateHistoryEntry } from '@/types/models'
import type { RatesInput } from '@/domain/schemas'
import { serverNow } from '@/services/users'
import { writeAudit } from '@/services/audit'

const SETTINGS = 'settings'
const RATES_DOC = 'fleetRates'
const PREFS_DOC = 'preferences'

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

export { serverNow }
