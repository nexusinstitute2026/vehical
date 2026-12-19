import { useEffect, useMemo, useRef, useState } from 'react'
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
import { filterAccountTransactions } from '@/domain/accounts'
import { accountSummary } from '@/domain/ledger'
import { accountCashBalances } from '@/domain/balances'
import { formatBusinessDate, isWithinRange, todayBusinessDate } from '@/lib/dates'
import { formatLkr, formatPercent, formatSignedLkr } from '@/lib/format'
import { useI18n } from '@/lib/i18n'
import { accountStatus } from '@/domain/entityStatus'
import { listAccounts } from '@/services/catalog'
import { listTransactionsInRange, softDeleteTransaction } from '@/services/transactions'
import { listDriverEntries } from '@/services/driverAccount'
import {
  SEED_CATEGORIES,
  type Account,
  type AccountType,
  type Transaction,
  type TxnType,
} from '@/types/models'

type TypeFilter = 'all' | TxnType
type Banner = { tone: 'success' | 'info' | 'error'; text: string }

const EMPTY_ACCOUNTS: Account[] = []
const EMPTY_TXNS: Transaction[] = []
const PAGE_SIZE = 50

function accountTypeLabelKey(type: AccountType) {
  return type === 'vehicle'
    ? ('settings.accountType.vehicle' as const)
    : type === 'loan'
      ? ('settings.accountType.loan' as const)
      : type === 'investment'
        ? ('settings.accountType.investment' as const)
        : ('settings.accountType.cash' as const)
}

/**
 * Accounts (Phase 6, spec 5.6): one row per account — money in, money out,
 * balance for the selected period. Tapping an account shows its
 * transactions. Every transaction in the period is loaded once
 * (listTransactionsInRange), so search covers the whole period, not only
 * the visible page. Excel export and the pre-ledger history toggle are kept;
 * summary totals always count ledger-included rows only.
 */
