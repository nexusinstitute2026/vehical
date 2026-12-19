import { listImportBatches } from '@/features/import/engine/commit'
import { todayBusinessDate } from '@/lib/dates'
import { listRecentAudit } from '@/services/audit'
import { listAccounts, listVehicles } from '@/services/catalog'
import { listLoans } from '@/services/loans'
import { listReminders } from '@/services/reminders'
import { listDataChecks } from '@/services/dataChecks'
import { listDriverEntries } from '@/services/driverAccount'
import { listDrivers } from '@/services/drivers'
import { listCategories } from '@/services/categories'
import {
  getPreferences,
  getRates,
  getRepaymentCategories,
  listRateHistory,
} from '@/services/settings'
import { listTransactionsInRange } from '@/services/transactions'
import { listUsers } from '@/services/users'
import { listVehicleLogs } from '@/services/vehicleLogs'
import { rentCashReceived, rentOffset, rentReceivable } from '@/domain/driverAccount'
import type { ImportBatch, Transaction, VehicleLog } from '@/types/models'

async function loadImportBatches(): Promise<ImportBatch[]> {
  try {
    return await listImportBatches()
  } catch {
    return []
  }
}

/**
 * Backup format version. Bump when a collection is added/removed or a
 * field changes meaning, so a future restore tool can tell old backups
 * apart. Version 1 = the shape below (Modular CRUD Phase 6 prep).
 * Phase 4 must add `categories` here AND bump this to 2.
 */
export const BACKUP_SCHEMA_VERSION = 2

/**
 * Every key a backup must contain. Pinned by backup.test.ts so a master
 * collection (drivers today, categories in Phase 4) can never silently
 * drop out of the backup. Keep in sync with FleetBackup['collections'].
 */
export const BACKUP_COLLECTION_KEYS = [
  'accounts',
  'vehicles',
  'users',
  'transactions',
  'vehicleLogs',
  'loans',
  'reminders',
  'dataChecks',
  'driverAccountEntries',
  'drivers',
  'categories',
  'rates',
  'rateHistory',
  'repaymentCategories',
  'preferences',
  'importBatches',
  'auditLogs',
] as const

export type BackupCollectionKey = (typeof BACKUP_COLLECTION_KEYS)[number]

export interface FleetBackup {
  schemaVersion: number
  exportedAt: string
  exportedBy: string
  collections: {
    accounts: unknown
    vehicles: unknown
    users: unknown
    transactions: unknown
    vehicleLogs: unknown
    loans: unknown
    reminders: unknown
    dataChecks: unknown
    driverAccountEntries: unknown
    drivers: unknown
    categories: unknown
    rates: unknown
    rateHistory: unknown
    repaymentCategories: string[]
    preferences: unknown
    importBatches: ImportBatch[]
    auditLogs: unknown
  }
}

export async function buildBackup(uid: string): Promise<FleetBackup> {
  const [
    accounts,
    vehicles,
    users,
    transactions,
    vehicleLogs,
    loans,
    reminders,
    dataChecks,
    driverAccountEntries,
    drivers,
    categories,
    rates,
    rateHistory,
    repaymentCategories,
    preferences,
    auditLogs,
    importBatches,
  ] = await Promise.all([
    listAccounts(true, { includeRemoved: true }),
    listVehicles(true, { includeRemoved: true }),
    listUsers(),
    listTransactionsInRange({ from: null, to: null }),
    listVehicleLogs({ from: null, to: null }),
    listLoans(),
    listReminders(),
    listDataChecks(),
    listDriverEntries(),
    // Include removed drivers so a backup never loses a balance owner.
    listDrivers(true, { includeRemoved: true }),
    // Master data: include removed categories too (Phase 4).
    listCategories(true, { includeRemoved: true }),
    getRates(),
    listRateHistory(100),
    getRepaymentCategories(),
    getPreferences(),
    listRecentAudit(200),
    loadImportBatches(),
  ])

  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    exportedBy: uid,
    collections: {
      accounts,
      vehicles,
      users,
      transactions,
      vehicleLogs,
      loans,
      reminders,
      dataChecks,
      driverAccountEntries,
      drivers,
      categories,
      rates,
      rateHistory,
      repaymentCategories,
      preferences,
      importBatches,
      auditLogs,
    },
  }
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

export function downloadBackup(backup: FleetBackup): void {
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
  triggerDownload(blob, `lk-fleet-backup-${todayBusinessDate()}.json`)
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  const text = String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

const TXN_CSV_COLUMNS = [
  'id',
  'businessDate',
  'accountId',
  'type',
  'category',
  'amountLkr',
  'netImpactLkr',
  'principalLkr',
  'interestLkr',
  'loanId',
  'includeInAccountsLedger',
  'linkedVehicleLogId',
  'notes',
  'proofUrl',
  'source',
  'cashImpactLkr',
  'driverPaidLkr',
  'loanFundedLkr',
  'fundedByLoanId',
  'driverId',
  'vehicleId',
] as const

const LOG_CSV_COLUMNS = [
  'id',
  'businessDate',
  'vehicleId',
  'accountId',
  'status',
  'vehicleRentLkr',
  'odometerReading',
  'previousOdometerReading',
  'dayKm',
  'dayKmSource',
  'petrolSpendLiters',
  'driverGrossIncomeLkr',
  'fuelCostLkr',
  'driverNetRemainLkr',
  'includeInAccountsLedger',
  'notes',
  'proofUrl',
  'source',
  'rentCashReceivedLkr',
  'rentOffsetLkr',
  'rentReceivableLkr',
  'driverId',
] as const

export function transactionsToCsv(rows: Transaction[]): string {
  const lines = [TXN_CSV_COLUMNS.join(',')]
  for (const row of rows) {
    lines.push(TXN_CSV_COLUMNS.map((col) => csvCell(row[col])).join(','))
  }
  return `\uFEFF${lines.join('\r\n')}`
}

export function vehicleLogsToCsv(rows: VehicleLog[]): string {
  const lines = [LOG_CSV_COLUMNS.join(',')]
  for (const row of rows) {
    const derived: Record<string, unknown> = {
      ...row,
      rentCashReceivedLkr: rentCashReceived(row),
      rentOffsetLkr: rentOffset(row),
      rentReceivableLkr: rentReceivable(row),
    }
    lines.push(LOG_CSV_COLUMNS.map((col) => csvCell(derived[col])).join(','))
  }
  return `\uFEFF${lines.join('\r\n')}`
}

export async function downloadTransactionsCsv(): Promise<void> {
  const rows = await listTransactionsInRange({ from: null, to: null })
  const blob = new Blob([transactionsToCsv(rows)], { type: 'text/csv;charset=utf-8;' })
  triggerDownload(blob, `lk-fleet-transactions-${todayBusinessDate()}.csv`)
}

export async function downloadVehicleLogsCsv(): Promise<void> {
  const rows = await listVehicleLogs({ from: null, to: null })
  const blob = new Blob([vehicleLogsToCsv(rows)], { type: 'text/csv;charset=utf-8;' })
  triggerDownload(blob, `lk-fleet-vehicle-logs-${todayBusinessDate()}.csv`)
}
