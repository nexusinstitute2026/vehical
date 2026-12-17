import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import * as XLSX from 'xlsx'
import { useProfile } from '@/app/authContext'
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from '@/components/ui'
import { MonthSelector } from '@/components/MonthSelector'
import { usePeriod } from '@/app/periodContext'
import { Icon } from '@/components/icons'
import { Notice } from '@/components/Notice'
import { ProofLink } from '@/components/ProofLink'
import { errorMessageKey } from '@/components/errorMessage'
import { useAsyncData } from '@/hooks/useAsync'
import { accountSummary } from '@/domain/ledger'
import { formatBusinessDate } from '@/lib/dates'
import { formatLkr, formatPercent, formatSignedLkr } from '@/lib/format'
import { useI18n } from '@/lib/i18n'
import { listAccounts } from '@/services/catalog'
import {
  listLedgerTransactions,
  listTransactionsInRange,
  listTransactionsPage,
  softDeleteTransaction,
} from '@/services/transactions'
import {
  SEED_CATEGORIES,
  type Account,
  type AccountType,
  type Transaction,
  type TxnType,
} from '@/types/models'

type TypeFilter = 'all' | TxnType
type Cursor = Awaited<ReturnType<typeof listTransactionsPage>>['lastDoc']
type Banner = { tone: 'success' | 'info' | 'error'; text: string }

const EMPTY_ACCOUNTS: Account[] = []
const EMPTY_TXNS: Transaction[] = []

function accountTypeLabelKey(type: AccountType) {
  return type === 'vehicle'
    ? ('settings.accountType.vehicle' as const)
    : type === 'loan'
      ? ('settings.accountType.loan' as const)
      : type === 'investment'
        ? ('settings.accountType.investment' as const)
        : ('settings.accountType.cash' as const)
}

export type LedgerVariant = 'accounts' | 'expenses' | 'otherIncome'

/**
 * Phase 2 transitional mount: one existing ledger screen serves Accounts,
 * Expenses and Other Income (their own pages arrive in Phases 4 and 6).
 * Expenses/Other Income lock the type filter; Other Income also hides rent
 * transactions linked to a vehicle log, which belong to Daily Income.
 */
