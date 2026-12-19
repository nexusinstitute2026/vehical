import { describe, expect, it } from 'vitest'
import {
  chunkArray,
  emptyResetCounts,
  isResetConfirmation,
  RESET_BATCH_SIZE,
  RESET_COLLECTIONS,
  totalResetCounts,
} from './dataReset'

describe('data reset helpers', () => {
  it('covers exactly the six business collections', () => {
    expect([...RESET_COLLECTIONS]).toEqual([
      'vehicleLogs',
      'transactions',
      'loans',
      'reminders',
      'dataChecks',
      'driverAccountEntries',
    ])
  })

  it('keeps driver profiles (settings-like, like vehicles/accounts)', () => {
    expect(RESET_COLLECTIONS).not.toContain('drivers')
    expect(RESET_COLLECTIONS).not.toContain('categories')
    expect(RESET_COLLECTIONS).not.toContain('vehicles')
    expect(RESET_COLLECTIONS).not.toContain('accounts')
  })

  it('empty counts total zero and totals add up', () => {
    expect(totalResetCounts(emptyResetCounts())).toBe(0)
    expect(
      totalResetCounts({
        vehicleLogs: 34,
        transactions: 16,
        loans: 2,
        reminders: 3,
        dataChecks: 1,
        driverAccountEntries: 4,
      }),
    ).toBe(60)
  })

  it('chunks at most 400 writes per Firestore batch', () => {
    expect(RESET_BATCH_SIZE).toBeLessThanOrEqual(400)
    const items = Array.from({ length: 1001 }, (_, i) => i)
    const chunks = chunkArray(items)
    expect(chunks.map((c) => c.length)).toEqual([400, 400, 201])
    expect(chunks.flat()).toEqual(items)
    expect(chunkArray([])).toEqual([])
    expect(chunkArray([1, 2, 3], 2)).toEqual([[1, 2], [3]])
    expect(() => chunkArray([1], 0)).toThrow()
  })

  it('typed confirmation must be the confirm word', () => {
    expect(isResetConfirmation('REMOVE')).toBe(true)
    expect(isResetConfirmation('  remove  ')).toBe(true)
    expect(isResetConfirmation('')).toBe(false)
    expect(isResetConfirmation('REMOV')).toBe(false)
    expect(isResetConfirmation('REMOVE ALL')).toBe(false)
    expect(isResetConfirmation('delete')).toBe(false)
  })
})
