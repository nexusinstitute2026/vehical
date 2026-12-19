import { describe, expect, it } from 'vitest'
import {
  autoReminders,
  buildReminderIcs,
  completeReminderPatch,
  diffDays,
  escapeIcsText,
  evaluateReminder,
  evaluateReminders,
  foldIcsLine,
  latestOdometerByVehicle,
  matchesReminderSearch,
  reminderSection,
  missingAggregateIsOnlyYesterday,
  snoozeUntilDate,
  type ReminderLike,
} from './reminders'

const TODAY = '2026-12-17'

function reminder(over: Partial<ReminderLike> = {}): ReminderLike {
  return {
    id: 'r1',
    type: 'insurance',
    title: 'Insurance',
    vehicleId: 'KE0595',
    dueDate: '2026-12-20',
    dueOdometerKm: null,
    repeatEvery: null,
    repeatUnit: null,
    remindDaysBefore: 7,
    remindKmBefore: 500,
    snoozedUntil: null,
    completedAt: null,
    deletedAt: null,
    ...over,
  }
}

describe('evaluateReminder (date windows)', () => {
  it('is later before the remind window, upcoming inside it, overdue after', () => {
    expect(evaluateReminder(reminder({ dueDate: '2026-12-30' }), TODAY, null).severity).toBe(
      'later',
    )
    // Exactly remindDaysBefore away is already upcoming.
    const soon = evaluateReminder(reminder({ dueDate: '2026-12-24' }), TODAY, null)
    expect(soon.severity).toBe('upcoming')
    expect(soon.daysUntil).toBe(7)
    // Due today is upcoming, not overdue.
    expect(evaluateReminder(reminder({ dueDate: TODAY }), TODAY, null).severity).toBe(
      'upcoming',
    )
    const overdue = evaluateReminder(reminder({ dueDate: '2026-12-10' }), TODAY, null)
    expect(overdue.severity).toBe('overdue')
    expect(overdue.daysUntil).toBe(-7)
  })

  it('honours a zero remind window', () => {
    const r = reminder({ dueDate: '2026-12-18', remindDaysBefore: 0 })
    expect(evaluateReminder(r, TODAY, null).severity).toBe('later')
    expect(evaluateReminder({ ...r, dueDate: TODAY }, TODAY, null).severity).toBe('upcoming')
  })
})

describe('evaluateReminder (odometer)', () => {
  const service = reminder({
    type: 'service',
    title: 'Service',
    dueDate: null,
    dueOdometerKm: 120000,
    remindKmBefore: 500,
  })

  it('compares against the latest odometer reading', () => {
    expect(evaluateReminder(service, TODAY, 118000).severity).toBe('later')
    const soon = evaluateReminder(service, TODAY, 119700)
    expect(soon.severity).toBe('upcoming')
    expect(soon.kmRemaining).toBe(300)
    expect(evaluateReminder(service, TODAY, 120000).severity).toBe('overdue')
    expect(evaluateReminder(service, TODAY, 120450).kmRemaining).toBe(-450)
  })

  it('is not due when there is no odometer reading yet', () => {
    const result = evaluateReminder(service, TODAY, null)
    expect(result.severity).toBe('later')
    expect(result.kmRemaining).toBeNull()
  })

  it('takes the worse of date and km when both are set', () => {
    const both = reminder({ dueDate: '2027-06-01', dueOdometerKm: 120000 })
    expect(evaluateReminder(both, TODAY, 121000).severity).toBe('overdue')
    expect(evaluateReminder(both, TODAY, 100000).severity).toBe('later')
  })
})

describe('snooze and done', () => {
  it('hides a snoozed reminder until the snooze date, then shows it again', () => {
    const r = reminder({ dueDate: '2026-12-10', snoozedUntil: '2026-12-20' })
    expect(evaluateReminder(r, TODAY, null).severity).toBe('snoozed')
    expect(evaluateReminder(r, '2026-12-20', null).severity).toBe('overdue')
    expect(snoozeUntilDate(TODAY, 3)).toBe('2026-12-20')
    expect(snoozeUntilDate(TODAY, 0)).toBe('2026-12-18')
  })

  it('completed reminders stay done even when overdue', () => {
    const r = reminder({ dueDate: '2026-12-01', completedAt: {} as never })
    expect(evaluateReminder(r, TODAY, null).severity).toBe('done')
  })
})

