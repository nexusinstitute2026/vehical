import { describe, expect, it } from 'vitest'
import { normalizeAccountId, normalizeCategory, normalizePlate } from '@/domain/normalize'
import {
  fieldErrors,
  loanInputSchema,
  parseNumberInput,
  transactionInputSchema,
  vehicleLogInputSchema,
} from '@/domain/schemas'
import { transactionsToCsv, vehicleLogsToCsv } from '@/features/settings/backup'
import {
  BUSINESS_TZ,
  excelSerialToBusinessDate,
  isBusinessDate,
  parseSheetDate,
  todayBusinessDate,
} from '@/lib/dates'
import type { Transaction, VehicleLog } from '@/types/models'

describe('dates (Asia/Colombo + sheet date parsing)', () => {
  it('computes todayBusinessDate in Asia/Colombo (+05:30), never UTC', () => {
    expect(BUSINESS_TZ).toBe('Asia/Colombo')
    // 2026-11-24T20:00:00Z is 2026-11-25 01:30:00 in Asia/Colombo
    expect(todayBusinessDate(new Date('2026-11-24T20:00:00Z'))).toBe('2026-11-25')
    // 2026-11-24T18:00:00Z is 2026-11-24 23:30:00 in Asia/Colombo
    expect(todayBusinessDate(new Date('2026-11-24T18:00:00Z'))).toBe('2026-11-24')
  })

  it('validates real calendar dates only', () => {
    expect(isBusinessDate('2026-11-24')).toBe(true)
    expect(isBusinessDate('2026-02-30')).toBe(false)
    expect(isBusinessDate('2026-13-01')).toBe(false)
    expect(isBusinessDate('24-11-2026')).toBe(false)
  })

  it('parses Excel serials, ISO timestamps (Colombo TZ), DMY timestamps, and rejects invalid dates', () => {
    expect(excelSerialToBusinessDate(46350.96736)).toBe('2026-11-24')
    expect(parseSheetDate(46350.96736)).toBe('2026-11-24')
    expect(parseSheetDate('2026-11-25 23:13:00')).toBe('2026-11-25')
    expect(parseSheetDate('24/11/2026 19:05:00')).toBe('2026-11-24')
    expect(parseSheetDate('2026-11-24T00:00:00+05:30')).toBe('2026-11-24')
    expect(parseSheetDate('2026-11-23T18:30:00Z')).toBe('2026-11-24')
    expect(parseSheetDate(new Date('2026-11-23T18:30:00Z'))).toBe('2026-11-24')
    expect(parseSheetDate('2026-02-30T00:00:00Z')).toBeNull()
    expect(parseSheetDate('#REF!')).toBeNull()
    expect(parseSheetDate('')).toBeNull()
  })
})

describe('normalize helpers', () => {
  it('fixes legacy category typos and collapses whitespace', () => {
    expect(normalizeCategory('Maintance')).toBe('Maintenance')
    expect(normalizeCategory('maintanance')).toBe('Maintenance')
    expect(normalizeCategory('  fual   cost ')).toBe('Fuel Cost')
    expect(normalizeCategory('Other Expence')).toBe('Other Expense')
    expect(normalizeCategory('Custom  Bucket')).toBe('Custom Bucket')
  })

  it('normalizes account IDs and vehicle plates', () => {
    expect(normalizeAccountId('ke 0595')).toBe('KE0595')
    expect(normalizeAccountId('Vehicle Rent')).toBe('KE0595')
    expect(normalizeAccountId('investment')).toBe('INVESTMENTS')
    expect(normalizeAccountId('  petty  cash ')).toBe('PETTYCASH')
    expect(normalizePlate(' ke 0595 ')).toBe('KE0595')
  })
})

