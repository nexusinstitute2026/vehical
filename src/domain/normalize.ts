/**
 * Legacy sheet labels arrive with typos and inconsistent casing. Values are
 * normalized once on import so categories stay one bucket, never two.
 */
const CATEGORY_FIXES: Record<string, string> = {
  maintance: 'Maintenance',
  maintanance: 'Maintenance',
  maintainance: 'Maintenance',
  maintenence: 'Maintenance',
  'fual cost': 'Fuel Cost',
  'fuel cost': 'Fuel Cost',
  fual: 'Fuel',
  'vehical rent': 'Vehicle Rent',
  'vehicle rent': 'Vehicle Rent',
  'other expence': 'Other Expense',
  'other expense': 'Other Expense',
  'finance lolc': 'Finance Lolc',
  'loan (boc)': 'Loan (BOC)',
  'ke0595 income': 'KE0595 Income',
  'other income': 'Other Income',
}

const ACCOUNT_FIXES: Record<string, string> = {
  'vehicle rent': 'KE0595',
  'ke 0595': 'KE0595',
  ke0595: 'KE0595',
  loan: 'LOAN',
  investments: 'INVESTMENTS',
  investment: 'INVESTMENTS',
}

function collapse(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

export function normalizeCategory(raw: unknown): string {
  if (raw === null || raw === undefined) return ''
  const text = collapse(String(raw))
  if (!text) return ''
  const fixed = CATEGORY_FIXES[text.toLowerCase()]
  return fixed ?? text
}

export function normalizeAccountId(raw: unknown): string {
  if (raw === null || raw === undefined) return ''
  const text = collapse(String(raw))
  if (!text) return ''
  const fixed = ACCOUNT_FIXES[text.toLowerCase()]
  if (fixed) return fixed
  return text.replace(/\s+/g, '').toUpperCase()
}

export function normalizePlate(raw: unknown): string {
  if (raw === null || raw === undefined) return ''
  return collapse(String(raw)).replace(/\s+/g, '').toUpperCase()
}
