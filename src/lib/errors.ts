import { FirebaseError } from 'firebase/app'

export type AppErrorCode =
  | 'permission'
  | 'network'
  | 'duplicate_log'
  | 'not_found'
  | 'invalid'
  | 'odometer_lower'
  | 'odometer_missing_previous'
  | 'odometer_invalid'
  | 'implausible_distance'
  | 'linked_transaction'
  | 'offset_exceeds_owed'
  | 'settlement_exceeds_owed'
  | 'deposit_exceeds_held'
  | 'driver_already_assigned'
  | 'driver_assigned'
  | 'driver_has_history'
  | 'driver_not_active'
  | 'vehicle_has_history'
  | 'account_has_history'
  | 'category_duplicate'
  | 'category_in_use'
  | 'already_exists'
  | 'last_admin'
  | 'self_change'
  | 'driver_vehicle_required'
  | 'unknown'

export class AppError extends Error {
  readonly code: AppErrorCode
  readonly details?: Record<string, unknown>

  constructor(code: AppErrorCode, message?: string, details?: Record<string, unknown>) {
    super(message ?? code)
    this.name = 'AppError'
    this.code = code
    this.details = details
  }
}

export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error
  if (error instanceof FirebaseError) {
    if (error.code === 'permission-denied') {
      return new AppError('permission', error.message)
    }
    if (error.code === 'unavailable' || error.code === 'deadline-exceeded') {
      return new AppError('network', error.message)
    }
    if (error.code === 'not-found') {
      return new AppError('not_found', error.message)
    }
    return new AppError('unknown', error.message, { firebaseCode: error.code })
  }
  if (error instanceof Error) return new AppError('unknown', error.message)
  return new AppError('unknown', String(error))
}
