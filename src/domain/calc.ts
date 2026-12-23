import type {
  DayKmResolution,
  DriverEconomics,
  RateSnapshot,
} from '@/types/models'

/**
 * Defaults from the spec (§4). Imported historical rows and new entries use these
 * unless a record already carries its own snapshot.
 */
export const DEFAULT_RATES: RateSnapshot = {
  fuelEfficiencyKmPerLiter: 15,
  driverRatePerKmLkr: 60,
  fuelPricePerLiterLkr: 414,
}

/** Default mandatory daily rent due from the driver (LKR). Configurable in Settings → Rates. */
export const DEFAULT_DAILY_RENT_LKR = 6000

/** A day above this distance needs an explicit confirmation before saving. */
export const MAX_PLAUSIBLE_DAY_KM = 1000

/** Money is stored as a number rounded to 2 decimals — never as a formatted string. */
export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0
  const sign = value < 0 ? -1 : 1
  // Scaling through the decimal string avoids binary artefacts such as 1.005 * 100 = 100.4999…
  const scaled = Number(`${Math.abs(value)}e2`)
  const rounded = Number.isFinite(scaled)
    ? (sign * Math.round(scaled)) / 100
    : Math.round(value * 100) / 100
  return rounded === 0 ? 0 : rounded
}

function isPositiveRate(value: number): boolean {
  return Number.isFinite(value) && value > 0
}

const EMPTY_ECONOMICS: DriverEconomics = {
  petrolSpendLiters: null,
  driverGrossIncomeLkr: null,
  fuelCostLkr: null,
  driverNetRemainLkr: null,
}

/**
 * The single formula used by the form, the importer and the tests.
 *
 *   petrolSpendLiters    = dayKm / fuelEfficiencyKmPerLiter
 *   driverGrossIncomeLkr = dayKm * driverRatePerKmLkr
 *   fuelCostLkr          = petrolSpendLiters * fuelPricePerLiterLkr
 *   driverNetRemainLkr   = driverGrossIncomeLkr - (fuelCostLkr + vehicleRentLkr)
 *
 * Unknown distance (repair day, leave, no odometer) yields nulls, never 0 or NaN.
 */
export function calculateDriverEconomics(
  dayKm: number | null,
  vehicleRentLkr: number,
  rates: RateSnapshot = DEFAULT_RATES,
): DriverEconomics {
  if (dayKm === null || !Number.isFinite(dayKm)) return { ...EMPTY_ECONOMICS }
  if (
    !isPositiveRate(rates.fuelEfficiencyKmPerLiter) ||
    !isPositiveRate(rates.driverRatePerKmLkr) ||
    !Number.isFinite(rates.fuelPricePerLiterLkr)
  ) {
    return { ...EMPTY_ECONOMICS }
  }

  const rent = Number.isFinite(vehicleRentLkr) ? vehicleRentLkr : 0
  const liters = dayKm / rates.fuelEfficiencyKmPerLiter
  const gross = dayKm * rates.driverRatePerKmLkr
  const fuelCost = liters * rates.fuelPricePerLiterLkr

  return {
    petrolSpendLiters: round2(liters),
    driverGrossIncomeLkr: round2(gross),
    fuelCostLkr: round2(fuelCost),
    driverNetRemainLkr: round2(gross - (fuelCost + rent)),
  }
}

/**
 * Resolves dayKm from an odometer reading, or from a manual override that an
 * admin/manager may use when the odometer is unusable (requires a note in the form).
 */
export function resolveDayKm(input: {
  odometerReading: number | null
  previousOdometerReading: number | null
  manualDayKm?: number | null
}): DayKmResolution {
  const { odometerReading, previousOdometerReading, manualDayKm } = input
  const previous =
    previousOdometerReading !== null && Number.isFinite(previousOdometerReading)
      ? previousOdometerReading
      : null

  if (manualDayKm !== undefined && manualDayKm !== null) {
    if (!Number.isFinite(manualDayKm) || manualDayKm < 0) {
      return {
        dayKm: null,
        source: null,
        previousOdometerReading: previous,
        error: 'odometer_invalid',
        implausible: false,
      }
    }
    return {
      dayKm: round2(manualDayKm),
      source: 'manual',
      previousOdometerReading: previous,
      error: null,
      implausible: manualDayKm > MAX_PLAUSIBLE_DAY_KM,
    }
  }

  if (odometerReading === null || !Number.isFinite(odometerReading) || odometerReading < 0) {
    return {
      dayKm: null,
      source: null,
      previousOdometerReading: previous,
      error: odometerReading !== null ? 'odometer_invalid' : null,
      implausible: false,
    }
  }

  if (previous === null) {
    return {
      dayKm: null,
      source: null,
      previousOdometerReading: null,
      error: 'odometer_missing_previous',
      implausible: false,
    }
  }

  const diff = odometerReading - previous
  if (diff < 0) {
    return {
      dayKm: null,
      source: null,
      previousOdometerReading: previous,
      error: 'odometer_lower',
      implausible: false,
    }
  }

  return {
    dayKm: round2(diff),
    source: 'odometer',
    previousOdometerReading: previous,
    error: null,
    implausible: diff > MAX_PLAUSIBLE_DAY_KM,
  }
}

