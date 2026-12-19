import { describe, expect, it } from 'vitest'
import { driverAccountSummary, driverOwed } from '@/domain/driverAccount'
import { cashEffect, summarizeLedger, trueProfit } from '@/domain/ledger'
import { transactionInputSchema } from '@/domain/schemas'
import type { Transaction } from '@/types/models'

function txn(partial: Partial<Transaction> & Pick<Transaction, 'amountLkr' | 'type'>): Transaction {
  return {
    id: 't',
    businessDate: '2026-12-19',
    accountId: 'KE0595',
    category: partial.type === 'income' ? 'KE0595 Income' : 'Maintenance',
    netImpactLkr: partial.type === 'income' ? partial.amountLkr : -partial.amountLkr,
    notes: '',
    proofUrl: null,
    proofStoragePath: null,
    includeInAccountsLedger: true,
    linkedVehicleLogId: null,
    source: 'app',
    importRef: null,
    createdAt: null,
    updatedAt: null,
    createdBy: 'admin',
    deletedAt: null,
    ...partial,
  }
}

const accounts = [{ id: 'KE0595', type: 'vehicle' as const }]

describe('Phase 1 driver-paid repair', () => {
  it('expense 10,000, cash change 0, owed to driver 10,000', () => {
    const repair = txn({
      amountLkr: 10_000,
      type: 'expense',
      cashImpactLkr: 0,
      driverPaidLkr: 10_000,
    })
    expect(cashEffect(repair)).toBe(0)
    expect(summarizeLedger([repair])).toEqual({ income: 0, expenses: 10_000, net: -10_000, count: 1 })
    const profit = trueProfit(accounts, [repair])
    expect(profit.runningExpenses).toBe(10_000)
    expect(profit.cashOut).toBe(0)
    expect(profit.cashLeft).toBe(0)
    expect(driverOwed({ transactions: [repair] })).toBe(10_000)
  })

  it('pure maths: 6,000 rent offset reduces owed 10,000 to 4,000 (Phase 2 input)', () => {
    const repair = txn({ amountLkr: 10_000, type: 'expense', cashImpactLkr: 0, driverPaidLkr: 10_000 })
    expect(driverOwed({ transactions: [repair], logs: [{ rentOffsetLkr: 6_000 }] })).toBe(4_000)
  })

  it('split funding: driver 10,000 + loan-funded 70,000 = 80,000, cash 0', () => {
    const repair = txn({
      amountLkr: 80_000,
      type: 'expense',
      cashImpactLkr: 0,
      driverPaidLkr: 10_000,
      loanFundedLkr: 70_000,
      fundedByLoanId: 'loan1',
    })
    expect(cashEffect(repair)).toBe(0)
    expect(driverOwed({ transactions: [repair] })).toBe(10_000)
    const profit = trueProfit(accounts, [repair])
    expect(profit.runningExpenses).toBe(80_000)
    expect(profit.repayments).toBe(0)
    expect(profit.cashLeft).toBe(0)
  })

  it('old rows without new fields behave exactly as before', () => {
    const old = txn({ amountLkr: 5_000, type: 'expense' })
    expect(cashEffect(old)).toBe(-5_000)
    expect(driverOwed({ transactions: [old] })).toBe(0)
  })

  it('deposit is separate from owed; net includes it', () => {
    const summary = driverAccountSummary({
      transactions: [txn({ amountLkr: 10_000, type: 'expense', cashImpactLkr: 0, driverPaidLkr: 10_000 })],
      entries: [{ kind: 'deposit_received', amountLkr: 10_000 }],
    })
    expect(summary.depositHeld).toBe(10_000)
    expect(summary.owedToDriver).toBe(10_000)
    expect(summary.netWithDeposit).toBe(20_000)
  })
})

describe('Phase 1 funding schema', () => {
  const base = {
    businessDate: '2026-12-19',
    accountId: 'KE0595',
    category: 'Maintenance',
    notes: '',
    proofUrl: null,
    proofStoragePath: null,
    includeInAccountsLedger: true,
  }
  it('accepts driver 10,000 + loan-funded 70,000 = 80,000 with cash 0', () => {
    const parsed = transactionInputSchema.safeParse({
      ...base,
      type: 'expense',
      amountLkr: 80_000,
      cashImpactLkr: 0,
      driverPaidLkr: 10_000,
      loanFundedLkr: 70_000,
      fundedByLoanId: 'loan1',
    })
    expect(parsed.success).toBe(true)
  })
  it('rejects loanFunded without fundedByLoanId and splits that do not add up', () => {
    expect(
      transactionInputSchema.safeParse({
        ...base, type: 'expense', amountLkr: 80_000, cashImpactLkr: -10_000,
        driverPaidLkr: 0, loanFundedLkr: 70_000, fundedByLoanId: null,
      }).success,
    ).toBe(false)
    expect(
      transactionInputSchema.safeParse({
        ...base, type: 'expense', amountLkr: 10_000, cashImpactLkr: 0, driverPaidLkr: 5_000,
      }).success,
    ).toBe(false)
  })
  it('allows income with loanId (loan proceeds), rejects income funding split', () => {
    expect(
      transactionInputSchema.safeParse({
        ...base, type: 'income', category: 'Other Income', amountLkr: 70_000,
        loanId: 'loan1', cashImpactLkr: 70_000,
      }).success,
    ).toBe(true)
    expect(
      transactionInputSchema.safeParse({
        ...base, type: 'income', category: 'Other Income', amountLkr: 70_000,
        cashImpactLkr: 70_000, driverPaidLkr: 70_000,
      }).success,
    ).toBe(false)
  })
})
