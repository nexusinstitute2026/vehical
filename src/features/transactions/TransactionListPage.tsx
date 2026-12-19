import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import * as XLSX from 'xlsx'
import { useProfile } from '@/app/authContext'
import { usePeriod } from '@/app/periodContext'
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  KpiCard,
  LoadingState,
  PageHeader,
} from '@/components/ui'
import { MonthSelector } from '@/components/MonthSelector'
import { Icon } from '@/components/icons'
import { Notice } from '@/components/Notice'
import { ProofLink } from '@/components/ProofLink'
import { errorMessageKey } from '@/components/errorMessage'
import { useAsyncData } from '@/hooks/useAsync'
import {
  categoryTotals,
  isIncompleteRepayment,
  isRepaymentTxn,
  otherIncomeSplit,
} from '@/domain/ledger'
import { formatBusinessDate } from '@/lib/dates'
import { formatLkr, formatNumber, formatPercent } from '@/lib/format'
import { useI18n } from '@/lib/i18n'
import { accountStatus } from '@/domain/entityStatus'
import { listAccounts } from '@/services/catalog'
import { listLoans } from '@/services/loans'
import { getRepaymentCategories } from '@/services/settings'
import { listTransactionsInRange, softDeleteTransaction } from '@/services/transactions'
import {
  DEFAULT_REPAYMENT_CATEGORIES,
  SEED_CATEGORIES,
  type Account,
  type Loan,
  type Transaction,
  type TxnType,
} from '@/types/models'

export type TransactionListKind = 'expenses' | 'otherIncome'

type Banner = { tone: 'success' | 'info' | 'error'; text: string }

const EMPTY_ACCOUNTS: Account[] = []
const EMPTY_TXNS: Transaction[] = []
const DEFAULT_REPAYMENT_LIST: string[] = [...DEFAULT_REPAYMENT_CATEGORIES]
const EMPTY_LOANS: Loan[] = []
const PAGE_SIZE = 50

/**
 * Phase 4 dedicated pages: Expenses and Other Income share this list.
 * Month selector on top, summary numbers, category breakdown, then the
 * records (table on desktop, cards on mobile). Search covers every record
 * in the selected period, not only the rows currently shown.
 */
