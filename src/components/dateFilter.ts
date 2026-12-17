import type { DatePreset, DateRange } from '@/lib/dates'

export interface DateFilterValue {
  preset: DatePreset
  range: DateRange
}

export const ALL_TIME_FILTER: DateFilterValue = { preset: 'all', range: { from: null, to: null } }
