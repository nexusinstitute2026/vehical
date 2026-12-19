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

describe('Phase 3 driver account entries', () => {
  it('deposit 10,000 of 40,000 target: held, not income, cash +10,000', async () => {
    const { driverEntryCashEffect } = await import('@/domain/driverAccount')
    const entry = {
      id: 'e1',
      vehicleId: 'KE0595',
      kind: 'deposit_received' as const,
      amountLkr: 10_000,
      businessDate: '2026-12-19',
      accountId: 'KE0595',
    }
    const summary = driverAccountSummary({ entries: [entry] })
    expect(summary.depositHeld).toBe(10_000)
    expect(40_000 - summary.depositHeld).toBe(30_000)
    expect(summary.owedToDriver).toBe(0)
    expect(driverEntryCashEffect(entry)).toBe(10_000)
    const profit = trueProfit(accounts, [], undefined, [entry])
    expect(profit.earned).toBe(0)
    expect(profit.cashIn).toBe(10_000)
    expect(profit.cashLeft).toBe(10_000)
    expect(summarizeLedger([])).toEqual({ income: 0, expenses: 0, net: 0, count: 0 })
  })

  it('opening cash 10,000 stays while 4,000 owed; cash settlement 4,000 -> cash 6,000, no expense', () => {
    const repair = txn({
      amountLkr: 10_000,
      type: 'expense',
      cashImpactLkr: 0,
      driverPaidLkr: 10_000,
    })
    const rentTxn = txn({
      amountLkr: 6_000,
      type: 'income',
      cashImpactLkr: 0,
      linkedVehicleLogId: 'log1',
    })
    const log = {
      id: 'log1',
      businessDate: '2026-12-19',
      status: 'received' as const,
      vehicleRentLkr: 6_000,
      rentCashReceivedLkr: 0,
      rentOffsetLkr: 6_000,
    }
    // Opening cash 10,000 modelled as cash already in the account.
    const openingCash = txn({ amountLkr: 10_000, type: 'income', cashImpactLkr: 10_000 })
    let profit = trueProfit(accounts, [openingCash, repair, rentTxn])
    expect(profit.cashLeft).toBe(10_000)
    expect(
      driverAccountSummary({ transactions: [repair], logs: [log] }).payableOwed,
    ).toBe(4_000)

    const settlement = {
      id: 'e2',
      vehicleId: 'KE0595',
      kind: 'cash_settlement' as const,
      amountLkr: 4_000,
      businessDate: '2026-12-20',
      accountId: 'KE0595',
    }
    profit = trueProfit(accounts, [openingCash, repair, rentTxn], undefined, [settlement])
    expect(profit.cashLeft).toBe(6_000)
    expect(profit.runningExpenses).toBe(10_000)
    expect(
      driverAccountSummary({
        transactions: [repair],
        logs: [log],
        entries: [settlement],
      }).payableOwed,
    ).toBe(0)
  })

  it('ceilings: settlement, deposit return/apply, applied ref', async () => {
    const { validateDriverEntry } = await import('@/domain/driverAccount')
    const repair = txn({
      amountLkr: 10_000,
      type: 'expense',
      cashImpactLkr: 0,
      driverPaidLkr: 10_000,
    })
    const deposit = {
      kind: 'deposit_received' as const,
      amountLkr: 10_000,
      accountId: 'KE0595',
    }
    const pendingLog = {
      id: 'log1',
      status: 'pending' as const,
      vehicleRentLkr: 6_000,
      rentCashReceivedLkr: 0,
      rentOffsetLkr: 0,
    }
    const context = { transactions: [repair], logs: [pendingLog], entries: [deposit] }
    expect(
      validateDriverEntry(
        { kind: 'cash_settlement', amountLkr: 10_001, accountId: 'KE0595' },
        context,
      )?.code,
    ).toBe('settlement_exceeds_owed')
    expect(
      validateDriverEntry(
        { kind: 'deposit_returned', amountLkr: 10_001, accountId: 'KE0595' },
        context,
      )?.code,
    ).toBe('deposit_exceeds_held')
    expect(
      validateDriverEntry(
        {
          kind: 'deposit_applied',
          amountLkr: 6_001,
          appliedTo: { kind: 'arrears', refId: 'log1' },
        },
        context,
      )?.code,
    ).toBe('applied_exceeds_ref')
    expect(
      validateDriverEntry(
        {
          kind: 'deposit_applied',
          amountLkr: 6_000,
          appliedTo: { kind: 'arrears', refId: 'log1' },
        },
        context,
      ),
    ).toBeNull()
    expect(
      validateDriverEntry(
        {
          kind: 'deposit_applied',
          amountLkr: 1_000,
          appliedTo: { kind: 'arrears', refId: 'missing' },
        },
        context,
      )?.code,
    ).toBe('applied_ref_missing')
  })

  it('deposit applied to arrears reduces driver owes once; statement balances to net', async () => {
    const { driverStatement } = await import('@/domain/driverAccount')
    const pendingLog = {
      id: 'log1',
      businessDate: '2026-12-18',
      status: 'pending' as const,
      vehicleRentLkr: 6_000,
      rentCashReceivedLkr: 0,
      rentOffsetLkr: 0,
    }
    const entries = [
      {
        id: 'e1',
        kind: 'deposit_received' as const,
        amountLkr: 10_000,
        businessDate: '2026-12-17',
        accountId: 'KE0595',
      },
      {
        id: 'e2',
        kind: 'deposit_applied' as const,
        amountLkr: 6_000,
        businessDate: '2026-12-19',
        appliedTo: { kind: 'arrears' as const, refId: 'log1' },
      },
    ]
    const summary = driverAccountSummary({ logs: [pendingLog], entries })
    expect(summary.depositHeld).toBe(4_000)
    expect(summary.driverOwesBusiness).toBe(0)
    expect(summary.netWithDeposit).toBe(4_000)
    const statement = driverStatement({ logs: [pendingLog], entries })
    expect(statement.at(-1)?.balanceLkr).toBe(summary.netWithDeposit)
  })

  it('edit and soft-delete of entries recalculate; schema enforces account/appliedTo', async () => {
    const { driverEntryInputSchema } = await import('@/domain/schemas')
    const entry = {
      id: 'e1',
      kind: 'opening_owed_to_driver' as const,
      amountLkr: 5_000,
      businessDate: '2026-12-19',
    }
    expect(driverAccountSummary({ entries: [entry] }).payableOwed).toBe(5_000)
    expect(
      driverAccountSummary({ entries: [{ ...entry, amountLkr: 7_000 }] }).payableOwed,
    ).toBe(7_000)
    expect(
      driverAccountSummary({ entries: [{ ...entry, deletedAt: new Date() }] })
        .payableOwed,
    ).toBe(0)

    const base = {
      vehicleId: 'KE0595',
      amountLkr: 1_000,
      businessDate: '2026-12-19',
      notes: '',
    }
    expect(
      driverEntryInputSchema.safeParse({ ...base, kind: 'cash_settlement' }).success,
    ).toBe(false)
    expect(
      driverEntryInputSchema.safeParse({
        ...base,
        kind: 'cash_settlement',
        accountId: 'KE0595',
      }).success,
    ).toBe(true)
    expect(
      driverEntryInputSchema.safeParse({ ...base, kind: 'deposit_applied' }).success,
    ).toBe(false)
    expect(
      driverEntryInputSchema.safeParse({
        ...base,
        kind: 'opening_balance',
        accountId: 'KE0595',
      }).success,
    ).toBe(false)
  })
})

