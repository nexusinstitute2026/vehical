import { createContext, useContext } from 'react'
import type { MonthPeriod } from '@/components/monthPeriod'
import type { DateRange } from '@/lib/dates'

export interface PeriodValue {
  period: MonthPeriod
  range: DateRange
  setPeriod: (next: MonthPeriod) => void
}

export const PeriodContext = createContext<PeriodValue | null>(null)

export function usePeriod(): PeriodValue {
  const value = useContext(PeriodContext)
  if (!value) throw new Error('usePeriod must be used inside PeriodProvider')
  return value
}
