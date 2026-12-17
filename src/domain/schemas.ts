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
    accountId: z.string().min(1),
    status: z.enum(['received', 'pending', 'repair_day', 'leave']),
    vehicleRentLkr: z.number().min(0).max(10_000_000),
    odometerReading: z.number().min(0).max(10_000_000).nullable(),
    manualDayKm: z.number().min(0).max(10_000).nullable(),
    notes: z.string().max(2000),
    proofUrl: optionalUrl.nullable(),
    proofStoragePath: z.string().nullable(),
    includeInAccountsLedger: z.boolean(),
  })
  .superRefine((value, ctx) => {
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
    amountLkr: z.number().positive().max(100_000_000),
    /**
     * Phase 7 repayment split. Both null when the interest is unknown or the
     * expense is not a repayment; when set, principal + interest = amount.
     */
    principalLkr: z.number().min(0).max(100_000_000).nullable().optional(),
    interestLkr: z.number().min(0).max(100_000_000).nullable().optional(),
    /** Phase 8: loan this repayment belongs to. */
    loanId: z.string().trim().min(1).max(128).nullable().optional(),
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
    if (value.type !== 'expense' && value.loanId) {
      ctx.addIssue({
        code: 'custom',
        path: ['loanId'],
        message: 'Only an expense repayment can be linked to a loan.',
      })
      return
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
    monthlyInstallmentLkr: z.number().min(0).max(100_000_000),
    dueDayOfMonth: z.number().int().min(1).max(31),
    termMonths: z.number().int().min(1).max(600),
    paidBeforeAppLkr: z.number().min(0).max(100_000_000),
    category: z.string().trim().max(80),
    notes: z.string().max(2000),
    isActive: z.boolean(),
  })
  .superRefine((value, ctx) => {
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
  effectiveFrom: businessDate,
})

export type RatesInput = z.infer<typeof ratesInputSchema>

export const accountInputSchema = z.object({
  id: z
    .string()
    .trim()
    .min(2)
    .max(24)
    .regex(/^[A-Za-z0-9_-]+$/, 'Letters, numbers, dash and underscore only'),
  name: z.string().trim().min(1).max(60),
  type: z.enum(['vehicle', 'loan', 'investment', 'cash']),
})

export type AccountInput = z.infer<typeof accountInputSchema>

export const vehicleInputSchema = z.object({
  plateNumber: z.string().trim().min(2).max(20),
  accountId: z.string().min(1),
  driverName: z.string().trim().max(80),
  // Phase 11 WhatsApp number; light validation only (see normalizeDriverPhone).
  driverPhone: z
    .string()
    .trim()
    .max(20)
    .regex(/^[+0-9\s()-]*$/, 'Digits, spaces and an optional leading + only')
    .optional()
    .default(''),
})

export type VehicleInput = z.infer<typeof vehicleInputSchema>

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