describe('latestOdometerByVehicle', () => {
  it('uses the most recent business date and ignores deleted / missing readings', () => {
    const map = latestOdometerByVehicle([
      { vehicleId: 'KE0595', businessDate: '2026-12-15', odometerReading: 119000, deletedAt: null },
      { vehicleId: 'KE0595', businessDate: '2026-12-16', odometerReading: 119180, deletedAt: null },
      { vehicleId: 'KE0595', businessDate: '2026-12-17', odometerReading: 999999, deletedAt: {} },
      { vehicleId: 'KE0595', businessDate: '2026-12-17', odometerReading: null, deletedAt: null },
      { vehicleId: 'KE9999', businessDate: '2026-12-10', odometerReading: 50000, deletedAt: null },
    ])
    expect(map.get('KE0595')).toEqual({ odometerKm: 119180, businessDate: '2026-12-16' })
    expect(map.get('KE9999')?.odometerKm).toBe(50000)
  })
})

describe('completeReminderPatch', () => {
  it('completes a one-off reminder', () => {
    const patch = completeReminderPatch(reminder(), TODAY)
    expect(patch.completed).toBe(true)
    expect(patch.lastCompletedDate).toBe(TODAY)
    expect(patch.snoozedUntil).toBeNull()
  })

  it('advances a yearly date repeat from the due date, preserving the anniversary', () => {
    const r = reminder({ dueDate: '2027-01-05', repeatEvery: 1, repeatUnit: 'years' })
    const patch = completeReminderPatch(r, TODAY)
    expect(patch.completed).toBe(false)
    expect(patch.dueDate).toBe('2028-01-05')
  })

  it('advances repeatedly when finished long after the due date', () => {
    const r = reminder({ dueDate: '2026-09-01', repeatEvery: 1, repeatUnit: 'months' })
    // Sep -> Oct -> Nov -> Dec -> Jan: first date after 2026-12-17.
    expect(completeReminderPatch(r, TODAY).dueDate).toBe('2027-01-01')
  })

  it('clamps month-end dates', () => {
    const r = reminder({ dueDate: '2027-01-31', repeatEvery: 1, repeatUnit: 'months' })
    expect(completeReminderPatch(r, TODAY).dueDate).toBe('2027-02-28')
  })

  it('advances a km repeat by the interval, past the current reading', () => {
    const r = reminder({
      type: 'service',
      dueDate: null,
      dueOdometerKm: 120000,
      repeatEvery: 5000,
      repeatUnit: 'km',
    })
    expect(completeReminderPatch(r, TODAY, 120100).dueOdometerKm).toBe(125000)
    // Finished very late: 120000 + 5000 is already behind the odometer.
    expect(completeReminderPatch(r, TODAY, 126000).dueOdometerKm).toBe(130000)
    expect(completeReminderPatch(r, TODAY, null).dueOdometerKm).toBe(125000)
  })

  it('advances only the repeat dimension when both date and km are set', () => {
    const r = reminder({
      dueDate: '2026-12-20',
      dueOdometerKm: 120000,
      repeatEvery: 5000,
      repeatUnit: 'km',
    })
    const patch = completeReminderPatch(r, TODAY, 120000)
    expect(patch.dueOdometerKm).toBe(125000)
    expect(patch.dueDate).toBe('2026-12-20')
  })
})

describe('evaluateReminders ordering', () => {
  it('sorts overdue, upcoming, later, snoozed, done and drops deleted', () => {
    const items = evaluateReminders(
      [
        reminder({ id: 'later', dueDate: '2027-03-01' }),
        reminder({ id: 'done', dueDate: '2026-12-01', completedAt: {} as never }),
        reminder({ id: 'overdue2', dueDate: '2026-12-15' }),
        reminder({ id: 'upcoming', dueDate: '2026-12-20' }),
        reminder({ id: 'overdue1', dueDate: '2026-12-01' }),
        reminder({ id: 'snoozed', dueDate: '2026-12-01', snoozedUntil: '2026-12-25' }),
        reminder({ id: 'deleted', dueDate: '2026-12-01', deletedAt: {} }),
      ],
      TODAY,
      new Map(),
    )
    expect(items.map((item) => item.reminder.id)).toEqual([
      'overdue1',
      'overdue2',
      'upcoming',
      'later',
      'snoozed',
      'done',
    ])
  })
})

