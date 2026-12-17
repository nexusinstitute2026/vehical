import { useCallback, useMemo, useState, type ReactNode } from 'react'
import {
  parsePeriod,
  periodRange,
  serializePeriod,
  type MonthPeriod,
} from '@/components/monthPeriod'
import { PeriodContext, type PeriodValue } from '@/app/periodContext'

const PERIOD_STORAGE_KEY = 'lk.period'

function readInitialPeriod(): MonthPeriod {
  try {
    return parsePeriod(localStorage.getItem(PERIOD_STORAGE_KEY))
  } catch {
    return parsePeriod(null)
  }
}

/**
 * One shared month/period selection for the whole signed-in app: it stays
 * the same when moving between pages and survives a reload on this device.
 */
export function PeriodProvider({ children }: { children: ReactNode }) {
  const [period, setPeriodState] = useState<MonthPeriod>(readInitialPeriod)

  const setPeriod = useCallback((next: MonthPeriod) => {
    setPeriodState(next)
    try {
      localStorage.setItem(PERIOD_STORAGE_KEY, serializePeriod(next))
    } catch {
      // storage disabled — the selection still applies for this session
    }
  }, [])

  const value = useMemo<PeriodValue>(
    () => ({ period, range: periodRange(period), setPeriod }),
    [period, setPeriod],
  )

  return <PeriodContext.Provider value={value}>{children}</PeriodContext.Provider>
}

