import { z } from 'zod'

const businessDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')

const optionalUrl = z
  .string()
  .trim()
  .refine((value) => value === '' || /^https?:\/\/\S+$/i.test(value), 'Enter a valid link')
  .transform((value) => (value === '' ? null : value))

export const vehicleLogInputSchema = z
  .object({
    businessDate,
    vehicleId: z.string().min(1),
    driverId: z.string().trim().min(1).max(128).nullable().optional(),
    accountId: z.string().min(1),
    status: z.enum(['received', 'pending', 'repair_day', 'leave']),
    vehicleRentLkr: z.number().min(0).max(10_000_000),
    /** Phase 2 settlement split; absent/null = old defaults by status. */
    rentCashReceivedLkr: z.number().min(0).max(10_000_000).nullable().optional(),
    rentOffsetLkr: z.number().min(0).max(10_000_000).nullable().optional(),
    odometerReading: z.number().min(0).max(10_000_000).nullable(),
    manualDayKm: z.number().min(0).max(10_000).nullable(),
    notes: z.string().max(2000),
    proofUrl: optionalUrl.nullable(),
    proofStoragePath: z.string().nullable(),
    includeInAccountsLedger: z.boolean(),
  })
  .superRefine((value, ctx) => {
    const cash = value.rentCashReceivedLkr ?? 0
    const offset = value.rentOffsetLkr ?? 0
    if (cash + offset > value.vehicleRentLkr + 0.01) {
      ctx.addIssue({
        code: 'custom',
        path: ['rentOffsetLkr'],
        message: 'Cash received + deducted cannot be more than the rent.',
      })
    }
    if (value.manualDayKm !== null && value.notes.trim().length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['notes'],
        message: 'A note is required when the day KM is entered manually.',
      })
    }
  })

export type VehicleLogInput = z.infer<typeof vehicleLogInputSchema>

export const transactionInputSchema = z
  .object({
    businessDate,
    accountId: z.string().min(1),
    type: z.enum(['income', 'expense']),
    category: z.string().trim().min(1).max(80),
    /** Phase 4: optional picked-category stamp; name stays history-safe. */
    categoryId: z.string().trim().min(1).max(128).nullable().optional(),
    amountLkr: z.number().positive().max(100_000_000),
    /**
     * Phase 7 repayment split. Both null when the interest is unknown or the
     * expense is not a repayment; when set, principal + interest = amount.
     */
    principalLkr: z.number().min(0).max(100_000_000).nullable().optional(),
    interestLkr: z.number().min(0).max(100_000_000).nullable().optional(),
    /** Phase 8: loan this repayment belongs to. */
    loanId: z.string().trim().min(1).max(128).nullable().optional(),
    cashImpactLkr: z.number().min(-100_000_000).max(100_000_000).nullable().optional(),
    driverPaidLkr: z.number().min(0).max(100_000_000).nullable().optional(),
    loanFundedLkr: z.number().min(0).max(100_000_000).nullable().optional(),
    fundedByLoanId: z.string().trim().min(1).max(128).nullable().optional(),
    driverId: z.string().trim().min(1).max(128).nullable().optional(),
    vehicleId: z.string().trim().min(1).max(128).nullable().optional(),
    notes: z.string().max(2000),
    proofUrl: optionalUrl.nullable(),
    proofStoragePath: z.string().nullable(),
    includeInAccountsLedger: z.boolean(),
  })
  .superRefine((value, ctx) => {
    const principal = value.principalLkr ?? null
    const interest = value.interestLkr ?? null
    if (value.type !== 'expense' && (principal !== null || interest !== null)) {
      ctx.addIssue({
        code: 'custom',
        path: ['interestLkr'],
        message: 'Only an expense repayment can have principal and interest.',
      })
      return
    }
    // Income with loanId = loan money received (Borrowed, never earned).
    const cash = value.cashImpactLkr ?? null
    const driverPaid = value.driverPaidLkr ?? null
    const loanFunded = value.loanFundedLkr ?? null
    const fundedBy = value.fundedByLoanId ?? null
    if ((loanFunded === null) !== (fundedBy === null)) {
      ctx.addIssue({ code: 'custom', path: ['loanFundedLkr'], message: 'Loan-funded amount and loan must be set together.' })
    }
    if (value.type === 'income') {
      if (driverPaid !== null || loanFunded !== null || fundedBy !== null) {
        ctx.addIssue({ code: 'custom', path: ['driverPaidLkr'], message: 'Funding split is for expenses only.' })
      }
      // Income cash may be partial (Phase 2 rent settled by offset/pending);
      // the unpaid part is a receivable, never negative or above the amount.
      if (cash !== null && (cash < 0 || cash > value.amountLkr + 0.01)) {
        ctx.addIssue({ code: 'custom', path: ['cashImpactLkr'], message: 'Income cash impact must be between 0 and the amount.' })
      }
    } else if (cash !== null || driverPaid !== null || loanFunded !== null || fundedBy !== null) {
      const total = (driverPaid ?? 0) + Math.abs(cash ?? 0) + (loanFunded ?? 0)
      if (cash === null || cash > 0 || Math.abs(total - value.amountLkr) > 0.01) {
        ctx.addIssue({ code: 'custom', path: ['cashImpactLkr'], message: 'Driver paid + business cash + loan funded must equal the amount.' })
      }
    }
    if (value.driverId && !(value.type === 'expense' && (value.driverPaidLkr ?? 0) > 0)) {
      ctx.addIssue({ code: 'custom', path: ['driverId'], message: 'A driver can only be set on an expense the driver paid part of.' })
    }
    if (value.vehicleId && value.type !== 'expense') {
      ctx.addIssue({ code: 'custom', path: ['vehicleId'], message: 'Vehicle is for expenses only.' })
    }
    if (interest !== null && interest > value.amountLkr) {
      ctx.addIssue({
        code: 'custom',
        path: ['interestLkr'],
        message: 'Interest cannot be more than the amount.',
      })
    }
    if (principal !== null && principal > value.amountLkr) {
      ctx.addIssue({
        code: 'custom',
        path: ['principalLkr'],
        message: 'Principal cannot be more than the amount.',
      })
    }
    if (
      principal !== null &&
      interest !== null &&
      Math.abs(principal + interest - value.amountLkr) > 0.01
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['interestLkr'],
        message: 'Principal + interest must equal the amount.',
      })
    }
  })

