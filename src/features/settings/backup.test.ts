import { describe, expect, it } from 'vitest'
import { RESET_COLLECTIONS } from '@/services/dataReset'
import {
  BACKUP_COLLECTION_KEYS,
  BACKUP_SCHEMA_VERSION,
  type FleetBackup,
} from './backup'

/**
 * Modular CRUD Phase 6 prep: pin the backup/reset contract.
 *
 * - Backup must list every entity collection, drivers included
 *   (Phase 4 adds `categories` and bumps BACKUP_SCHEMA_VERSION).
 * - Reset ("Remove old business data") must keep every master entity:
 *   drivers, vehicles, accounts and (Phase 4) categories.
 * See docs/MODULAR-ENTITIES.md for the full audit, including the known
 * backup gaps (soft-deleted business rows, audit/rate-history caps).
 */
describe('backup / reset contract', () => {
  it('backup has a schema version', () => {
    expect(BACKUP_SCHEMA_VERSION).toBe(2)
  })

  it('backup includes driver profiles and every other entity collection', () => {
    for (const key of [
      'drivers',
      'vehicles',
      'accounts',
      'users',
      'transactions',
      'vehicleLogs',
      'loans',
      'reminders',
      'dataChecks',
      'driverAccountEntries',
      'importBatches',
      'auditLogs',
    ] as const) {
      expect(BACKUP_COLLECTION_KEYS, `backup key ${key}`).toContain(key)
    }
  })

  it('backup keys match the FleetBackup collections shape exactly', () => {
    // Compile-time: every FleetBackup collection key is listed.
    const keys: Record<keyof FleetBackup['collections'], true> = {
      accounts: true,
      vehicles: true,
      users: true,
      transactions: true,
      vehicleLogs: true,
      loans: true,
      reminders: true,
      dataChecks: true,
      driverAccountEntries: true,
      drivers: true,
      categories: true,
      rates: true,
      rateHistory: true,
      repaymentCategories: true,
      preferences: true,
      importBatches: true,
      auditLogs: true,
    }
    expect([...BACKUP_COLLECTION_KEYS].sort()).toEqual(Object.keys(keys).sort())
  })

  it('reset keeps all master entities (drivers/vehicles/accounts/categories)', () => {
    for (const master of ['drivers', 'vehicles', 'accounts', 'categories']) {
      expect(RESET_COLLECTIONS as readonly string[]).not.toContain(master)
    }
  })

  it('every reset collection is also in the backup (backup-first gate)', () => {
    for (const name of RESET_COLLECTIONS) {
      expect(BACKUP_COLLECTION_KEYS as readonly string[]).toContain(name)
    }
  })
})
