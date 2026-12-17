import { describe, expect, it } from 'vitest'
import {
  addMonths,
  currentMonthKey,
  monthRange,
  parsePeriod,
  periodRange,
  serializePeriod,
  stepPeriod,
} from './monthPeriod'

describe('month period math', () => {
  it('adds months across year boundaries', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01')
    expect(addMonths('2026-01', -1)).toBe('2025-12')
    expect(addMonths('2026-12', -13)).toBe('2025-11')
  })

  it('gives the full calendar month, including leap February', () => {
    expect(monthRange('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(monthRange('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' })
    expect(monthRange('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
  })

  it('derives the current month from a business date', () => {
    expect(currentMonthKey('2026-12-17')).toBe('2026-12')
  })

  it('maps each period kind to a query range', () => {
    expect(periodRange({ kind: 'all' })).toEqual({ from: null, to: null })
    expect(periodRange({ kind: 'month', month: '2026-11' })).toEqual({
      from: '2026-11-01',
      to: '2026-11-30',
    })
    expect(
      periodRange({ kind: 'custom', range: { from: '2026-11-05', to: null } }),
    ).toEqual({ from: '2026-11-05', to: null })
  })

  it('steps from All time into the current month, then month by month', () => {
    const today = '2026-12-17'
    expect(stepPeriod({ kind: 'all' }, -1, today)).toEqual({ kind: 'month', month: '2026-12' })
    expect(stepPeriod({ kind: 'all' }, 1, today)).toEqual({ kind: 'all' })
    expect(stepPeriod({ kind: 'month', month: '2026-12' }, -1, today)).toEqual({
      kind: 'month',
      month: '2026-11',
    })
    expect(
      stepPeriod({ kind: 'custom', range: { from: '2026-01-01', to: null } }, -1, today),
    ).toEqual({ kind: 'month', month: '2026-12' })
  })

  it('round-trips through storage and rejects garbage', () => {
    const month = { kind: 'month', month: '2026-11' } as const
    expect(parsePeriod(serializePeriod(month))).toEqual(month)
    const custom = { kind: 'custom', range: { from: '2026-11-01', to: '2026-11-30' } } as const
    expect(parsePeriod(serializePeriod(custom))).toEqual(custom)
    // Fresh device / garbage: Home opens on the current month (spec 5.1).
    expect(parsePeriod(null, '2026-12-17')).toEqual({ kind: 'month', month: '2026-12' })
    expect(parsePeriod('not json', '2026-12-17')).toEqual({ kind: 'month', month: '2026-12' })
    expect(parsePeriod('{"kind":"month","month":"2026-13"}', '2026-12-17')).toEqual({
      kind: 'month',
      month: '2026-12',
    })
    expect(
      parsePeriod('{"kind":"custom","range":{"from":"junk","to":null}}', '2026-12-17'),
    ).toEqual({ kind: 'month', month: '2026-12' })
    // A stored All time choice is respected, never forced back to the month.
    expect(parsePeriod('{"kind":"all"}', '2026-12-17')).toEqual({ kind: 'all' })
  })
})
