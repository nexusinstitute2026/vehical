import type { Timestamp } from 'firebase/firestore'

/** Roles are stored on users/{uid}.role and are the single source of truth for access. */
export type Role = 'admin' | 'manager' | 'driver'

export type LogStatus = 'received' | 'pending' | 'repair_day' | 'leave'

export type TxnType = 'income' | 'expense'

export type AccountType = 'vehicle' | 'loan' | 'investment' | 'cash'

export type RecordSource = 'app' | 'import'

/** Modular CRUD Phase 1: driver status; isActive stays synced (active only). */
export type DriverStatus = 'active' | 'suspended' | 'hidden'

/** Modular CRUD Phase 2: vehicle status; isActive stays synced (active only). */
export type VehicleStatus = 'active' | 'inactive' | 'hidden'
/** Modular CRUD Phase 3: money-account status; isActive stays synced. */
export type AccountStatus = 'active' | 'inactive' | 'hidden'

/** Modular CRUD Phase 4: category status; isActive stays synced (active only). */
export type CategoryStatus = 'active' | 'inactive' | 'hidden'

export type CategoryKind = TxnType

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
  /**
   * Set only by the admin "Remove old business data" reset (Settings →
   * Backup). Rules require admin for any write that sets it, so it doubles
   * as the reset marker. Absent on older documents.
   */
  deletedBy?: string | null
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
  /** Driver Profiles: profile currently assigned; absent/null = none/legacy. */
  currentDriverId?: string | null
  /** Legacy display fallback, kept in sync from the assigned profile. */
  driverName: string
  /**
   * Phase 11: driver's WhatsApp number as typed in Settings (e.g.
   * "077 123 4567"), used for the Home "Remind on WhatsApp" button.
   * Optional — vehicles created before Phase 11 simply have no field.
   * Included in Backup with the rest of the vehicle document.
   */
  driverPhone?: string | null
  /** Phase 3 security-deposit target; absent/null = no target set. */
  securityDepositTargetLkr?: number | null
  /** Modular CRUD Phase 2; absent on old docs = derive from isActive. */
  status?: VehicleStatus | null
  isActive: boolean
  /** Soft-delete marker; absent/null = live. List functions filter it out. */
  deletedAt?: Timestamp | null
}

/**
 * Driver profile (collection `drivers`, manager read / admin write only). A person, not a
 * vehicle: deposits/arrears/repair money are stamped with this id so a driver
 * change on one vehicle never mixes two people's balances. Settings-like:
 * kept by Remove-old-data reset, included in Backup.
 */
export interface DriverProfile extends BaseDoc {
  id: string
  name: string
  phone: string
  notes: string
  /** Per-driver deposit target; when set it wins over the vehicle target. */
  securityDepositTargetLkr?: number | null
  /** Modular CRUD Phase 1; absent on old docs = derive from isActive. */
  status?: DriverStatus | null
  isActive: boolean
}

export interface Account {
  id: string
  name: string
  type: AccountType
  /** Main account flag: exactly one account holds all daily rent cash. */
  isMain?: boolean
  /** Modular CRUD Phase 3; absent on old docs = derive from isActive. */
  status?: AccountStatus | null
  isActive: boolean
  /**
   * Phase 5 opening balance: real balance at the START of
   * openingBalanceDate, before that day's records. Both absent/null =
   * not set; the app then shows cash movement only, never a fake balance.
   * Settings data: kept by Remove-old-data reset, included in Backup.
   */
  openingBalanceLkr?: number | null
  openingBalanceDate?: string | null
  /** Soft-delete marker; absent/null = live. List functions filter it out. */
  deletedAt?: Timestamp | null
}

/**
 * Category master data (collection `categories`, manager read / admin write
 * only). Master entity: included in Backup, kept by the Remove-old-data
 * reset. `normalizedName` is the lowercase duplicate-check key (unique per
 * kind). Transactions keep the category name; see Transaction.categoryId.
 */