export function TransactionListPage({ kind }: { kind: TransactionListKind }) {
  const isExpenses = kind === 'expenses'
  const type: TxnType = isExpenses ? 'expense' : 'income'
  const basePath = isExpenses ? '/expenses' : '/other-income'
  const { t, locale } = useI18n()
  const profile = useProfile()
  const [searchParams, setSearchParams] = useSearchParams()
  const { range } = usePeriod()
  const from = range.from
  const to = range.to

  const [accountId, setAccountId] = useState('all')
  const [category, setCategory] = useState('all')
  const [search, setSearch] = useState('')
  const [includePreLedger, setIncludePreLedger] = useState(false)
  /* Deep link from Home: /expenses?filter=needs-interest (Phase 7). */
  const [needsInterestOnly, setNeedsInterestOnly] = useState(
    () => isExpenses && searchParams.get('filter') === 'needs-interest',
  )
  const [shown, setShown] = useState(PAGE_SIZE)
  const [exporting, setExporting] = useState(false)
  const [banner, setBanner] = useState<Banner | null>(() => {
    if (searchParams.get('created')) return { tone: 'success', text: t('ledger.created') }
    if (searchParams.get('updated')) return { tone: 'success', text: t('ledger.updated') }
    return null
  })

  /* Clear redirect query params after consuming them in initial state. */
  useEffect(() => {
    if (searchParams.has('created') || searchParams.has('updated')) {
      setSearchParams({}, { replace: true })
    }
  }, [searchParams, setSearchParams])

  const query = useAsyncData(async () => {
    const [accounts, txns, repaymentCategories, loans] = await Promise.all([
      listAccounts(true),
      listTransactionsInRange({ from, to }),
      getRepaymentCategories().catch(() => [...DEFAULT_REPAYMENT_CATEGORIES]),
      isExpenses ? listLoans().catch(() => EMPTY_LOANS) : Promise.resolve(EMPTY_LOANS),
    ])
    return { accounts, txns, repaymentCategories, loans }
    // isExpenses is fixed for the page instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to])

  const accounts = query.data?.accounts ?? EMPTY_ACCOUNTS
  const allTxns = query.data?.txns ?? EMPTY_TXNS
  const repaymentCategories = query.data?.repaymentCategories ?? DEFAULT_REPAYMENT_LIST
  const loanNames = useMemo(() => {
    const map = new Map<string, string>()
    for (const loan of query.data?.loans ?? EMPTY_LOANS) map.set(loan.id, loan.name)
    return map
  }, [query.data?.loans])

  // History filter: every status stays filterable, labelled when not active.
  const filterAccounts = accounts
  const accountNames = useMemo(() => {
    const map = new Map<string, string>()
    for (const account of accounts) map.set(account.id, account.name)
    return map
  }, [accounts])
  const accountTypes = useMemo(() => {
    const map = new Map<string, Account['type']>()
    for (const account of accounts) map.set(account.id, account.type)
    return map
  }, [accounts])

  /* Rows for this page: one type; Other Income never shows daily rent. */
  const pageTxns = useMemo(
    () =>
      allTxns.filter(
        (txn) => txn.type === type && (isExpenses || !txn.linkedVehicleLogId),
      ),
    [allTxns, type, isExpenses],
  )

  const categoryOptions = useMemo(() => {
    const set = new Set<string>([...SEED_CATEGORIES[type], ...pageTxns.map((txn) => txn.category)])
    return [...set].filter(Boolean).sort((a, b) => a.localeCompare(b))
  }, [pageTxns, type])

  /* Summary follows the account/category filters, not the search text. */
  const summaryTxns = useMemo(
    () =>
      pageTxns.filter(
        (txn) =>
          (accountId === 'all' || txn.accountId === accountId) &&
          (category === 'all' || txn.category === category) &&
          (!needsInterestOnly || isIncompleteRepayment(txn, repaymentCategories)),
      ),
    [pageTxns, accountId, category, needsInterestOnly, repaymentCategories],
  )

  /* Breakdown ignores the category filter so another category stays tappable. */
  const categories = useMemo(
    () =>
      categoryTotals(
        pageTxns.filter(
          (txn) =>
            (accountId === 'all' || txn.accountId === accountId) &&
            (!needsInterestOnly || isIncompleteRepayment(txn, repaymentCategories)),
        ),
        type,
      ),
    [pageTxns, accountId, type, needsInterestOnly, repaymentCategories],
  )
  const split = useMemo(() => otherIncomeSplit(accounts, summaryTxns), [accounts, summaryTxns])
  const expenseSummary = useMemo(() => {
    let total = 0
    let count = 0
    for (const txn of summaryTxns) {
      if (!txn.includeInAccountsLedger || txn.deletedAt) continue
      if (!Number.isFinite(txn.amountLkr) || txn.amountLkr <= 0) continue
      total += txn.amountLkr
      count += 1
    }
    return { total, count }
  }, [summaryTxns])
  const biggest = categories[0] ?? null

  const visibleRows = useMemo(() => {
    const term = search.trim().toLowerCase()
    return summaryTxns.filter((txn) => {
      if (!includePreLedger && !txn.includeInAccountsLedger) return false
      if (!term) return true
      return (
        (txn.notes ?? '').toLowerCase().includes(term) ||
        txn.category.toLowerCase().includes(term) ||
        (accountNames.get(txn.accountId) ?? txn.accountId).toLowerCase().includes(term)
      )
    })
  }, [summaryTxns, includePreLedger, search, accountNames])

  const shownRows = visibleRows.slice(0, shown)

  function resetShown() {
    setShown(PAGE_SIZE)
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
      query.reload()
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
      if (visibleRows.length === 0) {
        setBanner({ tone: 'info', text: t('ledger.exportEmpty') })
        return
      }
      const sheetRows = visibleRows.map((row) => ({
        Date: row.businessDate,
        Account: row.accountId,
        Type: row.type,
        Category: row.category,
        AmountLkr: row.amountLkr,
        NetImpactLkr: row.netImpactLkr,
        PrincipalLkr: row.principalLkr ?? '',
        InterestLkr: row.interestLkr ?? '',
        LoanId: row.loanId ?? '',
        InLedger: row.includeInAccountsLedger ? 'yes' : 'no',
        Notes: row.notes,
        Proof: row.proofUrl ?? '',
        Source: row.source,
        ID: row.id,
        CashImpactLkr: row.cashImpactLkr ?? '',
        DriverPaidLkr: row.driverPaidLkr ?? '',
        LoanFundedLkr: row.loanFundedLkr ?? '',
        FundedByLoanId: row.fundedByLoanId ?? '',
      }))
      const sheet = XLSX.utils.json_to_sheet(sheetRows)
      const book = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(book, sheet, isExpenses ? 'Expenses' : 'Other Income')
      XLSX.writeFile(book, `${kind}-${from ?? 'all'}-${to ?? 'all'}.xlsx`)
      setBanner({ tone: 'success', text: t('ledger.exportedXlsx') })
    } catch (reason) {
      setBanner({ tone: 'error', text: t(errorMessageKey(reason)) })
    } finally {
      setExporting(false)
    }
  }

  /* Phase 7: repayment rows show their interest/principal split, or that
     the interest still needs entering. */
  const repaymentInfo = (row: Transaction) => {
    if (!isExpenses || !isRepaymentTxn(row, repaymentCategories)) return null
    const loanBadge = row.loanId ? (
      <Badge tone="brand">{loanNames.get(row.loanId) ?? t('txn.repaymentBadge')}</Badge>
    ) : null
    if (row.interestLkr == null) {
      return (
        <>
          {loanBadge}
          <Badge tone="warning">{t('expenses.interestNeeded')}</Badge>
        </>
      )
    }
    return (
      <>
        {loanBadge}
        <span className="tnum text-xs text-ink-500">
          {t('expenses.splitLine', {
            interest: formatLkr(row.interestLkr),
            principal: formatLkr(row.principalLkr ?? row.amountLkr - row.interestLkr),
          })}
        </span>
      </>
    )
  }

  const financingBadge = (row: Transaction) => {
    if (isExpenses) return null
    const accountType = accountTypes.get(row.accountId)
    if (accountType === 'loan') return <Badge tone="warning">{t('common.borrowed')}</Badge>
    if (accountType === 'investment') return <Badge tone="brand">{t('common.investment')}</Badge>
    return null
  }

  const rowActions = (row: Transaction, compact: boolean) =>
    row.linkedVehicleLogId ? (
      <Link
        to={`/daily/${row.linkedVehicleLogId}/edit`}
        title={t('ledger.linkedHint')}
        className={`btn-secondary px-3 text-xs ${compact ? 'min-h-10' : 'min-h-9'}`}
      >
        {t('ledger.linked')}
      </Link>
    ) : (
      <div className="flex gap-1.5">
        <Link
          to={`/transactions/${row.id}/edit?returnTo=${basePath}`}
          className={`btn-secondary px-3 text-xs ${compact ? 'min-h-10' : 'min-h-9'}`}
        >
          {t('common.edit')}
        </Link>
        <button
          type="button"
          className={`btn-ghost px-3 text-xs text-danger hover:bg-danger-soft hover:text-danger ${
            compact ? 'min-h-10' : 'min-h-9'
          }`}
          onClick={() => setDeleteTarget(row)}
        >
          {t('common.delete')}
        </button>
      </div>
    )

  const loading = query.loading && !query.data

  return (
    <div className="space-y-5">
      <PageHeader
        title={t(isExpenses ? 'nav.expenses' : 'nav.otherIncome')}
        subtitle={t(isExpenses ? 'expenses.subtitle' : 'otherIncome.subtitle')}
        icon={isExpenses ? 'receipt' : 'coins'}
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
            <Link to={`${basePath}/new`} className="btn-accent">
              <Icon name="plus" className="h-4.5 w-4.5" />
              {t(isExpenses ? 'add.addExpense' : 'add.addOtherIncome')}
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
        <MonthSelector idPrefix={`${kind}-range`} />
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="label text-xs" htmlFor={`${kind}-account`}>
              {t('common.account')}
            </label>
            <select
              id={`${kind}-account`}
              className="input"
              value={accountId}
              onChange={(event) => {
                setAccountId(event.target.value)
                resetShown()
              }}
            >
              <option value="all">{t('common.all')}</option>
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
            <label className="label text-xs" htmlFor={`${kind}-category`}>
              {t('common.category')}
            </label>
            <select
              id={`${kind}-category`}
              className="input"
              value={category}
              onChange={(event) => {
                setCategory(event.target.value)
                resetShown()
              }}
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
            <label className="label text-xs" htmlFor={`${kind}-search`}>
              {t('common.search')}
            </label>
            <div className="relative">
              <Icon
                name="search"
                className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-400"
              />
              <input
                id={`${kind}-search`}
                type="search"
                className="input pl-11"
                placeholder={t('ledger.searchPlaceholder')}
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value)
                  resetShown()
                }}
              />
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm font-medium text-ink-700">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-line accent-primary-container"
              checked={includePreLedger}
              onChange={(event) => {
                setIncludePreLedger(event.target.checked)
                resetShown()
              }}
            />
            {t('ledger.showPreLedger')}
          </label>
          <p className="text-xs text-ink-500">{t('txnList.searchAll')}</p>
        </div>
        {isExpenses && (
          <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm font-medium text-ink-700">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-line accent-primary-container"
              checked={needsInterestOnly}
              onChange={(event) => {
                setNeedsInterestOnly(event.target.checked)
                resetShown()
              }}
            />
            {t('expenses.needsInterestFilter')}
          </label>
        )}
        {needsInterestOnly && <Notice tone="warning">{t('expenses.needsInterestHelp')}</Notice>}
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

          {/* Summary numbers */}
          {isExpenses ? (
            <section className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 xl:grid-cols-4">
              <KpiCard
                hero
                label={t('expenses.total')}
                value={formatLkr(expenseSummary.total)}
                icon="receipt"
                hint={t('ledger.count', { count: expenseSummary.count })}
              />
              <KpiCard
                label={t('expenses.biggestCategory')}
                value={biggest ? formatLkr(biggest.total) : '—'}
                icon="scale"
                hint={biggest ? `${biggest.category} · ${formatPercent(biggest.sharePct)}` : undefined}
              />
              <KpiCard
                label={t('common.category')}
                value={formatNumber(categories.length, 0)}
                icon="ledger"
              />
              <KpiCard
                label={t('common.count')}
                value={formatNumber(expenseSummary.count, 0)}
                icon="calendar"
              />
            </section>
          ) : (
            <section className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 xl:grid-cols-4">
              <KpiCard
                hero
                label={t('otherIncome.total')}
                value={formatLkr(split.total)}
                icon="coins"
                hint={t('ledger.count', { count: split.count })}
              />
              <KpiCard
                label={t('otherIncome.operating')}
                value={formatLkr(split.operating)}
                tone="positive"
                icon="wallet"
              />
              <KpiCard
                label={t('common.borrowed')}
                value={formatLkr(split.borrowed)}
                icon="scale"
              />
              <KpiCard
                label={t('common.investment')}
                value={formatLkr(split.investment)}
                icon="sparkle"
              />
            </section>
          )}

          {/* Totals by category; tapping a row filters the list. */}
          {categories.length > 0 && (
            <section className="card overflow-hidden">
              <div className="border-b border-line px-4 py-4 sm:px-5">
                <h2 className="font-display text-xl font-medium text-ink-900">
                  {t(isExpenses ? 'expenses.byCategory' : 'otherIncome.byCategory')}
                </h2>
                <p className="mt-0.5 text-sm text-ink-500">{t('dashboard.preLedgerNote')}</p>
              </div>
              <div className="divide-y divide-line">
                {categories.map((row) => {
                  const selected = category === row.category
                  return (
                    <button
                      key={row.category}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        setCategory(selected ? 'all' : row.category)
                        resetShown()
                      }}
                      className={`block w-full px-4 py-3 text-left transition-colors duration-150 focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-600/25 sm:px-5 ${
                        selected ? 'bg-brand-50' : 'hover:bg-subtle'
                      }`}
                    >
                      <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                        <span className="text-sm font-medium text-ink-900">
                          {row.category}
                          <span className="ml-2 text-xs font-normal text-ink-500">
                            {t('ledger.count', { count: row.count })}
                          </span>
                        </span>
                        <span className="tnum text-sm font-semibold text-ink-900">
                          {formatLkr(row.total)}
                          <span className="ml-2 text-xs font-normal text-ink-500">
                            {formatPercent(row.sharePct)}
                          </span>
                        </span>
                      </span>
                      <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-subtle" aria-hidden>
                        <span
                          className={`block h-full rounded-full ${'bg-primary'}`}
                          style={{ width: `${Math.min(100, Math.max(0, row.sharePct))}%` }}
                        />
                      </span>
                    </button>
                  )
                })}
              </div>
            </section>
          )}

          {/* Records */}
          {visibleRows.length === 0 ? (
            <EmptyState
              title={t(isExpenses ? 'expenses.empty' : 'otherIncome.empty')}
              hint={t('ledger.empty')}
            />
          ) : (
            <section className="card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-4 sm:px-5">
                <h2 className="font-display text-xl font-medium text-ink-900">
                  {t('ledger.transactions')}
                </h2>
                <p className="text-sm text-ink-500">
                  {t('txnList.showing', {
                    shown: shownRows.length,
                    count: visibleRows.length,
                  })}
                </p>
              </div>

              {/* Desktop table */}
              <div className="hidden md:block">
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className="th">{t('common.date')}</th>
                      <th className="th">{t('common.category')}</th>
                      <th className="th">{t('common.account')}</th>
                      <th className="th text-right">{t('common.amount')}</th>
                      <th className="th">{t('common.notes')}</th>
                      <th className="th">{t('common.proof')}</th>
                      <th className="th text-right">{t('common.actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {shownRows.map((row) => {
                      const excluded = !row.includeInAccountsLedger
                      return (
                        <tr key={row.id} className={excluded ? 'bg-subtle opacity-70' : ''}>
                          <td className="td tnum font-medium text-ink-900">
                            {formatBusinessDate(row.businessDate, locale)}
                          </td>
                          <td className="td">
                            <span className="flex flex-wrap items-center gap-1.5">
                              {row.category}
                              {financingBadge(row)}
                              {repaymentInfo(row)}
                              {excluded && <Badge tone="warning">{t('ledger.excluded')}</Badge>}
                            </span>
                          </td>
                          <td className="td">{accountNames.get(row.accountId) ?? row.accountId}</td>
                          <td
                            className={`td tnum text-right font-semibold ${
                              isExpenses ? 'text-danger' : 'text-success'
                            }`}
                          >
                            {formatLkr(row.amountLkr)}
                          </td>
                          <td className="td max-w-[220px] truncate" title={row.notes}>
                            {row.notes || '—'}
                          </td>
                          <td className="td">
                            <ProofLink url={row.proofUrl} />
                          </td>
                          <td className="td text-right">
                            <div className="flex items-center justify-end">
                              {rowActions(row, false)}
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
                {shownRows.map((row) => {
                  const excluded = !row.includeInAccountsLedger
                  return (
                    <article key={row.id} className={`p-4 ${excluded ? 'bg-subtle opacity-70' : ''}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="tnum text-sm font-semibold text-ink-900">
                          {formatBusinessDate(row.businessDate, locale)}
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {financingBadge(row)}
                          {excluded && <Badge tone="warning">{t('ledger.excluded')}</Badge>}
                        </div>
                      </div>
                      <p className="mt-1 text-sm text-ink-700">
                        <span className="font-medium">{row.category}</span>
                        {' · '}
                        {accountNames.get(row.accountId) ?? row.accountId}
                      </p>
                      {repaymentInfo(row) && <p className="mt-1">{repaymentInfo(row)}</p>}
                      <p
                        className={`tnum mt-2 text-base font-semibold ${
                          isExpenses ? 'text-danger' : 'text-success'
                        }`}
                      >
                        {formatLkr(row.amountLkr)}
                      </p>
                      {row.notes && <p className="mt-1 text-xs text-ink-700">{row.notes}</p>}
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                        <ProofLink url={row.proofUrl} />
                        {rowActions(row, true)}
                      </div>
                    </article>
                  )
                })}
              </div>

              {visibleRows.length > shownRows.length && (
                <div className="border-t border-line p-4 text-center">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setShown((value) => value + PAGE_SIZE)}
                  >
                    {t('txnList.showMore')}
                  </button>
                </div>
              )}
            </section>
          )}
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