export type TransactionInput = z.infer<typeof transactionInputSchema>

export const loanInputSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    lender: z.string().trim().max(80),
    amountBorrowedLkr: z.number().positive().max(100_000_000),
    startDate: businessDate,
    repaymentType: z.enum(['fixed', 'flexible', 'one_time']),
    interestType: z.enum(['none', 'per_payment']),
    monthlyInstallmentLkr: z.number().min(0).max(100_000_000).nullable(),
    dueDayOfMonth: z.number().int().min(1).max(31).nullable(),
    termMonths: z.number().int().min(1).max(600).nullable(),
    paidBeforeAppLkr: z.number().min(0).max(100_000_000),
    category: z.string().trim().max(80),
    notes: z.string().max(2000),
    isActive: z.boolean(),
  })
  .superRefine((value, ctx) => {
    if (value.repaymentType === 'fixed') {
      if (value.monthlyInstallmentLkr === null)
        ctx.addIssue({ code: 'custom', path: ['monthlyInstallmentLkr'], message: 'Enter the monthly installment (0 if unknown).' })
      if (value.dueDayOfMonth === null)
        ctx.addIssue({ code: 'custom', path: ['dueDayOfMonth'], message: 'Due day must be 1-31.' })
      if (value.termMonths === null)
        ctx.addIssue({ code: 'custom', path: ['termMonths'], message: 'Enter the number of months.' })
    } else if (
      value.monthlyInstallmentLkr !== null ||
      value.dueDayOfMonth !== null ||
      value.termMonths !== null
    ) {
      ctx.addIssue({ code: 'custom', path: ['repaymentType'], message: 'Flexible and one-time loans have no installment, due day or term.' })
    }
    if (value.paidBeforeAppLkr > value.amountBorrowedLkr) {
      ctx.addIssue({
        code: 'custom',
        path: ['paidBeforeAppLkr'],
        message: 'Already paid cannot be more than the amount borrowed.',
      })
    }
  })

export type LoanInput = z.infer<typeof loanInputSchema>

