import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useProfile } from '@/app/authContext'
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  KpiCard,
  LoadingState,
  PageHeader,
} from '@/components/ui'
import { Icon } from '@/components/icons'
import { Notice, type NoticeTone } from '@/components/Notice'
import { errorMessageKey } from '@/components/errorMessage'
import { useAsyncData } from '@/hooks/useAsync'
import {
  filterLoans,
  loanPayments,
  loanProgress,
  loanRepaymentType,
  type LoanStatusFilter,
} from '@/domain/loans'
import { isRepaymentTxn } from '@/domain/ledger'
import { fieldErrors, loanInputSchema, parseNumberInput } from '@/domain/schemas'
import { formatBusinessDate, todayBusinessDate } from '@/lib/dates'
import { formatLkr, formatNumber, formatPercent } from '@/lib/format'
import { useI18n } from '@/lib/i18n'
import {
  createLoan,
  listLoans,
  setLoanActive,
  softDeleteLoan,
  updateLoan,
} from '@/services/loans'
import { listAccounts } from '@/services/catalog'
import { getRepaymentCategories } from '@/services/settings'
import {
  listTransactionsInRange,
  listUsedCategories,
  setTransactionLoan,
} from '@/services/transactions'
import {
  DEFAULT_REPAYMENT_CATEGORIES,
  SEED_CATEGORIES,
  type Loan,
  type LoanInterestType,
  type LoanRepaymentType,
  type Transaction,
} from '@/types/models'

type Banner = { tone: NoticeTone; text: string }

const EMPTY_LOANS: Loan[] = []
const EMPTY_TXNS: Transaction[] = []
const DEFAULT_REPAYMENT_LIST: string[] = [...DEFAULT_REPAYMENT_CATEGORIES]
const HISTORY_PREVIEW = 6

function FieldError({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p role="alert" className="mt-1 text-xs font-medium text-danger">
      {message}
    </p>
  )
}

/* ------------------------------------------------------------------ form */