export function LedgerPage({ variant = 'accounts' }: { variant?: LedgerVariant }) {
  const lockedType: TxnType | null =
    variant === 'expenses' ? 'expense' : variant === 'otherIncome' ? 'income' : null
  const { t, locale } = useI18n()
  const profile = useProfile()
  const [searchParams, setSearchParams] = useSearchParams()

  const { range } = usePeriod()
  const [accountId, setAccountId] = useState('all')
  const [type, setType] = useState<TypeFilter>(lockedType ?? 'all')
  const [category, setCategory] = useState('all')
  const [includePreLedger, setIncludePreLedger] = useState(false)
  const [search, setSearch] = useState('')
  const [banner, setBanner] = useState<Banner | null>(() => {
    if (searchParams.get('created')) return { tone: 'success', text: t('ledger.created') }
    if (searchParams.get('updated')) return { tone: 'success', text: t('ledger.updated') }
    return null
  })
  const [refreshKey, setRefreshKey] = useState(0)
  const [exporting, setExporting] = useState(false)

  const from = range.from
  const to = range.to

  /* Clear redirect query params after consuming them in initial state. */
  useEffect(() => {
    if (searchParams.has('created') || searchParams.has('updated')) {
      setSearchParams({}, { replace: true })
    }
  }, [searchParams, setSearchParams])

  /* ---------- summary (ledger-included transactions in range) ---------- */
  const summaryQuery = useAsyncData(async () => {
    const [accounts, txns] = await Promise.all([
      listAccounts(true),
      listLedgerTransactions({ from, to }),
    ])
    const filteredTxns = txns.filter(
      (txn) =>
        (accountId === 'all' || txn.accountId === accountId) &&
        (type === 'all' || txn.type === type) &&
        (category === 'all' || txn.category === category) &&
        (variant !== 'otherIncome' || !txn.linkedVehicleLogId),
    )
    const summaryAccounts =
      accountId === 'all' ? accounts : accounts.filter((account) => account.id === accountId)
    return { accounts, txns, rows: accountSummary(summaryAccounts, filteredTxns) }
  }, [from, to, accountId, type, category, refreshKey, variant])

  const accounts = summaryQuery.data?.accounts ?? EMPTY_ACCOUNTS
  const activeAccounts = useMemo(
    () => accounts.filter((account) => account.isActive !== false),
    [accounts],
  )
  const accountNames = useMemo(() => {
    const map = new Map<string, string>()
    for (const account of accounts) map.set(account.id, account.name)
    return map
  }, [accounts])

  const accountTypes = useMemo(() => {
    const map = new Map<string, AccountType>()
    for (const account of accounts) map.set(account.id, account.type)
    return map
  }, [accounts])

  const financingBadge = (row: Transaction) => {
    if (variant !== 'otherIncome') return null
    const accountType = accountTypes.get(row.accountId)
    if (accountType === 'loan') return <Badge tone="warning">{t('common.borrowed')}</Badge>
    if (accountType === 'investment') return <Badge tone="brand">{t('common.investment')}</Badge>
    return null
  }

  const categoryOptions = useMemo(() => {
    const set = new Set<string>([
      ...(lockedType ? SEED_CATEGORIES[lockedType] : [...SEED_CATEGORIES.income, ...SEED_CATEGORIES.expense]),
      ...(summaryQuery.data?.txns ?? [])
        .filter((txn) => !lockedType || txn.type === lockedType)
        .map((txn) => txn.category),
    ])
    return [...set].filter(Boolean).sort((a, b) => a.localeCompare(b))
  }, [summaryQuery.data, lockedType])

  /* ---------- paged transactions ---------- */
  const [cursorStack, setCursorStack] = useState<Cursor[]>([null])
  const [pageIndex, setPageIndex] = useState(0)
  const [pageNonce, setPageNonce] = useState(0)

  // Shared period changed on another page: restart paging for the new range.
  const rangeKey = `${from ?? ''}|${to ?? ''}`
  const [lastRangeKey, setLastRangeKey] = useState(rangeKey)
  if (rangeKey !== lastRangeKey) {
    setLastRangeKey(rangeKey)
    setPageIndex(0)
    setCursorStack([null])
  }


  function describeError(reason: unknown): string {
    return t(errorMessageKey(reason))
  }

  function resetPagination() {
    setPageIndex(0)
    setCursorStack([null])
  }

  function updateAccountId(next: string) {
    setAccountId(next)
    resetPagination()
  }

  function updateType(next: TypeFilter) {
    setType(next)
    resetPagination()
  }

  function updateCategory(next: string) {
    setCategory(next)
    resetPagination()
  }

  function updateIncludePreLedger(next: boolean) {
    setIncludePreLedger(next)
    resetPagination()
  }

  const cursor = cursorStack[pageIndex] ?? null
  const pageQuery = useAsyncData(
    () =>
      listTransactionsPage(
        {
          from,
          to,
          accountId: accountId === 'all' ? null : accountId,
          type: type === 'all' ? null : type,
          category: category === 'all' ? null : category,
          includePreLedger,
        },
        cursor,
      ),
    [from, to, accountId, type, category, includePreLedger, pageIndex, cursor, pageNonce],
  )

  const pageRows = pageQuery.data?.rows ?? EMPTY_TXNS
  const pageHasMore = pageQuery.data?.hasMore ?? false
  const lastDoc = pageQuery.data?.lastDoc ?? null
  const pageLoading = pageQuery.loading
  const pageError = pageQuery.error ? t(errorMessageKey(pageQuery.error)) : null

  function goNext() {
    if (!pageHasMore || !lastDoc) return
    setCursorStack((prev) => [...prev.slice(0, pageIndex + 1), lastDoc])
    setPageIndex((index) => index + 1)
  }

  function goPrev() {
    if (pageIndex === 0) return
    setPageIndex((index) => index - 1)
  }

  const visibleRows = useMemo(() => {
    const base =
      variant === 'otherIncome' ? pageRows.filter((row) => !row.linkedVehicleLogId) : pageRows
    const term = search.trim().toLowerCase()
    if (!term) return base
    return base.filter(
      (row) =>
        (row.notes ?? '').toLowerCase().includes(term) ||
        row.category.toLowerCase().includes(term),
    )
  }, [pageRows, search, variant])

  /* ---------- actions ---------- */
  const [deleteTarget, setDeleteTarget] = useState<Transaction | null>(null)
  const [deleting, setDeleting] = useState(false)

  async function confirmDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    setBanner(null)
    try {
      await softDeleteTransaction(deleteTarget.id, profile.uid)
      setDeleteTarget(null)
      setBanner({ tone: 'success', text: t('ledger.deleted') })
      setRefreshKey((key) => key + 1)
      setPageNonce((nonce) => nonce + 1)
    } catch (reason) {
      setDeleteTarget(null)
      setBanner({ tone: 'error', text: t(errorMessageKey(reason, 'common.error')) })
    } finally {
      setDeleting(false)
    }
  }

  async function handleExport() {
    setExporting(true)
    setBanner(null)
    try {
      const all = await listTransactionsInRange({ from, to })
      const term = search.trim().toLowerCase()
      const filteredRows = all.filter((row) => {
        if (!includePreLedger && !row.includeInAccountsLedger) return false
        if (accountId !== 'all' && row.accountId !== accountId) return false
        if (type !== 'all' && row.type !== type) return false
        if (category !== 'all' && row.category !== category) return false
        if (variant === 'otherIncome' && row.linkedVehicleLogId) return false
        if (
          term &&
          !(row.notes ?? '').toLowerCase().includes(term) &&
          !row.category.toLowerCase().includes(term)
        ) {
          return false
        }
        return true
      })
      if (filteredRows.length === 0) {
        setBanner({ tone: 'info', text: t('ledger.exportEmpty') })
        return
      }
      const sheetRows = filteredRows.map((row) => ({
        Date: row.businessDate,
        Account: row.accountId,
        Type: row.type,
        Category: row.category,
        AmountLkr: row.amountLkr,
        NetImpactLkr: row.netImpactLkr,
        InLedger: row.includeInAccountsLedger ? 'yes' : 'no',
        Notes: row.notes,
        Proof: row.proofUrl ?? '',
        Source: row.source,
        ID: row.id,
      }))
      const sheet = XLSX.utils.json_to_sheet(sheetRows)
      const book = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(book, sheet, 'Ledger')
      XLSX.writeFile(book, `accounts-ledger-${from ?? 'all'}-${to ?? 'all'}.xlsx`)
      setBanner({ tone: 'success', text: t('ledger.exportedXlsx') })
    } catch (reason) {
      setBanner({ tone: 'error', text: describeError(reason) })
    } finally {
      setExporting(false)
    }
  }

  const summaryLoading = summaryQuery.loading && !summaryQuery.data
  const summaryRows = summaryQuery.data?.rows ?? []

  return (
    <div className="space-y-5">
      <PageHeader
        title={t(
          variant === 'expenses'
            ? 'nav.expenses'
            : variant === 'otherIncome'
              ? 'nav.otherIncome'
              : 'nav.accounts',
        )}
        subtitle={t('ledger.subtitle')}
        icon={variant === 'expenses' ? 'receipt' : variant === 'otherIncome' ? 'coins' : 'ledger'}
        actions={
          <>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void handleExport()}
              disabled={exporting || summaryLoading}
            >
              <Icon name="download" className="h-4.5 w-4.5" />
              {exporting ? t('common.loading') : t('ledger.exportXlsx')}
            </button>
            <Link
              to={variant === 'otherIncome' ? '/other-income/new' : '/expenses/new'}
              className="btn-primary"
            >
              <Icon name="plus" className="h-4.5 w-4.5" />
              {t(variant === 'otherIncome' ? 'add.addOtherIncome' : 'add.addExpense')}
            </Link>
          </>
        }
      />

      {banner && (
        <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
          {banner.text}
        </Notice>
      )}

      {/* Filters */}
      <div className="card space-y-4 p-4 sm:p-5">
        <MonthSelector idPrefix="ledger-range" />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="label text-xs" htmlFor="ledger-account">
              {t('common.account')}
            </label>
            <select
              id="ledger-account"
              className="input"
              value={accountId}
              onChange={(event) => updateAccountId(event.target.value)}
            >
              <option value="all">{t('common.all')}</option>
              {activeAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </select>
          </div>
          {!lockedType && (
          <div>
            <label className="label text-xs" htmlFor="ledger-type">
              {t('common.type')}
            </label>
            <select
              id="ledger-type"
              className="input"
              value={type}
              onChange={(event) => updateType(event.target.value as TypeFilter)}
            >
              <option value="all">{t('common.all')}</option>
              <option value="income">{t('common.income')}</option>
              <option value="expense">{t('common.expenses')}</option>
            </select>
          </div>
          )}
          <div>
            <label className="label text-xs" htmlFor="ledger-category">
              {t('common.category')}
            </label>
            <select
              id="ledger-category"
              className="input"
              value={category}
              onChange={(event) => updateCategory(event.target.value)}
            >
              <option value="all">{t('common.all')}</option>
              {categoryOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label text-xs" htmlFor="ledger-search">
              {t('common.search')}
            </label>
            <input
              id="ledger-search"
              type="search"
              className="input"
              placeholder={t('ledger.searchPlaceholder')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm font-medium text-ink-700">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-line accent-[#0F766E]"
              checked={includePreLedger}
              onChange={(event) => updateIncludePreLedger(event.target.checked)}
            />
            {t('ledger.showPreLedger')}
          </label>
          <p className="text-xs text-ink-500">{t('ledger.searchCurrentPage')}</p>
        </div>
        {includePreLedger && (
          <Notice tone="warning">{t('ledger.preLedgerNote')}</Notice>
        )}
      </div>

      {/* Account summary */}
      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-4 sm:px-5">
          <div>
            <h2 className="text-base font-semibold text-ink-900">{t('ledger.summary')}</h2>
            <p className="mt-0.5 text-sm text-ink-500">{t('dashboard.preLedgerNote')}</p>
          </div>
        </div>
        {summaryLoading ? (
          <div className="p-4">
            <LoadingState />
          </div>
        ) : summaryQuery.error && !summaryQuery.data ? (
          <div className="p-4">
            <ErrorState message={describeError(summaryQuery.error)} onRetry={summaryQuery.reload} />
          </div>
        ) : (
          <div className={`overflow-x-auto transition-opacity ${summaryQuery.loading ? 'opacity-60' : ''}`}>
            <table className="w-full min-w-[640px]">
              <thead>
                <tr>
                  <th className="th">{t('common.account')}</th>
                  <th className="th text-right">{t('common.income')}</th>
                  <th className="th text-right">{t('common.expenses')}</th>
                  <th className="th text-right">{t('common.netBalance')}</th>
                  <th className="th text-right">{t('common.count')}</th>
                  <th className="th text-right">{t('ledger.incomeShare')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {summaryRows.map((row) => {
                  const isTotal = row.accountId === '__total__'
                  return (
                    <tr
                      key={row.accountId}
                      className={isTotal ? 'bg-subtle font-semibold' : ''}
                    >
                      <td className="td">
                        <span className={isTotal ? 'font-semibold text-ink-900' : 'font-medium text-ink-900'}>
                          {isTotal ? t('ledger.total') : row.name}
                        </span>
                        {!isTotal && (
                          <span className="ml-2 text-xs text-ink-500">
                            {t(accountTypeLabelKey(row.type))}
                          </span>
                        )}
                      </td>
                      <td className="td tnum text-right font-semibold text-success">{formatLkr(row.income)}</td>
                      <td className="td tnum text-right font-semibold text-danger">{formatLkr(row.expenses)}</td>
                      <td
                        className={`td tnum text-right ${
                          row.net < 0 ? 'font-semibold text-danger' : 'font-semibold text-ink-900'
                        }`}
                      >
                        {formatLkr(row.net)}
                      </td>
                      <td className="td tnum text-right">{row.count}</td>
                      <td className="td tnum text-right text-ink-700">
                        {formatPercent(row.incomeSharePct)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Transactions */}
      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-4 sm:px-5">
          <div>
            <h2 className="text-base font-semibold text-ink-900">{t('ledger.transactions')}</h2>
            <p className="mt-0.5 text-sm text-ink-500">
              {t('ledger.pageLabel', { page: pageIndex + 1 })}
              {!pageLoading && ` · ${t('ledger.count', { count: visibleRows.length })}`}
            </p>
          </div>
          <div className="flex items-center gap-2 print:hidden">
            <button
              type="button"
              className="btn-secondary min-h-10 px-3 text-xs"
              onClick={goPrev}
              disabled={pageIndex === 0 || pageLoading}
            >
              {t('common.previous')}
            </button>
            <button
              type="button"
              className="btn-secondary min-h-10 px-3 text-xs"
              onClick={goNext}
              disabled={!pageHasMore || pageLoading}
            >
              {t('common.next')}
            </button>
          </div>
        </div>

        {pageLoading && pageRows.length === 0 ? (
          <div className="p-4">
            <LoadingState />
          </div>
        ) : pageError && pageRows.length === 0 ? (
          <div className="p-4">
            <ErrorState message={pageError} onRetry={() => setPageNonce((nonce) => nonce + 1)} />
          </div>
        ) : visibleRows.length === 0 ? (
          <div className="p-4">
            <EmptyState title={t('ledger.empty')} />
          </div>
        ) : (
          <div className={`transition-opacity ${pageLoading ? 'opacity-60' : ''}`} aria-busy={pageLoading}>
            {pageError && (
              <div className="p-4">
                <ErrorState message={pageError} onRetry={() => setPageNonce((nonce) => nonce + 1)} />
              </div>
            )}

            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full">
                <thead>
                  <tr>
                    <th className="th">{t('common.date')}</th>
                    <th className="th">{t('common.account')}</th>
                    <th className="th">{t('common.category')}</th>
                    <th className="th">{t('common.type')}</th>
                    <th className="th text-right">{t('common.amount')}</th>
                    <th className="th text-right">{t('common.net')}</th>
                    <th className="th">{t('common.notes')}</th>
                    <th className="th">{t('common.proof')}</th>
                    <th className="th">{t('logs.ledger')}</th>
                    <th className="th">{t('ledger.source')}</th>
                    <th className="th text-right">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {visibleRows.map((row) => {
                    const linked = Boolean(row.linkedVehicleLogId)
                    const excluded = !row.includeInAccountsLedger
                    return (
                      <tr
                        key={row.id}
                        className={excluded ? 'bg-subtle opacity-70' : ''}
                      >
                        <td className="td font-medium text-ink-900 tnum">
                          {formatBusinessDate(row.businessDate, locale)}
                        </td>
                        <td className="td font-medium text-ink-900">
                          {accountNames.get(row.accountId) ?? row.accountId}
                        </td>
                        <td className="td">{row.category}</td>
                        <td className="td">
                          <span className="flex flex-wrap gap-1.5">
                            {row.type === 'income' ? (
                              <Badge tone="emerald">{t('common.income')}</Badge>
                            ) : (
                              <Badge tone="rose">{t('common.expenses')}</Badge>
                            )}
                            {financingBadge(row)}
                          </span>
                        </td>
                        <td className="td tnum text-right">{formatLkr(row.amountLkr)}</td>
                        <td
                          className={`td tnum text-right font-medium ${
                            row.netImpactLkr < 0 ? 'text-danger' : 'text-success'
                          }`}
                        >
                          {formatSignedLkr(row.netImpactLkr)}
                        </td>
                        <td className="td max-w-[220px] truncate" title={row.notes}>
                          {row.notes || '—'}
                        </td>
                        <td className="td">
                          <ProofLink url={row.proofUrl} />
                        </td>
                        <td className="td">
                          {excluded ? (
                            <Badge tone="warning">{t('ledger.excluded')}</Badge>
                          ) : (
                            <Badge tone="brand">{t('logs.ledgerYes')}</Badge>
                          )}
                        </td>
                        <td className="td text-xs text-ink-500">
                          {row.source === 'import' ? t('ledger.source.import') : t('ledger.source.app')}
                        </td>
                        <td className="td text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {linked ? (
                              <Link
                                to={`/daily/${row.linkedVehicleLogId}/edit`}
                                title={t('ledger.linkedHint')}
                                className="btn-secondary min-h-9 px-3 text-xs"
                              >
                                {t('ledger.linked')}
                              </Link>
                            ) : (
                              <>
                                <Link
                                  to={`/transactions/${row.id}/edit?returnTo=${variant === 'expenses' ? '/expenses' : variant === 'otherIncome' ? '/other-income' : '/accounts'}`}
                                  className="btn-secondary min-h-9 px-3 text-xs"
                                >
                                  {t('common.edit')}
                                </Link>
                                <button
                                  type="button"
                                  className="btn-ghost min-h-9 px-3 text-xs text-danger hover:bg-danger-soft hover:text-danger"
                                  onClick={() => setDeleteTarget(row)}
                                >
                                  {t('common.delete')}
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile cards */}
            <div className="divide-y divide-line md:hidden">
              {visibleRows.map((row) => {
                const linked = Boolean(row.linkedVehicleLogId)
                const excluded = !row.includeInAccountsLedger
                return (
                  <article key={row.id} className={`p-4 ${excluded ? 'bg-subtle opacity-70' : ''}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-ink-900 tnum">
                        {formatBusinessDate(row.businessDate, locale)}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {row.type === 'income' ? (
                          <Badge tone="emerald">{t('common.income')}</Badge>
                        ) : (
                          <Badge tone="rose">{t('common.expenses')}</Badge>
                        )}
                        {financingBadge(row)}
                        {excluded && <Badge tone="warning">{t('ledger.excluded')}</Badge>}
                      </div>
                    </div>
                    <p className="mt-1 text-sm text-ink-700">
                      <span className="font-medium">{accountNames.get(row.accountId) ?? row.accountId}</span>
                      {' · '}
                      {row.category}
                    </p>
                    <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-base font-semibold text-ink-900 tnum">{formatLkr(row.amountLkr)}</p>
                      <p
                        className={`text-sm font-medium tnum ${
                          row.netImpactLkr < 0 ? 'text-danger' : 'text-success'
                        }`}
                      >
                        {formatSignedLkr(row.netImpactLkr)}
                      </p>
                    </div>
                    {row.notes && <p className="mt-2 text-xs text-ink-700">{row.notes}</p>}
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                      <div className="flex items-center gap-2">
                        <ProofLink url={row.proofUrl} />
                        <span className="text-xs text-ink-500">
                          {row.source === 'import' ? t('ledger.source.import') : t('ledger.source.app')}
                        </span>
                      </div>
                      {linked ? (
                        <Link
                          to={`/daily/${row.linkedVehicleLogId}/edit`}
                          title={t('ledger.linkedHint')}
                          className="btn-secondary min-h-10 px-3 text-xs"
                        >
                          {t('ledger.linked')}
                        </Link>
                      ) : (
                        <div className="flex gap-1.5">
                          <Link
                            to={`/transactions/${row.id}/edit?returnTo=${variant === 'expenses' ? '/expenses' : variant === 'otherIncome' ? '/other-income' : '/accounts'}`}
                            className="btn-secondary min-h-10 px-3 text-xs"
                          >
                            {t('common.edit')}
                          </Link>
                          <button
                            type="button"
                            className="btn-ghost min-h-10 px-3 text-xs text-danger hover:bg-danger-soft hover:text-danger"
                            onClick={() => setDeleteTarget(row)}
                          >
                            {t('common.delete')}
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('ledger.deleteConfirm')}
        body={t('ledger.deleteBody')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null)
        }}
      />
    </div>
  )
}
