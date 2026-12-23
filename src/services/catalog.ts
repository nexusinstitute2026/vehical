/**
 * Catalog barrel: master-entity services, re-exported so existing imports
 * keep working.
 * - Modular CRUD Phase 2: vehicles live in services/vehicles.ts.
 * - Modular CRUD Phase 3: money accounts live in services/accounts.ts.
 * Create never silently overwrites an existing id, every write is audited,
 * and list/watch filter soft-deleted rows client-side (see each service).
 */
export {
  createVehicle,
  driverAlreadyAssigned,
  getVehicle,
  listVehicles,
  removeVehicle,
  setVehicleActive,
  setVehicleStatus,
  updateVehicle,
  updateVehicleDriver,
  updateVehicleDriverPhone,
  vehicleReferences,
  watchVehicles,
  type VehicleWriteInput,
} from '@/services/vehicles'

export {
  accountReferences,
  countAccountTransactions,
  createAccount,
  getAccount,
  listAccounts,
  removeAccount,
  setAccountActive,
  setAccountStatus,
  updateAccount,
  updateAccountOpeningBalance,
  setMainAccount,
  previewMoveAccountRecords,
  moveAccountRecords,
  watchAccounts,
  type MoveAccountPreview,
} from '@/services/accounts'
