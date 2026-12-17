import type { Timestamp } from 'firebase/firestore'

/** Roles are stored on users/{uid}.role and are the single source of truth for access. */
export type Role = 'admin' | 'manager' | 'driver'

export type LogStatus = 'received' | 'pending' | 'repair_day' | 'leave'

export type TxnType = 'income' | 'expense'

export type AccountType = 'vehicle' | 'loan' | 'investment' | 'cash'

export type RecordSource = 'app' | 'import'

export type DayKmSource = 'odometer' | 'manual'

/** Provenance of an imported record, used by batch rollback. */
export interface ImportRef {
  batchId: string
  sheetName: string
  rowIndex: number
}

/** Every collection carries these. Deletes are soft unless an admin hard-deletes. */
export interface BaseDoc {
  createdAt: Timestamp | null
  updatedAt: Timestamp | null
  createdBy: string
  deletedAt: Timestamp | null
}

export interface AppUser {
  uid: string
  email: string
  displayName: string
  role: Role
  vehicleId: string | null
  isActive: boolean
}

export interface Vehicle {
  id: string
  plateNumber: string
  accountId: string
  driverName: string
  isActive: boolean
}

export interface Account {
  id: string
  name: string
  type: AccountType
  isActive: boolean
}

/** The four numbers of the driver-economics calculation, all derived from dayKm + rent. */
export interface DriverEconomics {
  petrolSpendLiters: number | null
  driverGrossIncomeLkr: number | null
  fuelCostLkr: number | null
  driverNetRemainLkr: number | null
}

export interface RateSnapshot {
  fuelEfficiencyKmPerLiter: number
  driverRatePerKmLkr: number
  fuelPricePerLiterLkr: number
}

export interface AppPreferences {
  defaultLanguage: 'en' | 'si'
  updatedAt: Timestamp | null
  updatedBy: string
}

export interface FleetRates extends RateSnapshot {
  effectiveFrom: string
  updatedAt: Timestamp | null
  updatedBy: string
}

export interface RateHistoryEntry extends RateSnapshot {
  id: string
  effectiveFrom: string
  changedAt: Timestamp | null
  changedBy: string
}

export interface VehicleLog extends BaseDoc {
  id: string
  businessDate: string
  vehicleId: string
  accountId: string
  status: LogStatus
  vehicleRentLkr: number
  odometerReading: number | null
  previousOdometerReading: number | null
  dayKm: number | null
  dayKmSource: DayKmSource | null
  petrolSpendLiters: number | null
  driverGrossIncomeLkr: number | null
  fuelCostLkr: number | null
  driverNetRemainLkr: number | null
  rateSnapshot: RateSnapshot
  notes: string
  proofUrl: string | null
  proofStoragePath: string | null
  includeInAccountsLedger: boolean
  linkedTransactionId: string | null
  retiredTransactionId?: string | null
  source: RecordSource
  importRef: ImportRef | null
  lastImportedAt?: Timestamp | null
}

export interface Transaction extends BaseDoc {
  id: string
  businessDate: string
  accountId: string
  type: TxnType
  category: string
  amountLkr: number
  netImpactLkr: number
  notes: string
  proofUrl: string | null
  proofStoragePath: string | null
  includeInAccountsLedger: boolean
  linkedVehicleLogId: string | null
  source: RecordSource
  importRef: ImportRef | null
  lastImportedAt?: Timestamp | null
}

export interface ImportBatch {
  id: string
  fileName: string
  sheetNames: string[]
  startedAt: Timestamp | null
  finishedAt: Timestamp | null
  status: 'preview' | 'committed' | 'rolled_back'
  counts: { created: number; updated: number; skipped: number; errors: number }
  totalsBefore: LedgerTotals
  totalsAfter: LedgerTotals
  options: { matchLedgerStart: boolean }
  createdBy: string
}

export interface LedgerTotals {
  income: number
  expenses: number
  net: number
  count: number
}

export interface AuditLog {
  id: string
  actorUid: string
  action: string
  collection: string
  docId: string
  before: unknown
  after: unknown
  at: Timestamp | null
}

/** Result of the odometer -> dayKm resolution, including validation signals for the form. */
export interface DayKmResolution {
  dayKm: number | null
  source: DayKmSource | null
  previousOdometerReading: number | null
  /** Machine-readable problem the UI must surface before saving. */
  error: 'odometer_lower' | 'odometer_missing_previous' | 'odometer_invalid' | null
  /** True when the jump is above the plausibility threshold and needs confirmation. */
  implausible: boolean
}

export const SEED_CATEGORIES = {
  income: ['KE0595 Income', 'Other Income'],
  expense: [
    'Finance Lolc',
    'Loan (BOC)',
    'Maintenance',
    'Fuel',
    'Other Expense',
  ],
} as const

export const LOG_STATUSES: LogStatus[] = ['received', 'pending', 'repair_day', 'leave']

export const LEDGER_START_DATE = '2026-11-24'
