import { describe, expect, it } from 'vitest'
import { earnedSpentSeries, lastRecords, needsAttention } from './home'

const accounts = [
  { id: 'veh', type: 'vehicle' as const },
  { id: 'loan1', type: 'loan' as const },
  { id: 'cash', type: 'cash' as const },
]

function txn(over: Record<string, unknown>) {
  return {
    id: 't1',
    businessDate: '2026-12-10',
    accountId: 'cash',
    type: 'income' as const,
    category: 'Other Income',
    amountLkr: 1000,
    includeInAccountsLedger: true,
    linkedVehicleLogId: null,
    proofUrl: 'https://example.test/p',
    deletedAt: null,
    ...over,
  }
}

function log(over: Record<string, unknown>) {
  return {
    id: 'l1',
    businessDate: '2026-12-10',
    vehicleId: 'KE0595',
    status: 'received' as const,
    vehicleRentLkr: 5000,
    proofUrl: 'https://example.test/p',
    deletedAt: null,
    ...over,
  }
}

describe('needsAttention', () => {
  it('counts missing this month, pending days and entries without proof', () => {
    const result = needsAttention({
      logs: [
        log({ id: 'a', businessDate: '2026-12-01' }),
        log({ id: 'b', businessDate: '2026-12-02', status: 'pending', proofUrl: null }),
        log({ id: 'c', businessDate: '2026-12-03', status: 'pending' }),
      ],
      currentMonthLogs: [
        log({ id: 'a', businessDate: '2026-12-01' }),
        log({ id: 'b', businessDate: '2026-12-02', status: 'pending' }),
        log({ id: 'c', businessDate: '2026-12-03', status: 'pending' }),
      ],
      transactions: [
        txn({ id: 'x', proofUrl: null }),
        // Linked rent: its proof lives on the log, never double-counted.
        txn({ id: 'y', proofUrl: null, linkedVehicleLogId: 'b' }),
        txn({ id: 'z', proofUrl: null, includeInAccountsLedger: false }),
      ],
      activeVehicleIds: ['KE0595'],
      currentMonthRange: { from: '2026-12-01', to: '2026-12-31' },
      today: '2026-12-05',
    })
    expect(result.missingThisMonth).toBe(2) // 4th and 5th
    expect(result.pendingDays).toBe(2)
    expect(result.withoutProofLogs).toBe(1)
    expect(result.withoutProofTxns).toBe(1)
    expect(result.withoutProof).toBe(2)
    expect(result.total).toBe(6)
  })

  it('is empty when everything is entered, received and proven', () => {
    const result = needsAttention({
      logs: [log({ businessDate: '2026-12-01' })],
      currentMonthLogs: [log({ businessDate: '2026-12-01' })],
      transactions: [txn({})],
      activeVehicleIds: ['KE0595'],
      currentMonthRange: { from: '2026-12-01', to: '2026-12-31' },
      today: '2026-12-01',
    })
    expect(result.total).toBe(0)
  })
})

describe('earnedSpentSeries', () => {
  it('excludes borrowed money from earned and zero-fills a month', () => {
    const series = earnedSpentSeries(
      accounts,
      [
        txn({ id: 'a', businessDate: '2026-12-02', accountId: 'veh', amountLkr: 5000 }),
        txn({ id: 'b', businessDate: '2026-12-02', accountId: 'loan1', amountLkr: 80000 }),
        txn({ id: 'c', businessDate: '2026-12-03', type: 'expense', amountLkr: 2000 }),
      ],
      { from: '2026-12-01', to: '2026-12-03' },
    )
    expect(series).toEqual([
      { date: '2026-12-01', earned: 0, spent: 0 },
      { date: '2026-12-02', earned: 5000, spent: 0 },
      { date: '2026-12-03', earned: 0, spent: 2000 },
    ])
  })

  it('lists only money days for All Time', () => {
    const series = earnedSpentSeries(
      accounts,
      [txn({ businessDate: '2026-11-20', amountLkr: 700 })],
      { from: null, to: null },
    )
    expect(series).toEqual([{ date: '2026-11-20', earned: 700, spent: 0 }])
  })
})

describe('lastRecords', () => {
  it('merges logs and unlinked transactions, newest first, signed amounts', () => {
    const records = lastRecords(
      accounts,
      [log({ id: 'l1', businessDate: '2026-12-10' })],
      [
        txn({ id: 't1', businessDate: '2026-12-11', type: 'expense', category: 'Fuel', amountLkr: 3000 }),
        txn({ id: 't2', businessDate: '2026-12-09', accountId: 'loan1', amountLkr: 80000 }),
        txn({ id: 't3', businessDate: '2026-12-12', linkedVehicleLogId: 'l1' }),
      ],
      5,
    )
    expect(records.map((r) => r.id)).toEqual(['t1', 'l1', 't2'])
    expect(records[0]).toMatchObject({ kind: 'txn', amountLkr: -3000, financing: false })
    expect(records[2]).toMatchObject({ kind: 'txn', amountLkr: 80000, financing: true })
  })

  it('respects the limit', () => {
    const logs = Array.from({ length: 8 }, (_, i) =>
      log({ id: `l${i}`, businessDate: `2026-12-${String(i + 1).padStart(2, '0')}` }),
    )
    expect(lastRecords(accounts, logs, [], 5)).toHaveLength(5)
  })
})