describe('Zod schemas & parseNumberInput', () => {
  it('requires a note when manualDayKm is provided', () => {
    const missingNote = vehicleLogInputSchema.safeParse({
      businessDate: '2026-11-24',
      vehicleId: 'KE0595',
      accountId: 'KE0595',
      status: 'received',
      vehicleRentLkr: 6000,
      odometerReading: null,
      manualDayKm: 150,
      notes: '   ',
      proofUrl: '',
      proofStoragePath: null,
      includeInAccountsLedger: true,
    })
    expect(missingNote.success).toBe(false)
    if (!missingNote.success) {
      expect(fieldErrors(missingNote.error).notes).toMatch(/note is required/i)
    }

    const valid = vehicleLogInputSchema.safeParse({
      businessDate: '2026-11-24',
      vehicleId: 'KE0595',
      accountId: 'KE0595',
      status: 'received',
      vehicleRentLkr: 6000,
      odometerReading: null,
      manualDayKm: 150,
      notes: 'Odometer cable broken',
      proofUrl: '',
      proofStoragePath: null,
      includeInAccountsLedger: true,
    })
    expect(valid.success).toBe(true)
    if (valid.success) expect(valid.data.proofUrl).toBeNull()
  })

  it('validates transaction input and parseNumberInput', () => {
    const bad = transactionInputSchema.safeParse({
      businessDate: '2026-11-24',
      accountId: 'KE0595',
      type: 'expense',
      category: '  ',
      amountLkr: 0,
      notes: '',
      proofUrl: 'ftp://invalid',
      proofStoragePath: null,
      includeInAccountsLedger: true,
    })
    expect(bad.success).toBe(false)

    // Phase 7 repayment split: principal + interest must equal the amount,
    // interest within 0..amount, and income never carries a split.
    const repayment = {
      businessDate: '2026-11-24',
      accountId: 'KE0595',
      type: 'expense' as const,
      category: 'Finance Lolc',
      amountLkr: 45_000,
      notes: '',
      proofUrl: null,
      proofStoragePath: null,
      includeInAccountsLedger: true,
    }
    expect(
      transactionInputSchema.safeParse({ ...repayment, principalLkr: 35_000, interestLkr: 10_000 })
        .success,
    ).toBe(true)
    expect(
      transactionInputSchema.safeParse({ ...repayment, principalLkr: null, interestLkr: null })
        .success,
    ).toBe(true)
    expect(
      transactionInputSchema.safeParse({ ...repayment, principalLkr: 30_000, interestLkr: 10_000 })
        .success,
    ).toBe(false)
    expect(
      transactionInputSchema.safeParse({ ...repayment, principalLkr: -5_000, interestLkr: 50_000 })
        .success,
    ).toBe(false)
    expect(
      transactionInputSchema.safeParse({
        ...repayment,
        type: 'income',
        principalLkr: 35_000,
        interestLkr: 10_000,
      }).success,
    ).toBe(false)

    // Expense loanId = repayment; income loanId = loan proceeds (Borrowed).
    expect(
      transactionInputSchema.safeParse({
        ...repayment,
        principalLkr: 35_000,
        interestLkr: 10_000,
        loanId: 'loan-1',
      }).success,
    ).toBe(true)
    expect(
      transactionInputSchema.safeParse({ ...repayment, type: 'income', loanId: 'loan-1' })
        .success,
    ).toBe(true)

    expect(parseNumberInput('LKR 12,500.50')).toBe(12500.5)
    expect(parseNumberInput('')).toBeNull()
    expect(parseNumberInput('-')).toBeNull()
    expect(parseNumberInput('abc')).toBeNull()
  })
})