function LoanForm({
  loan,
  categoryOptions,
  defaultCategory,
  onSaved,
  onCancel,
  onError,
}: {
  loan: Loan | null
  categoryOptions: string[]
  defaultCategory: string
  onSaved: () => void
  onCancel: () => void
  onError: (message: string) => void
}) {
  const { t } = useI18n()
  const profile = useProfile()
  const [name, setName] = useState(() => loan?.name ?? '')
  const [lender, setLender] = useState(() => loan?.lender ?? '')
  const [amountBorrowed, setAmountBorrowed] = useState(() =>
    loan ? String(loan.amountBorrowedLkr) : '',
  )
  const [startDate, setStartDate] = useState(() => loan?.startDate ?? todayBusinessDate())
  const [repaymentType, setRepaymentType] = useState<LoanRepaymentType>(() =>
    loan ? loanRepaymentType(loan) : 'flexible',
  )
  const [interestType, setInterestType] = useState<LoanInterestType>(
    () => loan?.interestType ?? 'per_payment',
  )
  const [installment, setInstallment] = useState(() =>
    loan?.monthlyInstallmentLkr != null ? String(loan.monthlyInstallmentLkr) : '',
  )
  const [dueDay, setDueDay] = useState(() =>
    loan?.dueDayOfMonth != null ? String(loan.dueDayOfMonth) : '',
  )
  const [termMonths, setTermMonths] = useState(() =>
    loan?.termMonths != null ? String(loan.termMonths) : '',
  )
  const [paidBeforeApp, setPaidBeforeApp] = useState(() =>
    loan ? String(loan.paidBeforeAppLkr) : '0',
  )
  const [category, setCategory] = useState(() => loan?.category || defaultCategory)
  const [notes, setNotes] = useState(() => loan?.notes ?? '')
  const [isActive, setIsActive] = useState(() => loan?.isActive !== false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  const options = useMemo(() => {
    const set = new Set(categoryOptions)
    if (category) set.add(category)
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [categoryOptions, category])

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    const candidate = {
      name,
      lender,
      amountBorrowedLkr: parseNumberInput(amountBorrowed) ?? Number.NaN,
      startDate,
      repaymentType,
      interestType,
      monthlyInstallmentLkr:
        repaymentType === 'fixed' ? (parseNumberInput(installment) ?? Number.NaN) : null,
      dueDayOfMonth:
        repaymentType === 'fixed' ? (parseNumberInput(dueDay) ?? Number.NaN) : null,
      termMonths:
        repaymentType === 'fixed' ? (parseNumberInput(termMonths) ?? Number.NaN) : null,
      paidBeforeAppLkr: parseNumberInput(paidBeforeApp) ?? Number.NaN,
      category,
      notes,
      isActive,
    }
    const parsed = loanInputSchema.safeParse(candidate)
    if (!parsed.success) {
      const raw = fieldErrors(parsed.error)
      const map: Record<string, string> = {
        name: t('loans.nameRequired'),
        amountBorrowedLkr: t('loans.amountInvalid'),
        startDate: t('txn.dateInvalid'),
        monthlyInstallmentLkr: t('loans.installmentInvalid'),
        dueDayOfMonth: t('loans.dueDayInvalid'),
        termMonths: t('loans.termInvalid'),
        paidBeforeAppLkr: t('loans.paidBeforeInvalid'),
      }
      const next: Record<string, string> = {}
      for (const key of Object.keys(raw)) next[key] = map[key] ?? t('error.invalid')
      setErrors(next)
      return
    }
    setErrors({})
    setSaving(true)
    try {
      if (loan) await updateLoan(loan.id, parsed.data, profile.uid)
      else await createLoan(parsed.data, profile.uid)
      onSaved()
    } catch (reason) {
      onError(t(errorMessageKey(reason, 'loans.saveError')))
    } finally {
      setSaving(false)
    }
  }

  const numberField = (
    id: string,
    label: string,
    value: string,
    setValue: (value: string) => void,
    errorKey: string,
    help?: string,
  ) => (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        className="input tnum"
        value={value}
        aria-describedby={help ? `${id}-help` : undefined}
        onChange={(event) => {
          setValue(event.target.value)
          setErrors((prev) => ({ ...prev, [errorKey]: '' }))
        }}
      />
      {help && (
        <p id={`${id}-help`} className="mt-1 text-xs text-ink-500">
          {help}
        </p>
      )}
      <FieldError message={errors[errorKey]} />
    </div>
  )

  return (
    <form onSubmit={onSubmit} noValidate className="card space-y-4 p-4 sm:p-6">
      <h2 className="font-display text-xl font-medium text-ink-900">
        {loan ? t('loans.edit') : t('loans.add')}
      </h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="loan-repayment-type">
            {t('loans.repaymentType')}
          </label>
          <select
            id="loan-repayment-type"
            className="input"
            value={repaymentType}
            onChange={(event) => setRepaymentType(event.target.value as LoanRepaymentType)}
          >
            <option value="fixed">{t('loans.typeFixed')}</option>
            <option value="flexible">{t('loans.typeFlexible')}</option>
            <option value="one_time">{t('loans.typeOneTime')}</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="loan-interest-type">
            {t('loans.interestType')}
          </label>
          <select
            id="loan-interest-type"
            className="input"
            value={interestType}
            onChange={(event) => setInterestType(event.target.value as LoanInterestType)}
          >
            <option value="none">{t('loans.interestNone')}</option>
            <option value="per_payment">{t('loans.interestPerPayment')}</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="loan-name">
            {t('loans.name')}
          </label>
          <input
            id="loan-name"
            type="text"
            className="input"
            maxLength={80}
            placeholder={t('loans.namePlaceholder')}
            value={name}
            onChange={(event) => {
              setName(event.target.value)
              setErrors((prev) => ({ ...prev, name: '' }))
            }}
          />
          <FieldError message={errors.name} />
        </div>
        <div>
          <label className="label" htmlFor="loan-lender">
            {t('loans.lender')}
          </label>
          <input
            id="loan-lender"
            type="text"
            className="input"
            maxLength={80}
            value={lender}
            onChange={(event) => setLender(event.target.value)}
          />
        </div>
        {numberField(
          'loan-amount',
          t('loans.amountBorrowed'),
          amountBorrowed,
          setAmountBorrowed,
          'amountBorrowedLkr',
        )}
        <div>
          <label className="label" htmlFor="loan-start">
            {t('loans.startDate')}
          </label>
          <input
            id="loan-start"
            type="date"
            className="input"
            value={startDate}
            onChange={(event) => {
              setStartDate(event.target.value)
              setErrors((prev) => ({ ...prev, startDate: '' }))
            }}
          />
          <FieldError message={errors.startDate} />
        </div>
        {repaymentType === 'fixed' &&
          numberField(
            'loan-installment',
          t('loans.installment'),
          installment,
          setInstallment,
          'monthlyInstallmentLkr',
        )}
        {numberField(
          'loan-due-day',
          t('loans.dueDay'),
          dueDay,
          setDueDay,
          'dueDayOfMonth',
            t('loans.dueDayHelp'),
          )}
        {repaymentType === 'fixed' &&
          numberField(
            'loan-term',
          t('loans.termMonths'),
          termMonths,
          setTermMonths,
            'termMonths',
          )}
        {numberField(
          'loan-paid-before',
          t('loans.paidBeforeApp'),
          paidBeforeApp,
          setPaidBeforeApp,
          'paidBeforeAppLkr',
          t('loans.paidBeforeAppHelp'),
        )}
        <div>
          <label className="label" htmlFor="loan-category">
            {t('loans.category')}
          </label>
          <select
            id="loan-category"
            className="input"
            value={category}
            aria-describedby="loan-category-help"
            onChange={(event) => setCategory(event.target.value)}
          >
            {options.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
          <p id="loan-category-help" className="mt-1 text-xs text-ink-500">
            {t('loans.categoryHelp')}
          </p>
        </div>
        <label className="flex min-h-12 cursor-pointer items-center gap-3 self-end text-sm font-medium text-ink-900">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-line accent-primary-container"
            checked={isActive}
            onChange={(event) => setIsActive(event.target.checked)}
          />
          {t('loans.active')}
        </label>
      </div>
      <div>
        <label className="label" htmlFor="loan-notes">
          {t('txn.notes')}
        </label>
        <textarea
          id="loan-notes"
          rows={2}
          className="input min-h-16 resize-y"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
      </div>
      <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
        <button type="button" className="btn-secondary" onClick={onCancel} disabled={saving}>
          {t('common.cancel')}
        </button>
        <button type="submit" className="btn-primary sm:min-w-36" disabled={saving}>
          {saving ? t('common.saving') : t('common.save')}
        </button>
      </div>
    </form>
  )
}

/* ------------------------------------------------------------------ card */

function LoanCard({
  loan,
  transactions,
  unlinkedRepayments,
  unlinkedIncome,
  repaymentCategories,
  today,
  onEdit,
  onDelete,
  onChanged,
  setBanner,
}: {
  loan: Loan
  transactions: Transaction[]
  unlinkedRepayments: Transaction[]
  unlinkedIncome: Transaction[]
  repaymentCategories: string[]
  today: string
  onEdit: () => void
  onDelete: () => void
  onChanged: () => void
  setBanner: (banner: Banner | null) => void
}) {
  const { t, locale } = useI18n()
  const profile = useProfile()
  const [showAllHistory, setShowAllHistory] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkIncomeOpen, setLinkIncomeOpen] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [linking, setLinking] = useState(false)

  const progress = useMemo(
    () => loanProgress(loan, transactions, today),
    [loan, transactions, today],
  )
  const payments = useMemo(
    () => loanPayments(loan.id, transactions),
    [loan.id, transactions],
  )
  const shownPayments = showAllHistory ? payments : payments.slice(0, HISTORY_PREVIEW)

  const repaymentType = loanRepaymentType(loan)
  const payCategory = loan.category || repaymentCategories[0] || DEFAULT_REPAYMENT_CATEGORIES[0]
  const payParams = new URLSearchParams({
    loanId: loan.id,
    category: payCategory,
    returnTo: '/loans',
    remaining: String(Math.max(0, progress.remaining)),
  })
  if (loan.interestType === 'none') payParams.set('interest', '0')
  if (repaymentType === 'fixed' && (loan.monthlyInstallmentLkr ?? 0) > 0) {
    payParams.set('amount', String(loan.monthlyInstallmentLkr))
  }
  const settleParams = new URLSearchParams(payParams)
  if (progress.remaining > 0) settleParams.set('amount', String(progress.remaining))
  const receivedParams = new URLSearchParams({
    loanId: loan.id,
    category: 'LOAN',
    returnTo: '/loans',
  })
  const proceedsStillToRecord = progress.borrowed - progress.proceedsReceived - progress.fundedDirectly
  if (proceedsStillToRecord > 0) receivedParams.set('amount', String(proceedsStillToRecord))

  const [togglingActive, setTogglingActive] = useState(false)
  async function toggleActive() {
    setTogglingActive(true)
    setBanner(null)
    try {
      const next = loan.isActive === false
      await setLoanActive(loan.id, next, profile.uid)
      setBanner({
        tone: 'success',
        text: t(next ? 'loans.reactivated' : 'loans.deactivated'),
      })
      onChanged()
    } catch (reason) {
      setBanner({ tone: 'error', text: t(errorMessageKey(reason, 'loans.saveError')) })
    } finally {
      setTogglingActive(false)
    }
  }

  async function linkSelected() {
    if (selected.length === 0) return
    setLinking(true)
    setBanner(null)
    try {
      for (const txnId of selected) {
        await setTransactionLoan(txnId, loan.id, profile.uid)
      }
      setSelected([])
      setLinkOpen(false)
      setLinkIncomeOpen(false)
      setBanner({ tone: 'success', text: t('loans.linkedDone') })
      onChanged()
    } catch (reason) {
      setBanner({ tone: 'error', text: t(errorMessageKey(reason, 'loans.linkError')) })
    } finally {
      setLinking(false)
    }
  }

  const stat = (label: string, value: string, valueClass = 'text-ink-900') => (
    <div className="min-w-0">
      <dt className="text-xs font-medium uppercase tracking-wide text-ink-500">{label}</dt>
      <dd className={`tnum mt-0.5 break-words text-sm font-semibold ${valueClass}`}>{value}</dd>
    </div>
  )

  return (
    <article className="card-interactive animate-fade-up space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words font-display text-xl font-medium text-ink-900">
            {loan.name}
          </h2>
          <p className="mt-0.5 text-sm text-ink-500">
            {[loan.lender, t('loans.started', { date: formatBusinessDate(loan.startDate, locale) })]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <p className="tnum mt-0.5 text-sm text-ink-500">
            {repaymentType === 'fixed'
              ? t('loans.installmentLine', {
                  amount: formatLkr(loan.monthlyInstallmentLkr ?? 0),
                  day: loan.dueDayOfMonth ?? '—',
                })
              : repaymentType === 'flexible'
                ? t('loans.flexibleLine')
                : t('loans.oneTimeLine')}
            {loan.interestType === 'none' ? ` · ${t('loans.noInterestLine')}` : ''}
          </p>
        </div>
        {loan.isActive === false ? (
          <Badge tone="neutral">{t('settings.inactive')}</Badge>
        ) : progress.remaining <= 0 ? (
          <Badge tone="brand">{t('loans.settled')}</Badge>
        ) : progress.overdue ? (
          <Badge tone="danger">{t('loans.overdue')}</Badge>
        ) : (
          <Badge tone="brand">{t('settings.active')}</Badge>
        )}
      </div>

      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-ink-500">
          {t('loans.remaining')}
        </p>
        <p className="tnum mt-0.5 break-words font-display text-3xl font-medium text-ink-900">
          {formatLkr(progress.remaining)}
        </p>
        <div
          className="mt-2 h-2 overflow-hidden rounded-full bg-subtle"
          role="progressbar"
          aria-label={`${t('loans.paid')} ${formatPercent(progress.progressPct)}`}
          aria-valuenow={Math.round(progress.progressPct)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className="h-full rounded-full bg-primary"
            style={{ width: `${progress.progressPct}%` }}
          />
        </div>
        <p className="tnum mt-1 text-xs text-ink-500">
          {formatPercent(progress.progressPct)} · {t('loans.paid')} {formatLkr(progress.paid)}
          {progress.paidBeforeApp > 0 &&
            ` (${t('loans.paidBeforeLine', { amount: formatLkr(progress.paidBeforeApp) })})`}
        </p>
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {stat(t('loans.borrowed'), formatLkr(progress.borrowed))}
        {stat(t('loans.paid'), formatLkr(progress.paid))}
        {stat(
          t('loans.nextDue'),
          progress.nextDueDate ? formatBusinessDate(progress.nextDueDate, locale) : '—',
          progress.overdue ? 'text-danger' : 'text-ink-900',
        )}
        {stat(
          t('loans.monthsLeft'),
          progress.monthsLeft === null ? '—' : formatNumber(progress.monthsLeft, 0),
        )}
        {stat(t('loans.interestPaid'), formatLkr(progress.interestPaid))}
        {stat(t('loans.proceedsReceived'), formatLkr(progress.proceedsReceived))}
        {progress.fundedDirectly > 0 &&
          stat(t('loans.fundedDirectly'), formatLkr(progress.fundedDirectly))}
      </dl>

      {progress.overpaidBy > 0 && (
        <Notice tone="warning">
          {t('loans.overpaid', { amount: formatLkr(progress.overpaidBy) })}
        </Notice>
      )}
      {progress.incompletePayments > 0 && (
        <Notice tone="warning">
          {t('loans.incompletePayments', { count: progress.incompletePayments })}
        </Notice>
      )}
      {loan.notes && <p className="text-sm text-ink-700">{loan.notes}</p>}

      <div className="flex flex-wrap gap-2">
        {progress.remaining > 0 && (
          <Link to={`/expenses/new?${payParams.toString()}`} className="btn-primary">
            <Icon name="coins" className="h-4.5 w-4.5" />
            {repaymentType === 'fixed'
              ? t('loans.payInstallment')
              : repaymentType === 'one_time'
                ? t('loans.settle')
                : t('loans.payAmount')}
          </Link>
        )}
        {progress.remaining > 0 && repaymentType !== 'one_time' && (
          <Link to={`/expenses/new?${settleParams.toString()}`} className="btn-secondary">
            {t('loans.settle')}
          </Link>
        )}
        <Link to={`/other-income/new?${receivedParams.toString()}`} className="btn-secondary">
          {t('loans.moneyReceived')}
        </Link>
        <button type="button" className="btn-secondary" onClick={onEdit}>
          {t('common.edit')}
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={togglingActive}
          onClick={() => void toggleActive()}
        >
          {loan.isActive === false ? t('loans.reactivate') : t('loans.deactivate')}
        </button>
        <button
          type="button"
          className="btn-secondary"
          aria-expanded={linkOpen}
          onClick={() => setLinkOpen((open) => !open)}
        >
          {t('loans.linkOld')}
        </button>
        <button
          type="button"
          className="btn-secondary"
          aria-expanded={linkIncomeOpen}
          onClick={() => setLinkIncomeOpen((open) => !open)}
        >
          {t('loans.linkOldIncome')}
        </button>
        <button
          type="button"
          className="btn-ghost text-danger hover:bg-danger-soft hover:text-danger"
          onClick={onDelete}
        >
          {t('common.delete')}
        </button>
      </div>

      {linkOpen && (
        <div className="space-y-3 rounded-xl border border-line bg-subtle p-4">
          <p className="text-sm text-ink-700">{t('loans.linkOldHelp')}</p>
          {unlinkedRepayments.length === 0 ? (
            <p className="text-sm text-ink-500">{t('loans.noUnlinked')}</p>
          ) : (
            <>
              <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-lg border border-line bg-surface">
                {unlinkedRepayments.map((txn) => (
                  <li key={txn.id}>
                    <label className="flex min-h-12 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                      <input
                        type="checkbox"
                        className="h-4 w-4 shrink-0 rounded border-line accent-primary-container"
                        checked={selected.includes(txn.id)}
                        aria-label={`${txn.category} ${formatBusinessDate(txn.businessDate, locale)} ${formatLkr(txn.amountLkr)}`}
                        onChange={(event) =>
                          setSelected((prev) =>
                            event.target.checked
                              ? [...prev, txn.id]
                              : prev.filter((id) => id !== txn.id),
                          )
                        }
                      />
                      <span className="tnum shrink-0 text-ink-500">
                        {formatBusinessDate(txn.businessDate, locale)}
                      </span>
                      <span className="min-w-0 flex-1 font-medium text-ink-900">
                        {txn.category}
                      </span>
                      {txn.interestLkr == null && (
                        <Badge tone="warning">{t('expenses.interestNeeded')}</Badge>
                      )}
                      <span className="tnum font-semibold text-ink-900">
                        {formatLkr(txn.amountLkr)}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="btn-primary"
                disabled={selected.length === 0 || linking}
                onClick={() => void linkSelected()}
              >
                {linking
                  ? t('common.saving')
                  : t('loans.linkSelected', { count: selected.length })}
              </button>
            </>
          )}
        </div>
      )}

      {linkIncomeOpen && (
        <div className="space-y-3 rounded-xl border border-line bg-subtle p-4">
          <p className="text-sm text-ink-700">{t('loans.linkOldIncomeHelp')}</p>
          {unlinkedIncome.length === 0 ? (
            <p className="text-sm text-ink-500">{t('loans.noUnlinked')}</p>
          ) : (
            <>
              <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-lg border border-line bg-surface">
                {unlinkedIncome.map((txn) => (
                  <li key={txn.id}>
                    <label className="flex min-h-12 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                      <input
                        type="checkbox"
                        className="h-4 w-4 shrink-0 rounded border-line accent-primary-container"
                        checked={selected.includes(txn.id)}
                        aria-label={`${txn.category} ${formatBusinessDate(txn.businessDate, locale)} ${formatLkr(txn.amountLkr)}`}
                        onChange={(event) =>
                          setSelected((prev) =>
                            event.target.checked
                              ? [...prev, txn.id]
                              : prev.filter((id) => id !== txn.id),
                          )
                        }
                      />
                      <span className="tnum shrink-0 text-ink-500">
                        {formatBusinessDate(txn.businessDate, locale)}
                      </span>
                      <span className="min-w-0 flex-1 font-medium text-ink-900">{txn.category}</span>
                      <span className="tnum font-semibold text-ink-900">{formatLkr(txn.amountLkr)}</span>
                    </label>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="btn-primary"
                disabled={selected.length === 0 || linking}
                onClick={() => void linkSelected()}
              >
                {linking ? t('common.saving') : t('loans.linkSelected', { count: selected.length })}
              </button>
            </>
          )}
        </div>
      )}

      <div>
        <h3 className="font-display text-lg font-medium text-ink-900">
          {t('loans.paymentHistory')}
        </h3>
        {payments.length === 0 ? (
          <p className="mt-1 text-sm text-ink-500">{t('loans.noPayments')}</p>
        ) : (
          <>
            <ul className="mt-2 divide-y divide-line">
              {shownPayments.map((payment) => (
                <li
                  key={payment.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm"
                >
                  <span className="tnum shrink-0 text-ink-500">
                    {formatBusinessDate(payment.businessDate, locale)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="font-medium text-ink-900">{payment.category}</span>
                    {payment.interestLkr != null ? (
                      <span className="tnum block text-xs text-ink-500">
                        {t('expenses.splitLine', {
                          interest: formatLkr(payment.interestLkr),
                          principal: formatLkr(
                            payment.principalLkr ??
                              payment.amountLkr - payment.interestLkr,
                          ),
                        })}
                      </span>
                    ) : (
                      <span className="mt-0.5 block">
                        <Badge tone="warning">{t('expenses.interestNeeded')}</Badge>
                      </span>
                    )}
                  </span>
                  <span className="tnum font-semibold text-ink-900">
                    {formatLkr(payment.amountLkr)}
                  </span>
                  <Link
                    to={`/transactions/${payment.id}/edit?returnTo=/loans`}
                    className="btn-secondary min-h-9 px-3 text-xs"
                  >
                    {t('common.edit')}
                  </Link>
                </li>
              ))}
            </ul>
            {payments.length > HISTORY_PREVIEW && (
              <button
                type="button"
                className="btn-ghost mt-1 min-h-10 px-2 text-sm"
                aria-expanded={showAllHistory}
                onClick={() => setShowAllHistory((open) => !open)}
              >
                {showAllHistory
                  ? t('loans.showLess')
                  : t('loans.showAllPayments', { count: payments.length })}
              </button>
            )}
          </>
        )}
      </div>
    </article>
  )
}

/* ------------------------------------------------------------------ page */

/**
 * Loans (Phase 8, spec section 8). Admin/manager only; drivers never see
 * this page or the loans collection. Remaining is calculated from linked
 * repayment principal, never stored.
 */
export function LoansPage() {
  const { t } = useI18n()
  const profile = useProfile()
  const [searchParams, setSearchParams] = useSearchParams()
  const today = todayBusinessDate()
  const [banner, setBanner] = useState<Banner | null>(() => {
    if (searchParams.get('created')) return { tone: 'success', text: t('ledger.created') }
    if (searchParams.get('updated')) return { tone: 'success', text: t('ledger.updated') }
    return null
  })
  const [formLoan, setFormLoan] = useState<Loan | 'new' | null>(null)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<LoanStatusFilter>('all')
  const [deleteTarget, setDeleteTarget] = useState<Loan | null>(null)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    if (searchParams.has('created') || searchParams.has('updated')) {
      setSearchParams({}, { replace: true })
    }
  }, [searchParams, setSearchParams])

  const query = useAsyncData(async () => {
    const [loans, transactions, repaymentCategories, usedCategories, accounts] = await Promise.all([
      listLoans(),
      listTransactionsInRange({ from: null, to: null }),
      getRepaymentCategories().catch(() => [...DEFAULT_REPAYMENT_CATEGORIES]),
      listUsedCategories().catch(() => ({ income: [] as string[], expense: [] as string[] })),
      listAccounts(true).catch(() => []),
    ])
    return { loans, transactions, repaymentCategories, usedCategories, accounts }
  }, [])

  const loans = query.data?.loans ?? EMPTY_LOANS
  const transactions = query.data?.transactions ?? EMPTY_TXNS
  const repaymentCategories = query.data?.repaymentCategories ?? DEFAULT_REPAYMENT_LIST
  const categoryOptions = useMemo(
    () =>
      [
        ...new Set([
          ...repaymentCategories,
          ...SEED_CATEGORIES.expense,
          ...(query.data?.usedCategories.expense ?? []),
        ]),
      ].sort((a, b) => a.localeCompare(b)),
    [repaymentCategories, query.data?.usedCategories.expense],
  )

  const unlinkedRepayments = useMemo(
    () =>
      transactions.filter(
        (txn) =>
          !txn.loanId &&
          !txn.linkedVehicleLogId &&
          isRepaymentTxn(txn, repaymentCategories),
      ),
    [transactions, repaymentCategories],
  )

  const unlinkedIncome = useMemo(() => {
    const loanAccountIds = new Set(
      (query.data?.accounts ?? []).filter((a) => a.type === 'loan').map((a) => a.id),
    )
    return transactions.filter(
      (txn) =>
        txn.type === 'income' &&
        !txn.loanId &&
        !txn.linkedVehicleLogId &&
        (loanAccountIds.has(txn.accountId) || /loan/i.test(txn.category)),
    )
  }, [transactions, query.data?.accounts])

  const totals = useMemo(() => {
    let borrowed = 0
    let paid = 0
    let remaining = 0
    for (const loan of loans) {
      if (loan.isActive === false) continue
      const progress = loanProgress(loan, transactions, today)
      borrowed += progress.borrowed
      paid += progress.paid
      remaining += progress.remaining
    }
    return { borrowed, paid, remaining }
  }, [loans, transactions, today])

  async function confirmDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    setBanner(null)
    try {
      await softDeleteLoan(deleteTarget.id, profile.uid)
      setDeleteTarget(null)
      setBanner({ tone: 'success', text: t('loans.deleted') })
      query.reload()
    } catch (reason) {
      setDeleteTarget(null)
      setBanner({ tone: 'error', text: t(errorMessageKey(reason, 'loans.saveError')) })
    } finally {
      setDeleting(false)
    }
  }

  const visibleLoans = useMemo(
    () => filterLoans(loans, search, statusFilter),
    [loans, search, statusFilter],
  )

  const loading = query.loading && !query.data

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('nav.loans')}
        subtitle={t('loans.subtitle')}
        icon="scale"
        actions={
          <button
            type="button"
            className="btn-accent"
            onClick={() => setFormLoan('new')}
          >
            <Icon name="plus" className="h-4.5 w-4.5" />
            {t('loans.add')}
          </button>
        }
      />

      {banner && (
        <Notice tone={banner.tone} onDismiss={() => setBanner(null)}>
          {banner.text}
        </Notice>
      )}

      {formLoan !== null && (
        <LoanForm
          key={formLoan === 'new' ? 'new' : formLoan.id}
          loan={formLoan === 'new' ? null : formLoan}
          categoryOptions={categoryOptions}
          defaultCategory={repaymentCategories[0] ?? DEFAULT_REPAYMENT_CATEGORIES[0]}
          onSaved={() => {
            setFormLoan(null)
            setBanner({ tone: 'success', text: t('loans.saved') })
            query.reload()
          }}
          onCancel={() => setFormLoan(null)}
          onError={(text) => setBanner({ tone: 'error', text })}
        />
      )}

      {loading ? (
        <LoadingState />
      ) : query.error && !query.data ? (
        <ErrorState message={t('loans.loadError')} onRetry={query.reload} />
      ) : loans.length === 0 ? (
        formLoan === null && (
          <div className="space-y-4">
            <EmptyState title={t('loans.empty')} hint={t('loans.emptyHint')} />
            <div className="text-center">
              <button
                type="button"
                className="btn-primary"
                onClick={() => setFormLoan('new')}
              >
                <Icon name="plus" className="h-4.5 w-4.5" />
                {t('loans.add')}
              </button>
            </div>
          </div>
        )
      ) : (
        <div
          className={`space-y-5 transition-opacity ${query.loading ? 'opacity-60' : ''}`}
          aria-busy={query.loading}
        >
          {query.error && (
            <ErrorState message={t(errorMessageKey(query.error))} onRetry={query.reload} />
          )}
          <div className="card grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
            <div>
              <label className="label text-xs" htmlFor="loans-search">
                {t('common.search')}
              </label>
              <input
                id="loans-search"
                type="search"
                className="input"
                placeholder={t('loans.searchPlaceholder')}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <div>
              <label className="label text-xs" htmlFor="loans-status-filter">
                {t('common.status')}
              </label>
              <select
                id="loans-status-filter"
                className="input"
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value as LoanStatusFilter)}
              >
                <option value="all">{t('common.all')}</option>
                <option value="active">{t('settings.active')}</option>
                <option value="inactive">{t('settings.inactive')}</option>
              </select>
            </div>
          </div>

          <section className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-3">
            <KpiCard
              label={t('loans.totalBorrowed')}
              value={formatLkr(totals.borrowed)}
              icon="scale"
            />
            <KpiCard label={t('loans.totalPaid')} value={formatLkr(totals.paid)} icon="coins" />
            <KpiCard
              hero
              label={t('loans.totalRemaining')}
              value={formatLkr(totals.remaining)}
              tone={totals.remaining > 0 ? 'negative' : 'positive'}
              icon="ledger"
            />
          </section>

          {visibleLoans.length === 0 ? (
            <EmptyState title={t('loans.noMatches')} />
          ) : (
          <div className="grid gap-4 xl:grid-cols-2">
            {visibleLoans.map((loan) => (
              <LoanCard
                key={loan.id}
                loan={loan}
                transactions={transactions}
                unlinkedRepayments={unlinkedRepayments}
                unlinkedIncome={unlinkedIncome}
                repaymentCategories={repaymentCategories}
                today={today}
                onEdit={() => setFormLoan(loan)}
                onDelete={() => setDeleteTarget(loan)}
                onChanged={query.reload}
                setBanner={setBanner}
              />
            ))}
          </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('loans.deleteConfirm')}
        body={t('loans.deleteBody')}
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