export function LedgerPage() {
  const { t, locale } = useI18n()
  const profile = useProfile()
  const [searchParams, setSearchParams] = useSearchParams()
  const { range } = usePeriod()
  const [accountId, setAccountId] = useState('all')
  const [type, setType] = useState<TypeFilter>('all')
  const [category, setCategory] = useState('all')
  const [includePreLedger, setIncludePreLedger] = useState(false)
  // Home's Needs attention deep-links here with ?proof=missing.
  const [proofOnly, setProofOnly] = useState(() => searchParams.get('proof') === 'missing')
  const [search, setSearch] = useState('')
  const [banner, setBanner] = useState<Banner | null>(() => {
    if (searchParams.get('created')) return { tone: 'success', text: t('ledger.created') }
    if (searchParams.get('updated')) return { tone: 'success', text: t('ledger.updated') }
    return null
  })
  const [refreshKey, setRefreshKey] = useState(0)
  const [exporting, setExporting] = useState(false)
  const [pageIndex, setPageIndex] = useState(0)
  const transactionsRef = useRef<HTMLElement | null>(null)

  const from = range.from
  const to = range.to

  /* Clear redirect query params after consuming them in initial state. */
  useEffect(() => {
    if (searchParams.has('created') || searchParams.has('updated')) {
      setSearchParams({}, { replace: true })
    }
  }, [searchParams, setSearchParams])

  const query = useAsyncData(async () => {
    const [accounts, txns, driverEntries, allTxns] = await Promise.all([
      listAccounts(true),
      listTransactionsInRange({ from, to }),
      listDriverEntries(),
      // Phase 5 cash balance is as of today over all records, not the period.
      listTransactionsInRange({ from: null, to: null }),
    ])
    return { accounts, txns, driverEntries, allTxns }
  }, [from, to, refreshKey])

  const accounts = query.data?.accounts ?? EMPTY_ACCOUNTS
  const allTxns = query.data?.txns ?? EMPTY_TXNS
  // History filter: every status stays filterable, labelled when not active.
  const filterAccounts = accounts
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

  /* One row per account for the period (ledger-included money only). */
  const summaryRows = useMemo(
    () =>
      accountSummary(
        accounts,
        allTxns.filter((txn) => txn.includeInAccountsLedger),
        (query.data?.driverEntries ?? []).filter((entry) =>
          isWithinRange(entry.businessDate, { from, to }),
        ),
      ),
    [accounts, allTxns, query.data?.driverEntries, from, to],
  )

  const cashBalances = useMemo(
    () =>
      accountCashBalances(
        accounts,
        query.data?.allTxns ?? [],
        query.data?.driverEntries ?? [],
        todayBusinessDate(),
      ),
    [accounts, query.data?.allTxns, query.data?.driverEntries],
  )
  const balanceByAccount = useMemo(
    () => new Map(cashBalances.rows.map((row) => [row.accountId, row])),
    [cashBalances],
  )

  const categoryOptions = useMemo(() => {
    const set = new Set<string>([
      ...SEED_CATEGORIES.income,
      ...SEED_CATEGORIES.expense,
      ...allTxns.map((txn) => txn.category),
    ])
    return [...set].filter(Boolean).sort((a, b) => a.localeCompare(b))
  }, [allTxns])

  /* Search and filters run over every transaction in the period. */
  const filteredRows = useMemo(
    () =>
      filterAccountTransactions(allTxns, {
        accountId: accountId === 'all' ? null : accountId,
        type: type === 'all' ? null : type,
        category: category === 'all' ? null : category,
        search,
        includePreLedger,
        proofOnly,
        accountNames,
      }),
    [allTxns, accountId, type, category, search, includePreLedger, proofOnly, accountNames],
  )

  // Any filter change restarts paging at the first page.
  const filterKey = `${from ?? ''}|${to ?? ''}|${accountId}|${type}|${category}|${search}|${includePreLedger}|${proofOnly}`
  const [lastFilterKey, setLastFilterKey] = useState(filterKey)
  if (filterKey !== lastFilterKey) {
    setLastFilterKey(filterKey)
    setPageIndex(0)
  }
  const pageCount = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE))
  const safePage = Math.min(pageIndex, pageCount - 1)
  const visibleRows = filteredRows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)

  const financingBadge = (row: Transaction) => {
    if (row.type !== 'income') return null
    const accountType = accountTypes.get(row.accountId)
    if (accountType === 'loan') return <Badge tone="warning">{t('common.borrowed')}</Badge>
    if (accountType === 'investment') return <Badge tone="brand">{t('common.investment')}</Badge>
    return null
  }

  function tapAccount(nextAccountId: string) {
    setAccountId((current) => (current === nextAccountId ? 'all' : nextAccountId))
    transactionsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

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
    } catch (reason) {
      setDeleteTarget(null)
      setBanner({ tone: 'error', text: t(errorMessageKey(reason, 'common.error')) })
    } finally {
      setDeleting(false)
    }
  }

  function handleExport() {
    setExporting(true)
    setBanner(null)
    try {
      if (filteredRows.length === 0) {
        setBanner({ tone: 'info', text: t('ledger.exportEmpty') })
        return
      }
      const sheetRows = filteredRows.map((row) => ({
        Date: row.businessDate,
        Account: accountNames.get(row.accountId) ?? row.accountId,
        Type: row.type,
        Category: row.category,
        AmountLkr: row.amountLkr,
        NetImpactLkr: row.netImpactLkr,
        InLedger: row.includeInAccountsLedger ? 'yes' : 'no',
        Notes: row.notes,
        Proof: row.proofUrl ?? '',
        Source: row.source,
        ID: row.id,
        CashImpactLkr: row.cashImpactLkr ?? '',
        DriverPaidLkr: row.driverPaidLkr ?? '',
        LoanFundedLkr: row.loanFundedLkr ?? '',
        FundedByLoanId: row.fundedByLoanId ?? '',
        LoanId: row.loanId ?? '',
      }))
      const sheet = XLSX.utils.json_to_sheet(sheetRows)
      const book = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(book, sheet, 'Ledger')
      XLSX.writeFile(book, `accounts-ledger-${from ?? 'all'}-${to ?? 'all'}.xlsx`)
      setBanner({ tone: 'success', text: t('ledger.exportedXlsx') })
    } catch (reason) {
      setBanner({ tone: 'error', text: t(errorMessageKey(reason)) })
    } finally {
      setExporting(false)
    }
  }

  const loading = query.loading && !query.data

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('nav.accounts')}
        subtitle={t('ledger.subtitle')}
        icon="ledger"
        actions={
          <>
            <button
              type="button"
              className="btn-secondary"
              onClick={handleExport}
              disabled={exporting || loading}
            >
              <Icon name="download" className="h-4.5 w-4.5" />
              {exporting ? t('common.loading') : t('ledger.exportXlsx')}
            </button>
            <Link to="/expenses/new" className="btn-accent">
              <Icon name="plus" className="h-4.5 w-4.5" />
              {t('add.addExpense')}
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
      <div className="card animate-fade-up stagger-1 space-y-4 p-4 sm:p-5">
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
              onChange={(event) => setAccountId(event.target.value)}
            >
              <option value="all">{t('ledger.allAccounts')}</option>
              {filterAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                  {accountStatus(account) !== 'active'
                    ? ` (${t(`entity.status.${accountStatus(account)}`)})`
                    : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label text-xs" htmlFor="ledger-type">
              {t('common.type')}
            </label>
            <select
              id="ledger-type"
              className="input"
              value={type}
              onChange={(event) => setType(event.target.value as TypeFilter)}
            >
              <option value="all">{t('common.all')}</option>
              <option value="income">{t('common.income')}</option>
              <option value="expense">{t('common.expenses')}</option>
            </select>
          </div>
          <div>
            <label className="label text-xs" htmlFor="ledger-category">
              {t('common.category')}
            </label>
            <select
              id="ledger-category"
              className="input"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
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
              className="h-4 w-4 rounded border-line accent-primary-container"
              checked={includePreLedger}
              onChange={(event) => setIncludePreLedger(event.target.checked)}
            />
            {t('ledger.showPreLedger')}
          </label>
          <button
            type="button"
            aria-pressed={proofOnly}
            onClick={() => setProofOnly((value) => !value)}
            className={`min-h-10 rounded-full px-3.5 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25 ${
              proofOnly
                ? 'bg-danger text-on-primary'
                : 'bg-subtle text-ink-700 ring-1 ring-line hover:bg-line/60'
            }`}
          >
            {t('logs.noProof')}
          </button>
          <p className="text-xs text-ink-500">{t('ledger.searchAllPeriod')}</p>
        </div>
        {includePreLedger && <Notice tone="warning">{t('ledger.preLedgerNote')}</Notice>}
      </div>

      {loading ? (
        <LoadingState />
      ) : query.error && !query.data ? (
        <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
      ) : (
        <div
          className={`space-y-5 transition-opacity ${query.loading ? 'opacity-60' : ''}`}
          aria-busy={query.loading}
        >
          {query.error && (
            <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
          )}

          {/* One row per account: money in / out / balance. Tap to filter. */}
          <section className="card overflow-hidden">
            <div className="border-b border-line px-4 py-4 sm:px-5">
              <h2 className="font-display text-xl font-medium text-ink-900">
                {t('ledger.summary')}
              </h2>
              <p className="mt-0.5 text-sm text-ink-500">
                {t('ledger.tapAccount')} {t('dashboard.preLedgerNote')}{' '}
                {t('ledger.cashBalanceNote')}
              </p>
            </div>

            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full">
                <thead>
                  <tr>
                    <th className="th">{t('common.account')}</th>
                    <th className="th text-right">{t('ledger.moneyIn')}</th>
                    <th className="th text-right">{t('ledger.moneyOut')}</th>
                    <th className="th text-right">{t('ledger.balance')}</th>
                    <th className="th text-right">{t('ledger.cashBalance')}</th>
                    <th className="th text-right">{t('common.count')}</th>
                    <th className="th text-right">{t('ledger.incomeShare')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {summaryRows.map((row) => {
                    const isTotal = row.accountId === '__total__'
                    const selected = !isTotal && accountId === row.accountId
                    return (
                      <tr
                        key={row.accountId}
                        className={
                          isTotal
                            ? 'bg-subtle font-semibold'
                            : selected
                              ? 'bg-primary-soft'
                              : ''
                        }
                      >
                        <td className="td">
                          {isTotal ? (
                            <span className="font-semibold text-ink-900">{t('ledger.total')}</span>
                          ) : (
                            <button
                              type="button"
                              aria-pressed={selected}
                              onClick={() => tapAccount(row.accountId)}
                              className="min-h-10 rounded-lg px-2 text-left font-medium text-ink-900 underline-offset-4 transition-colors duration-150 hover:text-primary hover:underline focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25"
                            >
                              {row.name}
                              <span className="ml-2 text-xs font-normal text-ink-500">
                                {t(accountTypeLabelKey(row.type))}
                              </span>
                            </button>
                          )}
                        </td>
                        <td className="td tnum text-right font-semibold text-success">
                          {formatLkr(row.income)}
                        </td>
                        <td className="td tnum text-right font-semibold text-danger">
                          {formatLkr(row.expenses)}
                        </td>
                        <td
                          className={`td tnum text-right font-semibold ${
                            row.net < 0 ? 'text-danger' : 'text-ink-900'
                          }`}
                        >
                          {formatLkr(row.net)}
                        </td>
                        <td
                          className={`td tnum text-right font-semibold ${
                            (isTotal
                              ? cashBalances.total
                              : (balanceByAccount.get(row.accountId)?.balance ?? 0)) < 0
                              ? 'text-danger'
                              : 'text-ink-900'
                          }`}
                        >
                          {formatLkr(
                            isTotal
                              ? cashBalances.total
                              : (balanceByAccount.get(row.accountId)?.balance ?? 0),
                          )}
                          {!isTotal &&
                            !balanceByAccount.get(row.accountId)?.hasOpeningBalance && (
                              <span className="block text-[11px] font-normal text-warning">
                                {t('ledger.noOpeningBalance')}
                              </span>
                            )}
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

            {/* Mobile account cards */}
            <div className="divide-y divide-line md:hidden">
              {summaryRows.map((row) => {
                const isTotal = row.accountId === '__total__'
                const selected = !isTotal && accountId === row.accountId
                const body = (
                  <>
                    <span className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-medium text-ink-900">
                        {isTotal ? t('ledger.total') : row.name}
                        {!isTotal && (
                          <span className="ml-2 text-xs font-normal text-ink-500">
                            {t(accountTypeLabelKey(row.type))}
                          </span>
                        )}
                      </span>
                      <span
                        className={`tnum font-display text-lg font-medium ${
                          row.net < 0 ? 'text-danger' : 'text-ink-900'
                        }`}
                      >
                        {formatLkr(row.net)}
                      </span>
                    </span>
                    <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-ink-500">
                      <span>
                        {t('ledger.moneyIn')}:{' '}
                        <span className="tnum font-medium text-success">{formatLkr(row.income)}</span>
                      </span>
                      <span>
                        {t('ledger.moneyOut')}:{' '}
                        <span className="tnum font-medium text-danger">
                          {formatLkr(row.expenses)}
                        </span>
                      </span>
                      <span>
                        {t('ledger.cashBalance')}:{' '}
                        <span className="tnum font-semibold text-ink-900">
                          {formatLkr(
                            isTotal
                              ? cashBalances.total
                              : (balanceByAccount.get(row.accountId)?.balance ?? 0),
                          )}
                        </span>
                        {!isTotal &&
                          !balanceByAccount.get(row.accountId)?.hasOpeningBalance && (
                            <span className="ml-1 text-warning">
                              ({t('ledger.noOpeningBalance')})
                            </span>
                          )}
                      </span>
                      <span className="tnum">
                        {row.count} · {formatPercent(row.incomeSharePct)}
                      </span>
                    </span>
                  </>
                )
                return isTotal ? (
                  <div key={row.accountId} className="bg-subtle p-4">
                    {body}
                  </div>
                ) : (
                  <button
                    key={row.accountId}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => tapAccount(row.accountId)}
                    className={`block w-full p-4 text-left transition-colors duration-150 focus:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-primary/25 ${
                      selected ? 'bg-primary-soft' : 'hover:bg-subtle'
                    }`}
                  >
                    {body}
                  </button>
                )
              })}
            </div>
          </section>

          {/* Transactions for the selected account / filters */}
          <section ref={transactionsRef} className="card scroll-mt-20 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-4 sm:px-5">
              <div>
                <h2 className="font-display text-xl font-medium text-ink-900">
                  {t('ledger.transactions')}
                  {accountId !== 'all' && (
                    <span className="ml-2 text-base text-ink-500">
                      · {accountNames.get(accountId) ?? accountId}
                    </span>
                  )}
                </h2>
                <p className="mt-0.5 text-sm text-ink-500">
                  {t('ledger.pageLabel', { page: safePage + 1 })} {t('common.of')} {pageCount}
                  {' · '}
                  {t('ledger.count', { count: filteredRows.length })}
                </p>
              </div>
              <div className="flex items-center gap-2 print:hidden">
                <button
                  type="button"
                  className="btn-secondary min-h-10 px-3 text-xs"
                  onClick={() => setPageIndex((index) => Math.max(0, index - 1))}
                  disabled={safePage === 0}
                >
                  {t('common.previous')}
                </button>
                <button
                  type="button"
                  className="btn-secondary min-h-10 px-3 text-xs"
                  onClick={() => setPageIndex((index) => Math.min(pageCount - 1, index + 1))}
                  disabled={safePage >= pageCount - 1}
                >
                  {t('common.next')}
                </button>
              </div>
            </div>

            {visibleRows.length === 0 ? (
              <div className="p-4">
                <EmptyState title={t('ledger.empty')} />
              </div>
            ) : (
              <>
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
                          <tr key={row.id} className={excluded ? 'bg-subtle opacity-70' : ''}>
                            <td className="td tnum font-medium text-ink-900">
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
                              {row.source === 'import'
                                ? t('ledger.source.import')
                                : t('ledger.source.app')}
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
                                      to={`/transactions/${row.id}/edit?returnTo=/accounts`}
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
                      <article
                        key={row.id}
                        className={`p-4 ${excluded ? 'bg-subtle opacity-70' : ''}`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="tnum text-sm font-semibold text-ink-900">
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
                          <span className="font-medium">
                            {accountNames.get(row.accountId) ?? row.accountId}
                          </span>
                          {' · '}
                          {row.category}
                        </p>
                        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
                          <p className="tnum text-base font-semibold text-ink-900">
                            {formatLkr(row.amountLkr)}
                          </p>
                          <p
                            className={`tnum text-sm font-medium ${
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
                              {row.source === 'import'
                                ? t('ledger.source.import')
                                : t('ledger.source.app')}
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
                                to={`/transactions/${row.id}/edit?returnTo=/accounts`}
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
              </>
            )}
          </section>
        </div>
      )}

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
