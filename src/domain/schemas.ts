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

export const transactionInputSchema = z.object({
  businessDate,
  accountId: z.string().min(1),
  type: z.enum(['income', 'expense']),
  category: z.string().trim().min(1).max(80),
  amountLkr: z.number().positive().max(100_000_000),
  notes: z.string().max(2000),
  proofUrl: optionalUrl.nullable(),
  proofStoragePath: z.string().nullable(),
  includeInAccountsLedger: z.boolean(),
})

export type TransactionInput = z.infer<typeof transactionInputSchema>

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