describe('autoReminders', () => {
  const loan = {
    id: 'loan1',
    name: 'Vehicle finance',
    amountBorrowedLkr: 1000000,
    startDate: '2026-01-15',
    monthlyInstallmentLkr: 45000,
    dueDayOfMonth: 20,
    termMonths: 36,
    paidBeforeAppLkr: 0,
    isActive: true,
    deletedAt: null,
  }
  const log = (over: Record<string, unknown>) => ({
    id: 'l1',
    businessDate: '2026-12-16',
    vehicleId: 'KE0595',
    status: 'received' as const,
    vehicleRentLkr: 9500,
    deletedAt: null,
    ...over,
  })

  it('derives a loan installment due within 7 days, and overdue ones', () => {
    const soon = autoReminders({
      loans: [loan],
      transactions: [],
      logs: [log({})],
      activeVehicleIds: ['KE0595'],
      today: TODAY,
    })
    expect(soon).toEqual([
      expect.objectContaining({
        kind: 'loan',
        severity: 'upcoming',
        dueDate: '2026-12-20',
        daysUntil: 3,
      }),
    ])

    const overdue = autoReminders({
      loans: [{ ...loan, dueDayOfMonth: 10 }],
      transactions: [],
      logs: [log({})],
      activeVehicleIds: ['KE0595'],
      today: TODAY,
    })
    expect(overdue[0]).toEqual(
      expect.objectContaining({ kind: 'loan', severity: 'overdue', daysUntil: -7 }),
    )

    // Due in more than 7 days: nothing. Paid this month: next month, nothing.
    expect(
      autoReminders({
        loans: [{ ...loan, dueDayOfMonth: 28 }],
        transactions: [],
        logs: [log({})],
        activeVehicleIds: ['KE0595'],
        today: TODAY,
      }),
    ).toEqual([])
    expect(
      autoReminders({
        loans: [{ ...loan, dueDayOfMonth: 10 }],
        transactions: [
          {
            id: 'p1',
            businessDate: '2026-12-10',
            type: 'expense' as const,
            category: 'Finance Lolc',
            amountLkr: 45000,
            principalLkr: 35000,
            interestLkr: 10000,
            loanId: 'loan1',
            deletedAt: null,
          },
        ],
        logs: [log({})],
        activeVehicleIds: ['KE0595'],
        today: TODAY,
      }),
    ).toEqual([])
  })

  it('derives rent pending more than 2 days, but not fresher pending rent', () => {
    const items = autoReminders({
      loans: [],
      transactions: [],
      logs: [
        log({ id: 'old', businessDate: '2026-12-13', status: 'pending' }),
        log({ id: 'edge', businessDate: '2026-12-14', status: 'pending' }),
        log({ id: 'fresh', businessDate: '2026-12-16', status: 'pending' }),
        log({ id: 'gone', businessDate: '2026-12-01', status: 'pending', deletedAt: {} }),
      ],
      activeVehicleIds: ['KE0595'],
      today: TODAY,
    })
    // 2026-12-14 is exactly 3 days before the 17th: more than 2, included.
    // Yesterday (16th) has an entry, so no missing-yesterday reminder.
    expect(items.map((item) => item.id)).toEqual(['auto:pending:old', 'auto:pending:edge'])
    expect(items[0]).toEqual(
      expect.objectContaining({ kind: 'pending-rent', daysPending: 4, rentLkr: 9500 }),
    )
  })

  it('derives no entry for yesterday per active vehicle', () => {
    const items = autoReminders({
      loans: [],
      transactions: [],
      logs: [log({ businessDate: '2026-12-15' })],
      activeVehicleIds: ['KE0595', 'KE9999'],
      today: TODAY,
    })
    expect(items).toEqual([
      expect.objectContaining({
        kind: 'missing-yesterday',
        vehicleId: 'KE0595',
        businessDate: '2026-12-16',
      }),
      expect.objectContaining({ kind: 'missing-yesterday', vehicleId: 'KE9999' }),
    ])
    // A soft-deleted log for yesterday does not count as entered.
    const deletedOnly = autoReminders({
      loans: [],
      transactions: [],
      logs: [log({ businessDate: '2026-12-16', deletedAt: {} })],
      activeVehicleIds: ['KE0595'],
      today: TODAY,
    })
    expect(deletedOnly).toHaveLength(1)
  })
})

describe('Phase 6 auto reminders', () => {
  it('deposit below target, old arrears, quiet flexible loan; fixed loan not quiet-reminded', () => {
    const items = autoReminders({
      loans: [
        { id: 'flex', name: 'Flex', amountBorrowedLkr: 70000, startDate: '2026-10-01', repaymentType: 'flexible' as const, interestType: 'none' as const, monthlyInstallmentLkr: null, dueDayOfMonth: null, termMonths: null, paidBeforeAppLkr: 0, isActive: true, deletedAt: null },
      ],
      transactions: [],
      logs: [
        { id: 'y', businessDate: '2026-12-16', vehicleId: 'KE0595', status: 'received' as const, vehicleRentLkr: 6000, deletedAt: null },
        { id: 'old', businessDate: '2026-12-01', vehicleId: 'KE0595', status: 'pending' as const, vehicleRentLkr: 6000, rentCashReceivedLkr: 0, rentOffsetLkr: 0, deletedAt: null },
      ],
      activeVehicleIds: ['KE0595'],
      today: TODAY,
      vehicles: [{ id: 'KE0595', securityDepositTargetLkr: 40000, isActive: true }],
      driverEntries: [{ id: 'd1', vehicleId: 'KE0595', kind: 'deposit_received' as const, amountLkr: 10000, businessDate: '2026-12-02', accountId: 'cash' }],
    })
    expect(items.map((i) => i.kind)).toEqual(expect.arrayContaining(['deposit-below-target', 'driver-owes-old', 'flexible-loan-quiet']))
  })
})

