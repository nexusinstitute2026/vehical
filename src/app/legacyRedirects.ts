/**
 * Old URLs keep working after the Phase 2 navigation change. Returns the
 * new location (query string preserved) or null when the path is current.
 */
export function legacyRedirect(pathname: string, search: string): string | null {
  const params = new URLSearchParams(search)

  const withParams = (target: string, keep: URLSearchParams = params) => {
    const query = keep.toString()
    return query ? `${target}?${query}` : target
  }

  switch (pathname) {
    case '/entry':
      return withParams('/daily/add')
    case '/logs':
      return withParams('/daily')
    case '/ledger':
      return withParams('/accounts')
    case '/driver-report':
      return withParams('/driver-fuel')
    case '/import':
      return withParams('/settings/import')
    case '/transactions/new': {
      const type = params.get('type')
      params.delete('type')
      return withParams(type === 'income' ? '/other-income/new' : '/expenses/new', params)
    }
    default: {
      const logEdit = pathname.match(/^\/logs\/([^/]+)\/edit$/)
      if (logEdit) return withParams(`/daily/${logEdit[1]}/edit`)
      return null
    }
  }
}