export const reminderInputSchema = z
  .object({
    type: z.enum(['insurance', 'revenue_license', 'emission_test', 'service', 'custom']),
    title: z.string().trim().min(1).max(120),
    vehicleId: z.string().trim().min(1).max(128).nullable(),
    dueDate: businessDate.nullable(),
    dueOdometerKm: z.number().min(0).max(10_000_000).nullable(),
    repeatEvery: z.number().int().min(1).max(100_000).nullable(),
    repeatUnit: z.enum(['days', 'months', 'years', 'km']).nullable(),
    remindDaysBefore: z.number().int().min(0).max(365),
    remindKmBefore: z.number().int().min(0).max(100_000),
    notes: z.string().max(2000),
  })
  .superRefine((value, ctx) => {
    if (value.dueDate === null && value.dueOdometerKm === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['dueDate'],
        message: 'Enter a due date or a due odometer km.',
      })
    }
    if (value.dueOdometerKm !== null && !value.vehicleId) {
      ctx.addIssue({
        code: 'custom',
        path: ['vehicleId'],
        message: 'Choose the vehicle for an odometer reminder.',
      })
    }
    if ((value.repeatEvery === null) !== (value.repeatUnit === null)) {
      ctx.addIssue({
        code: 'custom',
        path: ['repeatEvery'],
        message: 'Enter both the repeat number and its unit, or neither.',
      })
    }
    if (value.repeatUnit === 'km' && value.dueOdometerKm === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['repeatUnit'],
        message: 'A km repeat needs a due odometer km.',
      })
    }
    if (
      value.repeatUnit !== null &&
      value.repeatUnit !== 'km' &&
      value.dueDate === null
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['repeatUnit'],
        message: 'A date repeat needs a due date.',
      })
    }
  })

export type ReminderInput = z.infer<typeof reminderInputSchema>

export const ratesInputSchema = z.object({
  fuelEfficiencyKmPerLiter: z.number().positive().max(100),
  driverRatePerKmLkr: z.number().positive().max(100_000),
  fuelPricePerLiterLkr: z.number().positive().max(100_000),
  defaultDailyRentLkr: z.number().min(0).max(10_000_000).optional(),
  effectiveFrom: businessDate,
})

export type RatesInput = z.infer<typeof ratesInputSchema>

export const accountInputSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(2)
      .max(24)
      .regex(/^[A-Za-z0-9_-]+$/, 'Letters, numbers, dash and underscore only'),
    name: z.string().trim().min(1).max(60),
    type: z.enum(['vehicle', 'loan', 'investment', 'cash']),
    /** Phase 5: both set or both null. Negative allows an overdraft. */
    openingBalanceLkr: z
      .number()
      .min(-100_000_000)
      .max(100_000_000)
      .nullable()
      .optional(),
    openingBalanceDate: businessDate.nullable().optional(),
    // Modular CRUD Phase 3: status and isActive must agree when both given.
    status: z.enum(['active', 'inactive', 'hidden']).optional(),
    isActive: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    const hasAmount = value.openingBalanceLkr != null
    const hasDate = value.openingBalanceDate != null
    if (hasAmount !== hasDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['openingBalanceDate'],
        message: 'Enter both the opening balance and its date, or leave both empty.',
      })
    }
    if (
      value.status !== undefined &&
      value.isActive !== undefined &&
      value.isActive !== (value.status === 'active')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['status'],
        message: 'Status and active flag must agree',
      })
    }
  })

export type AccountInput = z.infer<typeof accountInputSchema>

export const DRIVER_ENTRY_KINDS = [
  'deposit_received',
  'deposit_returned',
  'deposit_applied',
  'cash_settlement',
  'opening_owed_to_driver',
  'opening_driver_owes',
  'opening_deposit_held',
  'adjustment_owed_to_driver',
  'adjustment_driver_owes',
] as const

export const CASH_DRIVER_ENTRY_KINDS = [
  'deposit_received',
  'deposit_returned',
  'cash_settlement',
] as const

