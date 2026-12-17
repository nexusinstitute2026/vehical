import { describe, expect, it } from 'vitest'
import {
  buildDailyRows,
  dailySummary,
  missingDays,
  rowMatchesStatus,
} from '@/domain/dailyIncome'
import type { VehicleLog } from '@/types/models'

function log(partial: Partial<VehicleLog>): VehicleLog {
  return {
    id: `log-${partial.businessDate ?? 'x'}-${partial.vehicleId ?? 'KE0595'}`,
    businessDate: '2026-12-01',
    vehicleId: 'KE0595',
    accountId: 'KE0595',
    status: 'received',
    vehicleRentLkr: 5000,
    odometerReading: null,
    previousOdometerReading: null,
    dayKm: 100,
    dayKmSource: 'odometer',
    petrolSpendLiters: null,
    driverGrossIncomeLkr: null,
    fuelCostLkr: null,
    driverNetRemainLkr: null,
    rateSnapshot: { fuelEfficiencyKmPerLiter: 15, driverRatePerKmLkr: 60, fuelPricePerLiterLkr: 414 },
    notes: '',
    proofUrl: null,
    proofStoragePath: null,
    includeInAccountsLedger: true,
    linkedTransactionId: null,
    source: 'app',
    importRef: null,
    createdAt: null,
    updatedAt: null,
    createdBy: 'seed',
    deletedAt: null,
    ...partial,
  }
}

const DEC = { from: '2026-12-01', to: '2026-12-31' }

describe('missingDays', () => {
  it('derives days with no live log, up to today only', () => {
    const logs = [log({ businessDate: '2026-12-01' }), log({ businessDate: '2026-12-03' })]
    expect(missingDays(DEC, '2026-12-04', logs, ['KE0595'])).toEqual([
      { vehicleId: 'KE0595', businessDate: '2026-12-02' },
      { vehicleId: 'KE0595', businessDate: '2026-12-04' },
    ])
  })

  it('never marks future days missing, even inside the selected month', () => {
    expect(missingDays(DEC, '2026-12-02', [], ['KE0595'])).toHaveLength(2)
    // A future month has no missing days at all.
    expect(
      missingDays({ from: '2027-01-01', to: '2027-01-31' }, '2026-12-17', [], ['KE0595']),
    ).toEqual([])
  })

  it('a soft-deleted log counts as not entered', () => {
    const deleted = log({
      businessDate: '2026-12-01',
      deletedAt: { toMillis: () => 0 } as VehicleLog['deletedAt'],
    })
    expect(missingDays(DEC, '2026-12-01', [deleted], ['KE0595'])).toEqual([
      { vehicleId: 'KE0595', businessDate: '2026-12-01' },
    ])
  })

  it('handles leap February and month boundaries', () => {
    const feb2028 = { from: '2028-02-01', to: '2028-02-29' }
    expect(missingDays(feb2028, '2028-03-05', [], ['KE0595'])).toHaveLength(29)
    const feb2026 = { from: '2026-02-01', to: '2026-02-28' }
    expect(missingDays(feb2026, '2026-12-17', [], ['KE0595'])).toHaveLength(28)
  })

  it('derives per active vehicle', () => {
    const logs = [log({ businessDate: '2026-12-01', vehicleId: 'KE0595' })]
    expect(missingDays(DEC, '2026-12-01', logs, ['KE0595', 'AB1234'])).toEqual([
      { vehicleId: 'AB1234', businessDate: '2026-12-01' },
    ])
  })

  it('generates nothing for All Time or an over-long custom range', () => {
    expect(missingDays({ from: null, to: null }, '2026-12-17', [], ['KE0595'])).toEqual([])
    expect(
      missingDays({ from: '2026-01-01', to: '2026-12-31' }, '2026-12-31', [], ['KE0595']),
    ).toEqual([])
  })
})

describe('buildDailyRows', () => {
  it('merges logs and missing days newest first, keeping future logs', () => {
    const logs = [
      log({ businessDate: '2026-12-02' }),
      log({ businessDate: '2026-12-20', status: 'pending' }),
    ]
    const rows = buildDailyRows({
      range: DEC,
      today: '2026-12-03',
      logs,
      activeVehicleIds: ['KE0595'],
    })
    expect(rows.map((r) => `${r.businessDate}:${r.kind}`)).toEqual([
      '2026-12-20:log',
      '2026-12-03:missing',
      '2026-12-02:log',
      '2026-12-01:missing',
    ])
  })

  it('status filter: missing rows only under All and Not entered', () => {
    const rows = buildDailyRows({
      range: DEC,
      today: '2026-12-02',
      logs: [log({ businessDate: '2026-12-01', status: 'pending' })],
      activeVehicleIds: ['KE0595'],
    })
    expect(rows.filter((r) => rowMatchesStatus(r, 'all'))).toHaveLength(2)
    expect(rows.filter((r) => rowMatchesStatus(r, 'missing'))).toHaveLength(1)
    expect(rows.filter((r) => rowMatchesStatus(r, 'pending'))).toHaveLength(1)
    expect(rows.filter((r) => rowMatchesStatus(r, 'received'))).toHaveLength(0)
  })
})

describe('dailySummary', () => {
  it('splits received rent, pending, entered/missing days and km', () => {
    const logs = [
      log({ businessDate: '2026-12-01', status: 'received', vehicleRentLkr: 5000, dayKm: 120 }),
      log({ businessDate: '2026-12-02', status: 'pending', vehicleRentLkr: 4500, dayKm: 80 }),
      log({ businessDate: '2026-12-03', status: 'repair_day', vehicleRentLkr: 0, dayKm: null }),
    ]
    expect(
      dailySummary({ range: DEC, today: '2026-12-05', logs, activeVehicleIds: ['KE0595'] }),
    ).toEqual({
      rentReceived: 5000,
      pendingCount: 1,
      pendingAmount: 4500,
      daysEntered: 3,
      daysMissing: 2,
      missingKnown: true,
      distanceKm: 200,
    })
  })

  it('reports missing as unknown for All Time', () => {
    const summary = dailySummary({
      range: { from: null, to: null },
      today: '2026-12-17',
      logs: [log({})],
      activeVehicleIds: ['KE0595'],
    })
    expect(summary.missingKnown).toBe(false)
    expect(summary.daysMissing).toBe(0)
  })
})