describe('loan input schema (Phase 8)', () => {
  const validLoan = {
    name: 'Vehicle finance',
    lender: 'LOLC',
    amountBorrowedLkr: 1_000_000,
    startDate: '2026-01-15',
    repaymentType: 'fixed',
    interestType: 'per_payment',
    monthlyInstallmentLkr: 45_000,
    dueDayOfMonth: 15,
    termMonths: 36,
    paidBeforeAppLkr: 100_000,
    category: 'Finance Lolc',
    notes: '',
    isActive: true,
  }

  it('accepts a complete loan and rejects invalid fields', () => {
    expect(loanInputSchema.safeParse(validLoan).success).toBe(true)
    expect(loanInputSchema.safeParse({ ...validLoan, name: '  ' }).success).toBe(false)
    expect(loanInputSchema.safeParse({ ...validLoan, amountBorrowedLkr: 0 }).success).toBe(false)
    expect(loanInputSchema.safeParse({ ...validLoan, dueDayOfMonth: 32 }).success).toBe(false)
    expect(loanInputSchema.safeParse({ ...validLoan, dueDayOfMonth: 15.5 }).success).toBe(false)
    expect(loanInputSchema.safeParse({ ...validLoan, termMonths: 0 }).success).toBe(false)
    expect(
      loanInputSchema.safeParse({ ...validLoan, paidBeforeAppLkr: 1_000_001 }).success,
    ).toBe(false)
    // Phase 4: flexible / one-time loans carry null installment fields.
    const flexible = {
      ...validLoan,
      repaymentType: 'flexible',
      interestType: 'none',
      monthlyInstallmentLkr: null,
      dueDayOfMonth: null,
      termMonths: null,
    }
    expect(loanInputSchema.safeParse(flexible).success).toBe(true)
    expect(
      loanInputSchema.safeParse({ ...flexible, repaymentType: 'one_time' }).success,
    ).toBe(true)
    expect(
      loanInputSchema.safeParse({ ...flexible, monthlyInstallmentLkr: 5000 }).success,
    ).toBe(false)
    expect(loanInputSchema.safeParse({ ...validLoan, dueDayOfMonth: null }).success).toBe(false)
    expect(loanInputSchema.safeParse({ ...validLoan, startDate: '15/01/2026' }).success).toBe(
      false,
    )
  })
})

describe('backup CSV export helpers', () => {
  it('emits UTF-8 BOM, CRLF lines, raw numbers, and RFC-4180 quoting', () => {
    const txns: Transaction[] = [
      {
        id: 't1',
        businessDate: '2026-11-25',
        accountId: 'KE0595',
        type: 'income',
        category: 'KE0595 Income',
        amountLkr: 5500,
        netImpactLkr: 5500,
        includeInAccountsLedger: true,
        linkedVehicleLogId: 'l1',
        notes: 'Line 1, "quoted"\nLine 2',
        proofUrl: null,
        proofStoragePath: null,
        source: 'import',
        importRef: null,
        createdAt: null,
        updatedAt: null,
        createdBy: 'admin',
        deletedAt: null,
      },
    ]
    const txnCsv = transactionsToCsv(txns)
    expect(txnCsv.startsWith('\uFEFFid,businessDate,accountId')).toBe(true)
    expect(txnCsv).toContain('\r\n')
    // principalLkr/interestLkr columns are empty for a non-repayment row.
    expect(txnCsv).toContain('principalLkr,interestLkr,loanId')
    expect(txnCsv).toContain(',5500,5500,,,,true,l1,"Line 1, ""quoted""\nLine 2",,import,,,,')
    expect(txnCsv).toContain('cashImpactLkr,driverPaidLkr,loanFundedLkr,fundedByLoanId')

    const logs: VehicleLog[] = [
      {
        id: 'l1',
        businessDate: '2026-11-24',
        vehicleId: 'KE0595',
        accountId: 'KE0595',
        status: 'received',
        vehicleRentLkr: 6000,
        odometerReading: null,
        previousOdometerReading: null,
        dayKm: 301,
        dayKmSource: 'manual',
        petrolSpendLiters: 20.07,
        driverGrossIncomeLkr: 18060,
        fuelCostLkr: 8307.6,
        driverNetRemainLkr: 3752.4,
        rateSnapshot: { fuelEfficiencyKmPerLiter: 15, driverRatePerKmLkr: 60, fuelPricePerLiterLkr: 414 },
        notes: 'All good',
        proofUrl: null,
        proofStoragePath: null,
        includeInAccountsLedger: true,
        linkedTransactionId: 'l1_tx',
        source: 'import',
        importRef: null,
        createdAt: null,
        updatedAt: null,
        createdBy: 'admin',
        deletedAt: null,
      },
    ]
    const logCsv = vehicleLogsToCsv(logs)
    expect(logCsv.startsWith('\uFEFFid,businessDate,vehicleId')).toBe(true)
    expect(logCsv).toContain(',6000,,,301,manual,20.07,18060,8307.6,3752.4,true,All good,,import')
  })
})
