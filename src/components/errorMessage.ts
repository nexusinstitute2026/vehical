import type { MessageKey } from '@/lib/i18n'
import { toAppError } from '@/lib/errors'

/**
 * Maps any thrown value to the translated message for its `AppError.code`.
 * Screens can override the fallback when they have a more specific message.
 */
export function errorMessageKey(reason: unknown, fallback: MessageKey = 'error.unknown'): MessageKey {
  const code = toAppError(reason).code
  switch (code) {
    case 'permission':
      return 'error.permission'
    case 'network':
      return 'error.network'
    case 'duplicate_log':
      return 'error.duplicateLog'
    case 'not_found':
      return 'error.notFound'
    case 'invalid':
      return 'error.invalid'
    case 'odometer_lower':
      return 'entry.odometerLower'
    case 'odometer_missing_previous':
      return 'entry.odometerMissingPrev'
    case 'odometer_invalid':
      return 'entry.odometerInvalid'
    case 'implausible_distance':
      return 'entry.implausible'
    case 'linked_transaction':
      return 'error.linkedTransaction'
    case 'offset_exceeds_owed':
      return 'entry.offsetExceedsOwed'
    case 'settlement_exceeds_owed':
      return 'driverAccount.settlementExceedsOwed'
    case 'deposit_exceeds_held':
      return 'driverAccount.depositExceedsHeld'
    case 'driver_already_assigned':
      return 'settings.driverAlreadyAssigned'
    case 'driver_assigned':
      return 'drivers.assignedError'
    case 'driver_has_history':
      return 'drivers.hasHistoryError'
    case 'driver_not_active':
      return 'drivers.notActiveError'
    case 'vehicle_has_history':
      return 'vehicles.hasHistoryError'
    case 'account_has_history':
      return 'moneyAccounts.hasHistoryError'
    case 'category_duplicate':
      return 'categories.duplicateError'
    case 'category_in_use':
      return 'categories.inUseError'
    case 'already_exists':
      return 'error.alreadyExists'
    case 'last_admin':
      return 'settings.lastAdminError'
    case 'self_change':
      return 'settings.selfChangeError'
    case 'driver_vehicle_required':
      return 'settings.driverVehicleRequiredError'
    default:
      return fallback
  }
}