export const driverEntryInputSchema = z
  .object({
    vehicleId: z.string().trim().min(1).max(128),
    driverId: z.string().trim().min(1).max(128).nullable().optional(),
    kind: z.enum(DRIVER_ENTRY_KINDS),
    amountLkr: z.number().positive().max(100_000_000),
    businessDate,
    accountId: z.string().trim().min(1).max(128).nullable().optional(),
    appliedTo: z
      .object({
        kind: z.enum(['arrears', 'damage_expense']),
        refId: z.string().trim().min(1).max(128),
      })
      .nullable()
      .optional(),
    notes: z.string().max(2000),
  })
  .superRefine((value, ctx) => {
    const cashKind = (CASH_DRIVER_ENTRY_KINDS as readonly string[]).includes(value.kind)
    if (cashKind && !value.accountId) {
      ctx.addIssue({
        code: 'custom',
        path: ['accountId'],
        message: 'Choose the account the cash moved through.',
      })
    }
    if (value.kind === 'deposit_applied' && !value.appliedTo) {
      ctx.addIssue({
        code: 'custom',
        path: ['appliedTo'],
        message: 'Choose what the deposit was applied against.',
      })
    }
    if (value.kind !== 'deposit_applied' && value.appliedTo) {
      ctx.addIssue({
        code: 'custom',
        path: ['appliedTo'],
        message: 'Only an applied deposit has an applied-to link.',
      })
    }
  })

export type DriverEntryInput = z.infer<typeof driverEntryInputSchema>

export const driverInputSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    phone: z.string().trim().max(20).regex(/^[+0-9\s()-]*$/, 'Digits, spaces and an optional leading + only').optional().default(''),
    notes: z.string().max(2000).optional().default(''),
    securityDepositTargetLkr: z.number().min(0).max(100_000_000).nullable().optional(),
    // Modular CRUD Phase 1: status and isActive must agree when both given.
    status: z.enum(['active', 'suspended', 'hidden']).optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.status === undefined ||
      value.isActive === undefined ||
      value.isActive === (value.status === 'active'),
    { message: 'Status and active flag must agree', path: ['status'] },
  )

export type DriverProfileInput = z.infer<typeof driverInputSchema>

export const vehicleInputSchema = z
    .object({
    plateNumber: z.string().trim().min(2).max(20),
    accountId: z.string().min(1),
    currentDriverId: z.string().trim().min(1).max(128).nullable().optional(),
    driverName: z.string().trim().max(80),
    // Phase 11 WhatsApp number; light validation only (see normalizeDriverPhone).
    driverPhone: z
    .string()
    .trim()
    .max(20)
    .regex(/^[+0-9\s()-]*$/, 'Digits, spaces and an optional leading + only')
    .optional()
    .default(''),
    securityDepositTargetLkr: z.number().min(0).max(100_000_000).nullable().optional(),
    // Modular CRUD Phase 2: status and isActive must agree when both given.
    status: z.enum(['active', 'inactive', 'hidden']).optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.status === undefined ||
      value.isActive === undefined ||
      value.isActive === (value.status === 'active'),
    { message: 'Status and active flag must agree', path: ['status'] },
  )

export type VehicleInput = z.infer<typeof vehicleInputSchema>

export const categoryInputSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    kind: z.enum(['income', 'expense']),
    isRepaymentCategory: z.boolean().optional().default(false),
    // Modular CRUD Phase 4: status and isActive must agree when both given.
    status: z.enum(['active', 'inactive', 'hidden']).optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.status === undefined ||
      value.isActive === undefined ||
      value.isActive === (value.status === 'active'),
    { message: 'Status and active flag must agree', path: ['status'] },
  )
  .refine((value) => value.kind === 'expense' || !value.isRepaymentCategory, {
    message: 'Only an expense category can be a loan repayment',
    path: ['isRepaymentCategory'],
  })

export type CategoryInput = z.infer<typeof categoryInputSchema>

/** Form inputs are strings; this turns them into a number or null without producing NaN. */
export function parseNumberInput(value: string): number | null {
  const cleaned = value.replace(/[,\s]/g, '').replace(/^LKR/i, '')
  if (cleaned === '' || cleaned === '-' || cleaned === '.') return null
  const parsed = Number(cleaned)
  return Number.isFinite(parsed) ? parsed : null
}

export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {}
  for (const issue of error.issues) {
    const path = issue.path.join('.') || '_form'
    if (!out[path]) out[path] = issue.message
  }
  return out
}