describe('missingAggregateIsOnlyYesterday', () => {
  const range = { from: '2026-12-01', to: '2026-12-31' }
  it('is true only when every missing day this month is yesterday', () => {
    expect(
      missingAggregateIsOnlyYesterday({
        missingThisMonth: 1,
        missingYesterdayCount: 1,
        yesterday: '2026-12-16',
        currentMonthRange: range,
      }),
    ).toBe(true)
    expect(
      missingAggregateIsOnlyYesterday({
        missingThisMonth: 4,
        missingYesterdayCount: 1,
        yesterday: '2026-12-16',
        currentMonthRange: range,
      }),
    ).toBe(false)
    // On the 1st, yesterday belongs to last month: never suppress.
    expect(
      missingAggregateIsOnlyYesterday({
        missingThisMonth: 1,
        missingYesterdayCount: 1,
        yesterday: '2026-11-30',
        currentMonthRange: range,
      }),
    ).toBe(false)
  })
})

describe('ics generation', () => {
  it('escapes text per RFC 5545', () => {
    expect(escapeIcsText('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne')
  })

  it('builds a calendar event with DTSTART and a VALARM days before', () => {
    const ics = buildReminderIcs({
      uid: 'rem1',
      title: 'Insurance, KE0595; renew',
      description: 'Pay at office\nBring book',
      dueDate: '2026-12-20',
      remindDaysBefore: 7,
      now: new Date('2026-12-17T04:00:00Z'),
    })
    expect(ics).toContain('BEGIN:VCALENDAR\r\n')
    expect(ics).toContain('UID:rem1@lk-fleet\r\n')
    expect(ics).toContain('DTSTAMP:20261217T040000Z\r\n')
    expect(ics).toContain('DTSTART:20261220T090000\r\n')
    expect(ics).toContain('DTEND:20261220T100000\r\n')
    expect(ics).toContain('SUMMARY:Insurance\\, KE0595\\; renew\r\n')
    expect(ics).toContain('DESCRIPTION:Pay at office\\nBring book\r\n')
    expect(ics).toContain('BEGIN:VALARM\r\n')
    expect(ics).toContain('TRIGGER:-P7D\r\n')
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true)
    // CRLF line endings only.
    expect(ics.replace(/\r\n/g, '')).not.toContain('\n')
  })

  it('alarms one hour before when remindDaysBefore is 0', () => {
    const ics = buildReminderIcs({
      uid: 'rem2',
      title: 'Service',
      dueDate: '2026-12-20',
      remindDaysBefore: 0,
      now: new Date('2026-12-17T04:00:00Z'),
    })
    expect(ics).toContain('TRIGGER:-PT1H\r\n')
  })

  it('folds long lines to 75 octets', () => {
    const folded = foldIcsLine(`SUMMARY:${'x'.repeat(200)}`)
    for (const line of folded.split('\r\n')) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
    }
    expect(folded.replace(/\r\n /g, '')).toBe(`SUMMARY:${'x'.repeat(200)}`)
  })
})

describe('diffDays', () => {
  it('counts whole days across months', () => {
    expect(diffDays('2027-01-05', '2026-12-17')).toBe(19)
    expect(diffDays('2026-12-17', '2026-12-17')).toBe(0)
  })
})

describe('reminder search/section filter (CRUD Phase 5)', () => {
  const base = { title: 'Revenue licence', notes: 'pay at DS office', vehicleId: 'KE0595', type: 'revenue_license' as const }
  it('matches title, notes, vehicle, type and plate', () => {
    expect(matchesReminderSearch(base, 'licence')).toBe(true)
    expect(matchesReminderSearch(base, 'DS OFFICE')).toBe(true)
    expect(matchesReminderSearch(base, 'ke0595')).toBe(true)
    expect(matchesReminderSearch({ ...base, vehicleId: 'v1' }, 'KE0595', 'KE0595')).toBe(true)
    expect(matchesReminderSearch(base, 'insurance')).toBe(false)
    expect(matchesReminderSearch(base, '  ')).toBe(true)
  })
  it('maps severities to sections', () => {
    expect(reminderSection('overdue')).toBe('attention')
    expect(reminderSection('upcoming')).toBe('attention')
    expect(reminderSection('later')).toBe('later')
    expect(reminderSection('snoozed')).toBe('snoozed')
    expect(reminderSection('done')).toBe('done')
  })
})
