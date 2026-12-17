import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RATES,
  calculateDriverEconomics,
  resolveDayKm,
  round2,
} from '@/domain/calc'

describe('calculateDriverEconomics', () => {
  it('matches the worked example from the spec', () => {
    const result = calculateDriverEconomics(150, 3000, DEFAULT_RATES)
    expect(result).toEqual({
      petrolSpendLiters: 10,
      driverGrossIncomeLkr: 9000,
      fuelCostLkr: 4140,
      driverNetRemainLkr: 1860,
    })
  })

  it('returns nulls (not zero) when distance is unknown', () => {
    expect(calculateDriverEconomics(null, 3000)).toEqual({
      petrolSpendLiters: null,
      driverGrossIncomeLkr: null,
      fuelCostLkr: null,
      driverNetRemainLkr: null,
    })
  })

  it('allows a negative driver remain', () => {
    const result = calculateDriverEconomics(10, 3000, DEFAULT_RATES)
    expect(result.driverNetRemainLkr).toBe(round2(600 - (10 / 15) * 414 - 3000))
    expect(result.driverNetRemainLkr).toBeLessThan(0)
  })

  it('uses the snapshot rates, not current settings', () => {
    const historical = calculateDriverEconomics(100, 0, {
      fuelEfficiencyKmPerLiter: 10,
      driverRatePerKmLkr: 50,
      fuelPricePerLiterLkr: 400,
    })
    expect(historical.driverGrossIncomeLkr).toBe(5000)
    expect(historical.fuelCostLkr).toBe(4000)
    expect(historical.petrolSpendLiters).toBe(10)
  })

  it('computes zero distance as zero values, not nulls', () => {
    expect(calculateDriverEconomics(0, 2500)).toEqual({
      petrolSpendLiters: 0,
      driverGrossIncomeLkr: 0,
      fuelCostLkr: 0,
      driverNetRemainLkr: -2500,
    })
  })

  it('refuses to divide by a zero efficiency rate', () => {
    const result = calculateDriverEconomics(100, 0, {
      fuelEfficiencyKmPerLiter: 0,
      driverRatePerKmLkr: 60,
      fuelPricePerLiterLkr: 414,
    })
    expect(result.petrolSpendLiters).toBeNull()
  })
})

describe('resolveDayKm', () => {
  it('subtracts the previous reading', () => {
    const result = resolveDayKm({ odometerReading: 45_150, previousOdometerReading: 45_000 })
    expect(result.dayKm).toBe(150)
    expect(result.source).toBe('odometer')
    expect(result.error).toBeNull()
  })

  it('blocks a reading lower than the previous one', () => {
    const result = resolveDayKm({ odometerReading: 44_000, previousOdometerReading: 45_000 })
    expect(result.dayKm).toBeNull()
    expect(result.error).toBe('odometer_lower')
  })

  it('flags an implausible jump above 1000 km', () => {
    const result = resolveDayKm({ odometerReading: 47_000, previousOdometerReading: 45_000 })
    expect(result.dayKm).toBe(2000)
    expect(result.implausible).toBe(true)
  })

  it('needs a manual distance when there is no previous reading', () => {
    expect(
      resolveDayKm({ odometerReading: 45_000, previousOdometerReading: null }).error,
    ).toBe('odometer_missing_previous')
  })

  it('accepts an admin manual override', () => {
    const result = resolveDayKm({
      odometerReading: 44_000,
      previousOdometerReading: 45_000,
      manualDayKm: 120,
    })
    expect(result.dayKm).toBe(120)
    expect(result.source).toBe('manual')
    expect(result.error).toBeNull()
  })

  it('returns no distance for a repair day with no readings', () => {
    const result = resolveDayKm({ odometerReading: null, previousOdometerReading: 45_000 })
    expect(result.dayKm).toBeNull()
    expect(result.error).toBeNull()
  })
})

describe('round2', () => {
  it('rounds money to two decimals without -0', () => {
    expect(round2(1.005)).toBe(1.01)
    expect(round2(4140.000000001)).toBe(4140)
    expect(round2(-1860.555)).toBe(-1860.56)
    expect(Object.is(round2(-0.001), 0)).toBe(true)
    expect(round2(35.855)).toBe(35.86)
  })
})