describe('Driver Profiles scoping', () => {
  const entry = (
    partial: Partial<import('@/domain/driverAccount').DriverEntryLike>,
  ): import('@/domain/driverAccount').DriverEntryLike => ({
    id: 'e',
    vehicleId: 'KE0595',
    driverId: null,
    kind: 'deposit_received',
    amountLkr: 0,
    businessDate: '2026-12-19',
    accountId: 'KE0595',
    ...partial,
  })
  const log = (
    partial: Partial<import('@/domain/driverAccount').RentLogLike>,
  ): import('@/domain/driverAccount').RentLogLike => ({
    id: 'l',
    vehicleId: 'KE0595',
    driverId: null,
    businessDate: '2026-12-19',
    status: 'pending',
    vehicleRentLkr: 0,
    rentCashReceivedLkr: 0,
    rentOffsetLkr: 0,
    ...partial,
  })

  it('two drivers on the same vehicle keep deposit, arrears and repair owed separate', async () => {
    const { scopeDriverRecords } = await import('@/domain/driverAccount')
    const records = {
      transactions: [
        txn({ id: 'r1', type: 'expense', amountLkr: 10_000, cashImpactLkr: 0, driverPaidLkr: 10_000, driverId: 'driverA', vehicleId: 'KE0595' }),
        txn({ id: 'r2', type: 'expense', amountLkr: 3_000, cashImpactLkr: 0, driverPaidLkr: 3_000, driverId: 'driverB', vehicleId: 'KE0595' }),
      ],
      logs: [
        log({ id: 'l1', driverId: 'driverA', vehicleRentLkr: 6_000 }),
        log({ id: 'l2', driverId: 'driverB', vehicleRentLkr: 6_000, rentCashReceivedLkr: 6_000, status: 'received' }),
      ],
      entries: [
        entry({ id: 'd1', driverId: 'driverA', amountLkr: 10_000 }),
        entry({ id: 'd2', driverId: 'driverB', amountLkr: 40_000 }),
      ],
    }
    const a = driverAccountSummary(scopeDriverRecords(records, { driverId: 'driverA' }))
    const b = driverAccountSummary(scopeDriverRecords(records, { driverId: 'driverB' }))
    expect(a.depositHeld).toBe(10_000)
    expect(b.depositHeld).toBe(40_000)
    expect(a.payableOwed).toBe(10_000)
    expect(b.payableOwed).toBe(3_000)
    expect(a.rentReceivableTotal).toBe(6_000)
    expect(b.rentReceivableTotal).toBe(0)
    // Offset ceiling is per driver: B cannot deduct A's 10,000.
    expect(b.payableOwed).toBeLessThan(10_000)
  })

  it('driver change keeps the old driver balance separate from the new driver', async () => {
    const { scopeDriverRecords } = await import('@/domain/driverAccount')
    const records = {
      transactions: [
        txn({ id: 'r1', type: 'expense', amountLkr: 8_000, cashImpactLkr: 0, driverPaidLkr: 8_000, driverId: 'oldDriver', vehicleId: 'KE0595' }),
      ],
      logs: [log({ id: 'l1', driverId: 'newDriver', vehicleRentLkr: 6_000 })],
      entries: [
        entry({ id: 'd1', driverId: 'oldDriver', amountLkr: 10_000 }),
        entry({ id: 'd2', driverId: 'newDriver', amountLkr: 40_000 }),
      ],
    }
    const oldSummary = driverAccountSummary(scopeDriverRecords(records, { driverId: 'oldDriver' }))
    const newSummary = driverAccountSummary(scopeDriverRecords(records, { driverId: 'newDriver' }))
    expect(oldSummary.netWithDeposit).toBe(18_000)
    expect(newSummary.netWithDeposit).toBe(34_000)
    expect(oldSummary.rentReceivableTotal).toBe(0)
  })

  it('two vehicles / two drivers keep deposits separate; a driver moving vehicles keeps one balance', async () => {
    const { scopeDriverRecords, effectiveDepositTarget } = await import('@/domain/driverAccount')
    const records = {
      transactions: [],
      logs: [],
      entries: [
        entry({ id: 'd1', driverId: 'driverA', vehicleId: 'KE0595', amountLkr: 10_000 }),
        entry({ id: 'd2', driverId: 'driverA', vehicleId: 'KE9999', amountLkr: 5_000 }),
        entry({ id: 'd3', driverId: 'driverB', vehicleId: 'KE9999', amountLkr: 40_000 }),
      ],
    }
    expect(driverAccountSummary(scopeDriverRecords(records, { driverId: 'driverA' })).depositHeld).toBe(15_000)
    expect(driverAccountSummary(scopeDriverRecords(records, { driverId: 'driverB' })).depositHeld).toBe(40_000)
    // Profile target wins over vehicle target; vehicle is the fallback.
    expect(effectiveDepositTarget({ securityDepositTargetLkr: 50_000 }, { securityDepositTargetLkr: 40_000 })).toBe(50_000)
    expect(effectiveDepositTarget({ securityDepositTargetLkr: null }, { securityDepositTargetLkr: 40_000 })).toBe(40_000)
    expect(effectiveDepositTarget(null, null)).toBeNull()
  })

  it('legacy unassigned records count once in aggregate and in the legacy slice, never in a driver slice', async () => {
    const { scopeDriverRecords, driverStatement } = await import('@/domain/driverAccount')
    const records = {
      transactions: [
        txn({ id: 'r1', type: 'expense', amountLkr: 10_000, cashImpactLkr: 0, driverPaidLkr: 10_000 }),
        txn({ id: 'r2', type: 'expense', amountLkr: 3_000, cashImpactLkr: 0, driverPaidLkr: 3_000, driverId: 'driverA', vehicleId: 'KE0595' }),
      ],
      logs: [log({ id: 'l1', vehicleRentLkr: 6_000 })],
      entries: [
        entry({ id: 'd1', amountLkr: 10_000 }),
        entry({ id: 'd2', driverId: 'driverA', amountLkr: 40_000 }),
      ],
    }
    const aggregate = driverAccountSummary(records)
    expect(aggregate.depositHeld).toBe(50_000)
    expect(aggregate.payableOwed).toBe(13_000)
    const legacy = driverAccountSummary(
      scopeDriverRecords(records, { legacyVehicleId: 'KE0595', legacyVehicleAccountId: 'KE0595' }),
    )
    expect(legacy.depositHeld).toBe(10_000)
    expect(legacy.payableOwed).toBe(10_000)
    expect(legacy.rentReceivableTotal).toBe(6_000)
    const driver = driverAccountSummary(scopeDriverRecords(records, { driverId: 'driverA' }))
    expect(driver.depositHeld).toBe(40_000)
    expect(driver.payableOwed).toBe(3_000)
    expect(legacy.netWithDeposit + driver.netWithDeposit).toBe(aggregate.netWithDeposit)
    // Statement of the legacy slice reconciles with its summary.
    const rows = driverStatement(
      scopeDriverRecords(records, { legacyVehicleId: 'KE0595', legacyVehicleAccountId: 'KE0595' }),
    )
    expect(rows.length).toBeGreaterThan(0)
    expect(rows[rows.length - 1]?.balanceLkr).toBe(legacy.netWithDeposit)
  })
})