export interface Category extends BaseDoc {
  id: string
  name: string
  normalizedName: string
  kind: CategoryKind
  /** Expense only: counts as a loan/finance repayment for true profit. */
  isRepaymentCategory: boolean
  status?: CategoryStatus | null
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
  defaultDailyRentLkr?: number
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
  /** Driver who drove this day; absent/null on legacy logs. */
  driverId?: string | null
  accountId: string
  status: LogStatus
  vehicleRentLkr: number
  /**
   * Phase 2 rent settlement. Optional: old/imported logs have neither field
   * and behave as before (received = all cash, pending = nothing paid).
   * rentReceivable is derived: rent - cash received - offset.
   */
  rentCashReceivedLkr?: number | null
  rentOffsetLkr?: number | null
  /** Extra cash received on a later date that settled this day's unpaid rent. */
  settledAmountLkr?: number | null
  settledByDate?: string | null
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
  /** History-safe category NAME. Renaming a category never rewrites this. */
  category: string
  /**
   * Modular CRUD Phase 4: optional stamp of the picked `categories` doc on
   * new/edited records. Absent/null on old rows and free-text categories.
   */
  categoryId?: string | null
  amountLkr: number
  netImpactLkr: number
  /**
   * Phase 7 true profit: for a loan/finance repayment expense, how the amount
   * splits into repaying borrowed money (principal) and the business cost
   * (interest). Both null/absent when unknown — never guessed. Existing and
   * imported records simply have neither field.
   */
  principalLkr?: number | null
  interestLkr?: number | null
  /**
   * Phase 8: the loan this repayment belongs to, if any. A linked expense
   * counts as a repayment for true profit whatever its category.
   */
  loanId?: string | null
  /** Actual business-cash effect; absent on old rows (= netImpactLkr). */
  cashImpactLkr?: number | null
  /** Part of an expense paid from the driver's own money (owed back). */
  driverPaidLkr?: number | null
  /** Part paid directly by a lender; always paired with fundedByLoanId. */
  loanFundedLkr?: number | null
  fundedByLoanId?: string | null
  /** Driver who paid part of this expense (or rent driver on linked income). */
  driverId?: string | null
  /** Vehicle a driver-paid expense belongs to, when known. */
  vehicleId?: string | null
  notes: string
  proofUrl: string | null
  proofStoragePath: string | null
  includeInAccountsLedger: boolean
  linkedVehicleLogId: string | null
  source: RecordSource
  importRef: ImportRef | null
  lastImportedAt?: Timestamp | null
}

/**
 * Phase 8 loan (collection `loans`, manager read / admin write only). How much is still
 * owed is always calculated from linked repayment transactions, never stored.
 */
export type LoanRepaymentType = 'fixed' | 'flexible' | 'one_time'
export type LoanInterestType = 'none' | 'per_payment'

export interface Loan extends BaseDoc {
  id: string
  name: string
  lender: string
  amountBorrowedLkr: number
  startDate: string
  /** Phase 4: absent on old loans = fixed installment loan. */
  repaymentType?: LoanRepaymentType | null
  /** Phase 4: absent on old loans = interest handling unknown. */
  interestType?: LoanInterestType | null
  /** Fixed loans only; null for flexible / one-time loans. */
  monthlyInstallmentLkr: number | null
  /** Day of month the installment is due, 1-31 (short months clamp). */
  dueDayOfMonth: number | null
  termMonths: number | null
  /** Principal already repaid before using the app. */
  paidBeforeAppLkr: number
  /** Expense category prefilled when paying an installment. */
  category: string
  notes: string
  isActive: boolean
}

export type DriverAccountEntryKind =
  | 'deposit_received'
  | 'deposit_returned'
  | 'deposit_applied'
  | 'cash_settlement'
  | 'opening_owed_to_driver'
  | 'opening_driver_owes'
  | 'opening_deposit_held'
  | 'adjustment_owed_to_driver'
  | 'adjustment_driver_owes'

