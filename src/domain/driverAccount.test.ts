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

describe('Phase 2 rent settlement', () => {
  const repair = () =>
    txn({ amountLkr: 10_000, type: 'expense', cashImpactLkr: 0, driverPaidLkr: 10_000 })

  it('repair 10,000 driver-paid + rent 6,000 offset: profit -4,000, cash 0, owed 4,000', () => {
    const rentTxn = txn({
      amountLkr: 6_000,
      type: 'income',
      cashImpactLkr: 0,
      linkedVehicleLogId: 'log1',
    })
    const log = {
      id: 'log1',
      status: 'received' as const,
      vehicleRentLkr: 6_000,
      rentCashReceivedLkr: 0,
      rentOffsetLkr: 6_000,
    }
    const profit = trueProfit(accounts, [repair(), rentTxn])
    expect(profit.earned).toBe(6_000)
    expect(profit.runningExpenses).toBe(10_000)
    expect(profit.businessProfit).toBe(-4_000)
    expect(profit.cashLeft).toBe(0)
    const summary = driverAccountSummary({ transactions: [repair()], logs: [log] })
    expect(summary.payableOwed).toBe(4_000)
    expect(summary.owedToDriver).toBe(4_000)
    expect(summary.rentReceivableTotal).toBe(0)
  })

  it('pending rent 6,000: income +6,000, cash 0, driver owes 6,000; later cash does not double-count income', () => {
    const pendingTxn = txn({
      amountLkr: 6_000,
      type: 'income',
      cashImpactLkr: 0,
      linkedVehicleLogId: 'log1',
    })
    const pendingLog = {
      id: 'log1',
      status: 'pending' as const,
      vehicleRentLkr: 6_000,
      rentCashReceivedLkr: 0,
      rentOffsetLkr: 0,
    }
    let profit = trueProfit(accounts, [pendingTxn])
    expect(profit.earned).toBe(6_000)
    expect(profit.cashLeft).toBe(0)
    expect(driverAccountSummary({ logs: [pendingLog] }).driverOwesBusiness).toBe(6_000)

    // Later the cash arrives: same income transaction, cashImpact becomes
    // 6,000 and the log settlement updates — income is unchanged.
    const receivedTxn = { ...pendingTxn, cashImpactLkr: 6_000 }
    const receivedLog = { ...pendingLog, status: 'received' as const, rentCashReceivedLkr: 6_000 }
    profit = trueProfit(accounts, [receivedTxn])
    expect(profit.earned).toBe(6_000)
    expect(profit.cashLeft).toBe(6_000)
    expect(driverAccountSummary({ logs: [receivedLog] }).driverOwesBusiness).toBe(0)
  })

  it('offset ceiling is payable owed: unpaid rent and deposit do not count', () => {
    const summary = driverAccountSummary({
      transactions: [repair()],
      logs: [{ id: 'log1', status: 'pending', vehicleRentLkr: 6_000 }],
      entries: [{ kind: 'deposit_received', amountLkr: 10_000 }],
    })
    expect(summary.payableOwed).toBe(10_000)
    expect(summary.owedToDriver).toBe(4_000)
    expect(summary.depositHeld).toBe(10_000)
    // An offset of the full 6,000 pending rent is within the ceiling.
    expect(6_000).toBeLessThanOrEqual(summary.payableOwed)
  })

  it('resolveRentSettlement defaults and preservation', async () => {
    const { resolveRentSettlement, rentReceivable } = await import('@/domain/driverAccount')
    expect(resolveRentSettlement({ rentLkr: 6_000, status: 'received' })).toEqual({
      rentCashReceivedLkr: 6_000,
      rentOffsetLkr: 0,
      rentReceivableLkr: 0,
    })
    expect(resolveRentSettlement({ rentLkr: 6_000, status: 'pending' })).toEqual({
      rentCashReceivedLkr: 0,
      rentOffsetLkr: 0,
      rentReceivableLkr: 6_000,
    })
    // Driver edit (no settlement input) preserves a manager offset.
    expect(
      resolveRentSettlement({
        rentLkr: 6_000,
        status: 'received',
        existing: { vehicleRentLkr: 6_000, rentCashReceivedLkr: 0, rentOffsetLkr: 6_000 },
      }),
    ).toEqual({ rentCashReceivedLkr: 0, rentOffsetLkr: 6_000, rentReceivableLkr: 0 })
    // Partial split.
    expect(
      resolveRentSettlement({
        rentLkr: 6_000,
        status: 'pending',
        rentCashReceivedLkr: 2_000,
        rentOffsetLkr: 3_000,
      }).rentReceivableLkr,
    ).toBe(1_000)
    // Old rows: pending = receivable, received = none, repair day = none.
    expect(rentReceivable({ status: 'pending', vehicleRentLkr: 6_000 })).toBe(6_000)
    expect(rentReceivable({ status: 'received', vehicleRentLkr: 6_000 })).toBe(0)
    expect(rentReceivable({ status: 'repair_day', vehicleRentLkr: 6_000 })).toBe(0)
  })

  it('soft-deleted repair/log recalculates owed', () => {
    const deletedRepair = { ...repair(), deletedAt: new Date() }
    expect(driverOwed({ transactions: [deletedRepair] })).toBe(0)
    const log = {
      id: 'log1',
      status: 'received' as const,
      vehicleRentLkr: 6_000,
      rentCashReceivedLkr: 0,
      rentOffsetLkr: 6_000,
      deletedAt: new Date(),
    }
    expect(driverOwed({ transactions: [repair()], logs: [log] })).toBe(10_000)
  })
})