/** Rates must be sane before they can be saved or snapshotted. */
export function isValidRates(rates: RateSnapshot): boolean {
  return (
    isPositiveRate(rates.fuelEfficiencyKmPerLiter) &&
    isPositiveRate(rates.driverRatePerKmLkr) &&
    isPositiveRate(rates.fuelPricePerLiterLkr)
  )
}

/** Driver net remain may be negative; the UI shows it in red with a minus sign. */
export function isNegativeRemain(value: number | null): boolean {
  return value !== null && value < 0
}

export interface EffectiveRateRow extends RateSnapshot {
  effectiveFrom: string
  changedAtMs?: number | null
}

export interface RateLookupResult {
  rates: RateSnapshot
  effectiveFrom: string
  usedFallbackEarliest: boolean
}

function toTimestampMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (value && typeof (value as { toMillis?: () => number }).toMillis === 'function') {
    return (value as { toMillis: () => number }).toMillis()
  }
  return 0
}

/**
 * Picks the rate effective on `businessDate`: the latest row with
 * `effectiveFrom <= businessDate` (breaking same-day ties by latest change
 * timestamp). If `businessDate` is earlier than every recorded rate, returns
 * the earliest row and sets `usedFallbackEarliest = true`.
 */
export function ratesForDate(
  history: readonly (RateSnapshot & { effectiveFrom: string; changedAt?: unknown; changedAtMs?: number | null })[],
  current: (RateSnapshot & { effectiveFrom: string; updatedAt?: unknown }) | null | undefined,
  businessDate: string,
): RateLookupResult {
  const candidates: EffectiveRateRow[] = []
  for (const row of history) {
    if (!row || typeof row.effectiveFrom !== 'string' || !row.effectiveFrom) continue
    candidates.push({
      fuelEfficiencyKmPerLiter: row.fuelEfficiencyKmPerLiter,
      driverRatePerKmLkr: row.driverRatePerKmLkr,
      fuelPricePerLiterLkr: row.fuelPricePerLiterLkr,
      effectiveFrom: row.effectiveFrom,
      changedAtMs:
        row.changedAtMs !== undefined && row.changedAtMs !== null
          ? row.changedAtMs
          : toTimestampMs(row.changedAt),
    })
  }
  if (current && typeof current.effectiveFrom === 'string' && current.effectiveFrom) {
    candidates.push({
      fuelEfficiencyKmPerLiter: current.fuelEfficiencyKmPerLiter,
      driverRatePerKmLkr: current.driverRatePerKmLkr,
      fuelPricePerLiterLkr: current.fuelPricePerLiterLkr,
      effectiveFrom: current.effectiveFrom,
      changedAtMs: toTimestampMs(current.updatedAt) || Number.MAX_SAFE_INTEGER,
    })
  }

  if (candidates.length === 0) {
    return {
      rates: { ...DEFAULT_RATES },
      effectiveFrom: '2026-11-12',
      usedFallbackEarliest: true,
    }
  }

  const byEffectiveAsc = [...candidates].sort((a, b) => {
    const cmp = a.effectiveFrom.localeCompare(b.effectiveFrom)
    if (cmp !== 0) return cmp
    return (a.changedAtMs ?? 0) - (b.changedAtMs ?? 0)
  })

  const eligible = byEffectiveAsc.filter((row) => row.effectiveFrom <= businessDate)
  if (eligible.length > 0) {
    const chosen = eligible[eligible.length - 1]
    return {
      rates: {
        fuelEfficiencyKmPerLiter: chosen.fuelEfficiencyKmPerLiter,
        driverRatePerKmLkr: chosen.driverRatePerKmLkr,
        fuelPricePerLiterLkr: chosen.fuelPricePerLiterLkr,
      },
      effectiveFrom: chosen.effectiveFrom,
      usedFallbackEarliest: false,
    }
  }

  const earliest = byEffectiveAsc[0]
  return {
    rates: {
      fuelEfficiencyKmPerLiter: earliest.fuelEfficiencyKmPerLiter,
      driverRatePerKmLkr: earliest.driverRatePerKmLkr,
      fuelPricePerLiterLkr: earliest.fuelPricePerLiterLkr,
    },
    effectiveFrom: earliest.effectiveFrom,
    usedFallbackEarliest: true,
  }
}