/**
 * Phase 3 driver-account entry (collection `driverAccountEntries`,
 * manager read / admin write only). Only events not already represented by a log or
 * transaction live here — a driver-paid repair is NEVER duplicated as an
 * entry. Cash is computed from the entry directly (no linked transaction),
 * so profit totals are never touched. Amount is always > 0; the kind
 * carries the direction.
 */
export interface DriverAccountEntry extends BaseDoc {
  id: string
  vehicleId: string
  /** Driver this entry belongs to; absent/null on legacy entries. */
  driverId?: string | null
  kind: DriverAccountEntryKind
  amountLkr: number
  businessDate: string
  /** Required for cash kinds (deposit received/returned, cash settlement). */
  accountId: string | null
  /** Required for deposit_applied: what the deposit was applied against. */
  appliedTo: { kind: 'arrears' | 'damage_expense'; refId: string } | null
  notes: string
}

export type ReminderType =
  | 'insurance'
  | 'revenue_license'
  | 'emission_test'
  | 'service'
  | 'custom'

export type ReminderRepeatUnit = 'days' | 'months' | 'years' | 'km'

/**
 * Phase 9 reminder (collection `reminders`, manager read / admin write only). A reminder
 * is due by date and/or by odometer km (service is usually one or the
 * other). Done on a repeating reminder advances the due date or the due
 * odometer; Done on a one-off sets completedAt. Snoozing stores
 * snoozedUntil (a business date) and hides it until that date.
 * Automatic reminders (loan due, old pending rent, missing yesterday) are
 * derived in src/domain/reminders.ts and never stored.
 */
export interface Reminder extends BaseDoc {
  id: string
  type: ReminderType
  title: string
  vehicleId: string | null
  dueDate: string | null
  dueOdometerKm: number | null
  /** Repeat interval; both null when the reminder does not repeat. */
  repeatEvery: number | null
  repeatUnit: ReminderRepeatUnit | null
  remindDaysBefore: number
  remindKmBefore: number
  notes: string
  snoozedUntil: string | null
  lastCompletedDate: string | null
  completedAt: Timestamp | null
}

/**
 * Phase 10 Check-my-data state (collection `dataChecks`, admin/manager
 * only). Two kinds, both with deterministic ids so re-marking is idempotent:
 * - `warning`: the owner marked a warning "This is correct"
 *   (id `w_<warningId>`, warningId is the stable id from
 *   src/domain/dataChecks.ts). Undoing soft-deletes the doc.
 * - `month`: the owner compared a month with the sheet and marked it
 *   "Checked" (id `month_YYYY-MM`), keeping the sheet totals typed and the
 *   app totals at that moment, so later changes can be spotted.
 * Nothing here ever fixes or deletes a business record.
 */
export interface DataCheck extends BaseDoc {
  id: string
  kind: 'warning' | 'month'
  warningId: string | null
  month: string | null
  sheetIncomeLkr: number | null
  sheetExpensesLkr: number | null
  appIncomeLkr: number | null
  appExpensesLkr: number | null
  /** Business date the month was marked checked. */
  checkedDate: string | null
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

/**
 * Expense categories that count as loan/finance repayments for true profit
 * (Phase 7) until the owner edits the list in Settings → Categories. The
 * edited list is stored at settings/repaymentCategories.
 */
export const DEFAULT_REPAYMENT_CATEGORIES = ['Finance Lolc', 'Loan (BOC)'] as const

/** Stored shape of settings/repaymentCategories. */
export interface RepaymentCategoriesSetting {
  categories: string[]
  updatedAt: Timestamp | null
  updatedBy: string
}

export const LOG_STATUSES: LogStatus[] = ['received', 'pending', 'repair_day', 'leave']

export const LEDGER_START_DATE = '2026-11-24'