describe('driverStatement source links (CRUD Phase 5)', () => {
  it('derived rows point at their source record; manual entries do not', async () => {
    const { driverStatement } = await import('@/domain/driverAccount')
    const rows = driverStatement({
      logs: [{ id: 'log9', businessDate: '2026-12-18', status: 'pending', vehicleRentLkr: 6000, rentCashReceivedLkr: 0, rentOffsetLkr: 0 }],
      transactions: [{ id: 'txn9', businessDate: '2026-12-18', type: 'expense', category: 'Repair', amountLkr: 5000, driverPaidLkr: 5000, includeInAccountsLedger: true }],
      entries: [{ id: 'e9', kind: 'deposit_received', amountLkr: 10000, businessDate: '2026-12-18' }],
    } as never)
    expect(rows.find((r) => r.labelKey === 'rentUnpaid')?.source).toEqual({ kind: 'vehicleLog', id: 'log9' })
    expect(rows.find((r) => r.labelKey === 'driverPaidRepair')?.source).toEqual({ kind: 'transaction', id: 'txn9' })
    expect(rows.find((r) => r.entryId === 'e9')?.source).toBeNull()
  })
})

describe('listUnpaidRentDays and suggestExtraRentAllocation', () => {
  it('lists only unpaid live logs sorted oldest first and allocates extra oldest-first', async () => {
    const { listUnpaidRentDays, suggestExtraRentAllocation } = await import('@/domain/driverAccount')
    const logs = [
      { id: 'd3', businessDate: '2026-12-19', vehicleId: 'KE0595', status: 'received' as const, vehicleRentLkr: 6000, rentCashReceivedLkr: 4000, rentOffsetLkr: 0 },
      { id: 'd1', businessDate: '2026-12-17', vehicleId: 'KE0595', status: 'received' as const, vehicleRentLkr: 6000, rentCashReceivedLkr: 5000, rentOffsetLkr: 0 },
      { id: 'd2', businessDate: '2026-12-18', vehicleId: 'KE0595', status: 'received' as const, vehicleRentLkr: 6000, rentCashReceivedLkr: 6000, rentOffsetLkr: 0 },
      { id: 'd0', businessDate: '2026-12-16', vehicleId: 'KE0595', status: 'pending' as const, vehicleRentLkr: 6000, rentCashReceivedLkr: 0, rentOffsetLkr: 0, deletedAt: new Date() },
    ]
    const unpaid = listUnpaidRentDays(logs, 'd_today')
    expect(unpaid.map((d) => [d.logId, d.owedLkr])).toEqual([
      ['d1', 1000],
      ['d3', 2000],
    ])
    const alloc = suggestExtraRentAllocation(unpaid, 2500)
    expect(alloc).toEqual({ d1: 1000, d3: 1500 })
  })
})
