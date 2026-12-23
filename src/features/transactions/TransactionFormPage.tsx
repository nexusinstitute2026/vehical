import { useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useProfile } from '@/app/authContext'
import { EmptyState, ErrorState, InlineError, LoadingState, PageHeader } from '@/components/ui'
import { Icon } from '@/components/icons'
import { Notice } from '@/components/Notice'
import { ProofInput } from '@/components/ProofInput'
import { EMPTY_PROOF, type ProofValue } from '@/components/proof'
import { errorMessageKey } from '@/components/errorMessage'
import { useAsyncData } from '@/hooks/useAsync'
import { fieldErrors, parseNumberInput, transactionInputSchema } from '@/domain/schemas'
import { isRepaymentCategory } from '@/domain/ledger'
import { round2 } from '@/domain/calc'
import { todayBusinessDate } from '@/lib/dates'
import { formatLkr } from '@/lib/format'
import { useI18n } from '@/lib/i18n'
import { listAccounts, listVehicles } from '@/services/catalog'
import { listDrivers } from '@/services/drivers'
import { listCategories } from '@/services/categories'
import {
  categoryStatus,
  normalizedCategoryName,
  pickerCategories,
} from '@/domain/categories'
import {
  accountStatus,
  driverStatus,
  pickerAccounts,
  pickerDrivers,
  pickerVehicles,
  vehicleStatus,
} from '@/domain/entityStatus'
import { listLoans } from '@/services/loans'
import { getRepaymentCategories } from '@/services/settings'
import {
  createTransaction,
  getTransaction,
  listUsedCategories,
  updateTransaction,
} from '@/services/transactions'
import {
  DEFAULT_REPAYMENT_CATEGORIES,
  SEED_CATEGORIES,
  type Account,
  type Category,
  type DriverProfile,
  type Loan,
  type Transaction,
  type TxnType,
  type Vehicle,
} from '@/types/models'
import { readLastAccount, rememberLastAccount } from './lastAccount'

const NEW_CATEGORY = '__new__'
const EMPTY_ACCOUNTS: Account[] = []
const EMPTY_USED_CATEGORIES = { income: [] as string[], expense: [] as string[] }

function FieldError({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p role="alert" className="mt-1 text-xs font-medium text-danger">
      {message}
    </p>
  )
}

const RETURN_PATHS = ['/accounts', '/expenses', '/other-income', '/loans', '/check-data'] as const

const EMPTY_LOANS: Loan[] = []
const EMPTY_DRIVERS: DriverProfile[] = []
const EMPTY_CATEGORY_RECORDS: Category[] = []
const EMPTY_VEHICLES: Vehicle[] = []

function TransactionForm({
  txnId,
  txn,
  presetType,
  returnTo,
  accounts,
  accountsError,
  onRetryAccounts,
  usedCategories,
  categoryRecords,
  repaymentCategories,
  loans,
  drivers,
  vehicles,
  presetLoanId,
  presetCategory,
  presetAmount,
  presetInterest,
  presetRemaining,
}: {
  txnId?: string
  txn: Transaction | null
  presetType?: TxnType
  returnTo: string
  accounts: Account[]
  accountsError: string | null
  onRetryAccounts: () => void
  usedCategories: { income: string[]; expense: string[] }
  categoryRecords: Category[]
  repaymentCategories: string[]
  loans: Loan[]
  drivers: DriverProfile[]
  vehicles: Vehicle[]
  /** Pay-installment prefill from the Loans page (new expense only). */
  presetLoanId?: string
  presetCategory?: string
  presetAmount?: string
  presetInterest?: string
  presetRemaining?: number
}) {
  const { t } = useI18n()
  const profile = useProfile()
  const navigate = useNavigate()
  const isEdit = Boolean(txnId)
  const isAdmin = profile.role === 'admin'

  // New-entry picker: active accounts only, plus the record's own account
  // (labelled) when editing; a removed account falls back to its raw id.
  const accountOptions = useMemo(() => {
    const list = pickerAccounts(accounts, txn?.accountId)
    if (txn && txn.accountId && !list.some((account) => account.id === txn.accountId)) {
      list.push({
        id: txn.accountId,
        name: txn.accountId,
        type: 'cash',
        status: 'inactive',
        isActive: false,
      })
    }
    return list
  }, [accounts, txn])

  const mainAccount = accounts.find((account) => account.isMain === true) ?? null
  const [type, setType] = useState<TxnType>(() => txn?.type ?? presetType ?? 'expense')
  /* New records default to the Main account when set; otherwise the last-used account. */
  const [accountId, setAccountId] = useState(
    () =>
      txn?.accountId ??
      mainAccount?.id ??
      readLastAccount(txn?.type ?? presetType ?? 'expense') ??
      '',
  )
  const [accountTouched, setAccountTouched] = useState(false)

  /* A remembered account that no longer exists counts as not chosen. */
  const effectiveAccountId =
    isEdit ||
    accountTouched ||
    accounts.length === 0 ||
    accountOptions.some((account) => account.id === accountId)
      ? accountId
      : ''
  const [category, setCategory] = useState(() => txn?.category ?? presetCategory ?? '')
  /* Phase 8: linked loan; '' means none. */
  const [loanId, setLoanId] = useState(() => txn?.loanId ?? presetLoanId ?? '')
  const [addCategory, setAddCategory] = useState(false)
  const [newCategory, setNewCategory] = useState('')
  const [amountInput, setAmountInput] = useState(() =>
    txn ? String(txn.amountLkr) : (presetAmount ?? ''),
  )
  /* Phase 7: interest part of a loan repayment; empty means "not known yet". */
  const [interestInput, setInterestInput] = useState(() =>
    txn && txn.interestLkr != null ? String(txn.interestLkr) : (presetInterest ?? ''),
  )
  /* Phase 1: who paid this expense — business cash, driver, or split. */
  const [whoPaid, setWhoPaid] = useState<'business' | 'driver' | 'split'>(() => {
    if (!txn || txn.type !== 'expense') return 'business'
    const driverPaid = txn.driverPaidLkr ?? 0
    const loanFunded = txn.loanFundedLkr ?? 0
    if (driverPaid > 0 && driverPaid >= txn.amountLkr && loanFunded === 0) return 'driver'
    if (driverPaid > 0 || loanFunded > 0) return 'split'
    return 'business'
  })
  const [driverPaidInput, setDriverPaidInput] = useState(() =>
    txn?.driverPaidLkr != null ? String(txn.driverPaidLkr) : '',
  )
  const [loanFundedInput, setLoanFundedInput] = useState(() =>
    txn?.loanFundedLkr != null ? String(txn.loanFundedLkr) : '',
  )
  const [fundedByLoanId, setFundedByLoanId] = useState(() => txn?.fundedByLoanId ?? '')
  /* Driver Profiles: who paid part of this expense (null = untouched/auto). */
  const [driverChoice, setDriverChoice] = useState<string | null>(null)
  const [vehicleChoice, setVehicleChoice] = useState<string | null>(null)
  const [businessDate, setBusinessDate] = useState(
    () => txn?.businessDate ?? todayBusinessDate(),
  )
  const [notes, setNotes] = useState(() => txn?.notes ?? '')
  const [proof, setProof] = useState<ProofValue>(() =>
    txn ? { url: txn.proofUrl ?? null, path: txn.proofStoragePath ?? null } : EMPTY_PROOF,
  )
  const [includeInAccountsLedger] = useState(() => txn?.includeInAccountsLedger ?? true)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  /* Phase 4 picker: active categories from the collection, plus the
     currently selected one labelled with its status when editing. Before
     the one-time migration (collection empty) it falls back to the old
     derived seed + used list, so nothing changes pre-migration. */
  const categoryOptions = useMemo(() => {
    const selectedName =
      txn && txn.type === type ? txn.category : (presetCategory ?? null)
    const statusLabel = (status: string) =>
      status === 'inactive'
        ? t('entity.status.inactive')
        : status === 'hidden'
          ? t('entity.status.hidden')
          : t('entity.status.active')
    if (categoryRecords.some((record) => record.kind === type)) {
      const rows = pickerCategories(categoryRecords, type, {
        id: txn?.categoryId ?? null,
        name: selectedName,
      }).map((record) => {
        const status = categoryStatus(record)
        return {
          value: record.name,
          label: status === 'active' ? record.name : `${record.name} (${statusLabel(status)})`,
        }
      })
      if (
        selectedName &&
        !rows.some(
          (row) => normalizedCategoryName(row.value) === normalizedCategoryName(selectedName),
        )
      ) {
        rows.push({ value: selectedName, label: selectedName })
        rows.sort((a, b) => a.value.localeCompare(b.value))
      }
      return rows
    }
    const set = new Set<string>([...SEED_CATEGORIES[type], ...usedCategories[type]])
    if (selectedName) set.add(selectedName)
    return [...set]
      .sort((a, b) => a.localeCompare(b))
      .map((value) => ({ value, label: value }))
  }, [type, txn, usedCategories, presetCategory, categoryRecords, t])

  const linked = Boolean(txn?.linkedVehicleLogId)
  const disabled = linked || saving

  /* A repayment expense asks how much is interest (Phase 7) and which loan
     it belongs to (Phase 8). Selecting a loan also counts as a repayment. */
  const finalCategory = addCategory ? newCategory.trim() : category
  const isRepayment =
    type === 'expense' &&
    (loanId !== '' ||
      (finalCategory !== '' &&
        (isRepaymentCategory(finalCategory, repaymentCategories) ||
          /* Keep a stored split visible/editable even if the category list changed. */
          txn?.interestLkr != null ||
          txn?.principalLkr != null)))
  const amountValue = parseNumberInput(amountInput)
  const interestValue = interestInput.trim() === '' ? null : parseNumberInput(interestInput)
  const principalPreview =
    isRepayment &&
    amountValue !== null &&
    amountValue > 0 &&
    interestValue !== null &&
    interestValue >= 0 &&
    interestValue <= amountValue
      ? round2(amountValue - interestValue)
      : null

  const driverPaidValue =
    whoPaid === 'driver'
      ? amountValue
      : whoPaid === 'split' && driverPaidInput.trim() !== ''
        ? parseNumberInput(driverPaidInput)
        : 0
  const loanFundedValue =
    whoPaid === 'split' && loanFundedInput.trim() !== ''
      ? parseNumberInput(loanFundedInput)
      : null
  const businessCashPart =
    type === 'expense' && amountValue !== null && amountValue > 0 &&
    driverPaidValue !== null && (loanFundedInput.trim() === '' || loanFundedValue !== null)
      ? round2(amountValue - driverPaidValue - (loanFundedValue ?? 0))
      : null

  const accountVehicle = vehicles.find((vehicle) => vehicle.accountId === effectiveAccountId)
  const effectiveDriverId =
    driverChoice !== null
      ? driverChoice || null
      : (txn?.driverId ?? accountVehicle?.currentDriverId ?? null)
  const effectiveVehicleId =
    vehicleChoice !== null
      ? vehicleChoice || null
      : (txn?.vehicleId ??
        vehicles.find((vehicle) => vehicle.currentDriverId === effectiveDriverId)?.id ??
        accountVehicle?.id ??
        null)

  function chooseType(next: TxnType) {
    setType(next)
    if (!isEdit && !accountTouched) {
      if (mainAccount) {
        setAccountId(mainAccount.id)
      } else {
        const remembered = readLastAccount(next)
        setAccountId(
          remembered && accountOptions.some((account) => account.id === remembered)
            ? remembered
            : '',
        )
      }
    }
    setErrors((prev) => ({ ...prev, category: '' }))
    setAddCategory(false)
    if (category) {
      const allowed =
        categoryRecords.some((record) => record.kind === next)
          ? new Set(
              pickerCategories(categoryRecords, next, {
                id: txn?.categoryId ?? null,
                name: txn && txn.type === next ? txn.category : null,
              }).map((record) => record.name),
            )
          : new Set<string>([...SEED_CATEGORIES[next], ...usedCategories[next]])
      if (txn && txn.type === next) allowed.add(txn.category)
      if (!allowed.has(category)) setCategory('')
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (linked) return
    setSaveError(null)

    const amount = parseNumberInput(amountInput)
    const interest = interestInput.trim() === '' ? null : parseNumberInput(interestInput)
    const candidate = {
      businessDate,
      accountId: effectiveAccountId,
      type,
      category: finalCategory,
      /* Phase 4 stamp: the picked category record, matched by kind + name.
         Free-text categories and pre-migration picks stay null; an
         unchanged edited category keeps its existing stamp. */
      categoryId:
        categoryRecords.find(
          (record) =>
            record.kind === type &&
            !record.deletedAt &&
            normalizedCategoryName(record.name) ===
              normalizedCategoryName(finalCategory),
        )?.id ??
        (txn && finalCategory === txn.category ? (txn.categoryId ?? null) : null),
      amountLkr: amount ?? Number.NaN,
      /* Split only for repayments with a known interest; otherwise cleared. */
      principalLkr:
        isRepayment && interest !== null && amount !== null
          ? round2(amount - interest)
          : null,
      interestLkr: isRepayment ? interest : null,
      loanId: loanId !== '' ? loanId : null,
      cashImpactLkr:
        type === 'income'
          ? amount
          : amount !== null
            ? -round2(amount - (driverPaidValue ?? 0) - (loanFundedValue ?? 0))
            : null,
      driverPaidLkr: type === 'expense' ? (driverPaidValue ?? Number.NaN) : null,
      loanFundedLkr:
        type === 'expense' && loanFundedValue !== null && loanFundedValue > 0
          ? loanFundedValue
          : null,
      fundedByLoanId:
        type === 'expense' && loanFundedValue !== null && fundedByLoanId !== ''
          ? fundedByLoanId
          : null,
      driverId:
        type === 'expense' && (driverPaidValue ?? 0) > 0 ? effectiveDriverId : null,
      vehicleId: type === 'expense' ? effectiveVehicleId : null,
      notes,
      proofUrl: proof.url,
      proofStoragePath: proof.path,
      includeInAccountsLedger,
    }
    if (
      type === 'expense' &&
      (driverPaidValue ?? 0) > 0 &&
      (!effectiveDriverId || !effectiveVehicleId)
    ) {
      setSaveError(t('txn.driverVehicleRequired'))
      return
    }
    const parsed = transactionInputSchema.safeParse(candidate)
    const nextErrors: Record<string, string> = {}
    if (amount === null || (amount !== null && amount <= 0)) {
      nextErrors.amountLkr = t('txn.amountPositive')
    }
    if (
      isRepayment &&
      interestInput.trim() !== '' &&
      (interest === null || interest < 0 || (amount !== null && interest > amount))
    ) {
      nextErrors.interestLkr = t('txn.interestInvalid')
    }
    if (
      type === 'expense' &&
      (driverPaidValue === null ||
        driverPaidValue < 0 ||
        (loanFundedInput.trim() !== '' && (loanFundedValue === null || loanFundedValue < 0)) ||
        (loanFundedValue !== null && loanFundedValue > 0 && fundedByLoanId === '') ||
        (businessCashPart !== null && businessCashPart < 0))
    ) {
      nextErrors.driverPaidLkr = t('txn.fundingInvalid')
    }
    if (!parsed.success) {
      const raw = fieldErrors(parsed.error)
      const map: Record<string, string> = {
        businessDate: t('txn.dateInvalid'),
        accountId: t('txn.accountRequired'),
        category: t('txn.categoryRequired'),
        amountLkr: t('txn.amountPositive'),
        interestLkr: t('txn.interestInvalid'),
        principalLkr: t('txn.interestInvalid'),
        driverPaidLkr: t('txn.fundingInvalid'),
        loanFundedLkr: t('txn.fundingInvalid'),
        cashImpactLkr: t('txn.fundingInvalid'),
        notes: t('error.invalid'),
        proofUrl: t('entry.proofUrlInvalid'),
      }
      for (const key of Object.keys(raw)) {
        if (!nextErrors[key]) nextErrors[key] = map[key] ?? t('error.invalid')
      }
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      return
    }
    setErrors({})

    setSaving(true)
    try {
      if (txnId) {
        await updateTransaction(txnId, parsed.data!, profile.uid)
        rememberLastAccount(type, effectiveAccountId)
        navigate(`${returnTo}?updated=1`)
      } else {
        await createTransaction(parsed.data!, profile.uid)
        rememberLastAccount(type, effectiveAccountId)
        navigate(`${returnTo}?created=1`)
      }
    } catch (reason) {
      setSaveError(t(errorMessageKey(reason, 'txn.saveError')))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mx-auto max-w-[640px] space-y-5">
      <PageHeader
        title={
          isEdit
            ? t('ledger.editTitle')
            : t(type === 'income' ? 'add.addOtherIncome' : 'add.addExpense')
        }
        subtitle={t('txn.subtitle')}
        icon="plus"
        actions={
          <Link to={returnTo} className="btn-secondary">
            {t('common.back')}
          </Link>
        }
      />

      {linked && txn?.linkedVehicleLogId && (
        <Notice
          tone="warning"
          action={
            <Link
              to={`/daily/${txn.linkedVehicleLogId}/edit`}
              className="btn-secondary min-h-9 px-3 text-xs"
            >
              {t('txn.linkedAction')}
            </Link>
          }
        >
          <p>{t('txn.linkedBanner')}</p>
          <p className="text-xs">{t('ledger.linkedHint')}</p>
        </Notice>
      )}

      {saveError && <InlineError message={saveError} />}
      {accountsError && (
        <div className="flex flex-wrap items-center gap-2">
          <InlineError message={accountsError} />
          <button
            type="button"
            className="btn-secondary min-h-10 px-3 text-xs"
            onClick={onRetryAccounts}
          >
            {t('common.retry')}
          </button>
        </div>
      )}

      <form onSubmit={onSubmit} noValidate className="card space-y-5 p-4 sm:p-6">
        {/* Type toggle */}
        <div>
          <p className="label">{t('common.type')}</p>
          <div className="grid grid-cols-2 gap-0.5 rounded-lg bg-subtle p-0.5 ring-1 ring-line" role="group" aria-label={t('common.type')}>
            <button
              type="button"
              aria-pressed={type === 'expense'}
              disabled={disabled}
              onClick={() => chooseType('expense')}
              className={`flex min-h-11 items-center justify-center gap-2 rounded-md px-3 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 disabled:opacity-60 ${
                type === 'expense' ? 'bg-surface text-danger shadow-sm' : 'text-ink-500 hover:text-ink-900'
              }`}
            >
              <Icon name="receipt" className="h-5 w-5" />
              {t('txn.typeExpense')}
            </button>
            <button
              type="button"
              aria-pressed={type === 'income'}
              disabled={disabled}
              onClick={() => chooseType('income')}
              className={`flex min-h-11 items-center justify-center gap-2 rounded-md px-3 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 disabled:opacity-60 ${
                type === 'income' ? 'bg-surface text-success shadow-sm' : 'text-ink-500 hover:text-ink-900'
              }`}
            >
              <Icon name="wallet" className="h-5 w-5" />
              {t('txn.typeIncome')}
            </button>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="txn-amount">
              {t('txn.amount')}
            </label>
            <input
              id="txn-amount"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              className="input tnum min-h-12 text-lg font-semibold"
              placeholder="0.00"
              value={amountInput}
              disabled={disabled}
              onChange={(event) => {
                setAmountInput(event.target.value)
                setErrors((prev) => ({ ...prev, amountLkr: '' }))
              }}
            />
            <FieldError message={errors.amountLkr} />
          </div>

          <div>
            <label className="label" htmlFor="txn-category">
              {t('txn.category')}
            </label>
            {addCategory ? (
              <div className="space-y-1.5">
                <input
                  id="txn-category"
                  type="text"
                  className="input"
                  placeholder={t('txn.newCategory')}
                  maxLength={80}
                  value={newCategory}
                  disabled={disabled}
                  onChange={(event) => {
                    setNewCategory(event.target.value)
                    setErrors((prev) => ({ ...prev, category: '' }))
                  }}
                />
                <button
                  type="button"
                  className="btn-ghost min-h-9 px-2 text-xs"
                  disabled={disabled}
                  onClick={() => {
                    setAddCategory(false)
                    setNewCategory('')
                  }}
                >
                  {t('common.cancel')}
                </button>
              </div>
            ) : (
              <select
                id="txn-category"
                className="input"
                value={category}
                disabled={disabled}
                onChange={(event) => {
                  const value = event.target.value
                  setErrors((prev) => ({ ...prev, category: '', newCategory: '' }))
                  if (value === NEW_CATEGORY) {
                    setAddCategory(true)
                    setCategory('')
                  } else {
                    setCategory(value)
                  }
                }}
              >
                <option value="">{t('txn.category')}…</option>
                {categoryOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
                {isAdmin && <option value={NEW_CATEGORY}>+ {t('txn.addCategory')}</option>}
              </select>
            )}
            {!isAdmin && <p className="mt-1 text-xs text-ink-500">{t('txn.categoryAddHint')}</p>}
            <FieldError message={errors.category} />
          </div>

          <div>
            <label className="label" htmlFor="txn-date">
              {t('txn.date')}
            </label>
            <input
              id="txn-date"
              type="date"
              className="input"
              value={businessDate}
              disabled={disabled}
              onChange={(event) => {
                setBusinessDate(event.target.value)
                setErrors((prev) => ({ ...prev, businessDate: '' }))
              }}
            />
            <FieldError message={errors.businessDate} />
          </div>

          <div>
            <label className="label" htmlFor="txn-account">
              {t('txn.account')}
            </label>
            <select
              id="txn-account"
              className="input"
              value={effectiveAccountId}
              disabled={disabled}
              onChange={(event) => {
                setAccountTouched(true)
                setAccountId(event.target.value)
                setErrors((prev) => ({ ...prev, accountId: '' }))
              }}
            >
              <option value="">{t('txn.account')}…</option>
              {accountOptions.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                  {accountStatus(account) !== 'active'
                    ? ` (${t(`entity.status.${accountStatus(account)}`)})`
                    : ''}
                </option>
              ))}
            </select>
            <FieldError message={errors.accountId} />
          </div>
        </div>

        {type === 'expense' && (
          <div className="space-y-4 rounded-xl border border-line bg-subtle p-4">
            <div>
              <p className="label">{t('txn.whoPaid')}</p>
              <div className="grid grid-cols-3 gap-0.5 rounded-lg bg-surface p-0.5 ring-1 ring-line" role="group" aria-label={t('txn.whoPaid')}>
                {(['business', 'driver', 'split'] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={whoPaid === option}
                    disabled={disabled}
                    onClick={() => setWhoPaid(option)}
                    className={`flex min-h-11 items-center justify-center rounded-md px-3 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 disabled:opacity-60 ${
                      whoPaid === option ? 'bg-primary text-white shadow-sm' : 'text-ink-500 hover:text-ink-900'
                    }`}
                  >
                    {t(option === 'business' ? 'txn.paidBusiness' : option === 'driver' ? 'txn.paidDriver' : 'txn.paidSplit')}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-ink-500">{t('txn.whoPaidHelp')}</p>
            </div>
            {whoPaid === 'split' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="label" htmlFor="txn-driver-paid">{t('txn.driverPaidAmount')}</label>
                  <input id="txn-driver-paid" type="text" inputMode="decimal" autoComplete="off" className="input tnum min-h-12 text-lg font-semibold" placeholder="0.00" value={driverPaidInput} disabled={disabled} onChange={(event) => { setDriverPaidInput(event.target.value); setErrors((prev) => ({ ...prev, driverPaidLkr: '' })) }} />
                </div>
                <div>
                  <label className="label" htmlFor="txn-loan-funded">{t('txn.loanFundedAmount')}</label>
                  <input id="txn-loan-funded" type="text" inputMode="decimal" autoComplete="off" className="input tnum min-h-12 text-lg font-semibold" placeholder="0.00" value={loanFundedInput} disabled={disabled} onChange={(event) => { setLoanFundedInput(event.target.value); setErrors((prev) => ({ ...prev, driverPaidLkr: '' })) }} />
                </div>
                {(loanFundedValue ?? 0) > 0 && (
                  <div className="sm:col-span-2">
                    <label className="label" htmlFor="txn-funded-by">{t('txn.fundedByLoan')}</label>
                    <select id="txn-funded-by" className="input" value={fundedByLoanId} disabled={disabled} onChange={(event) => setFundedByLoanId(event.target.value)}>
                      <option value="">{t('txn.fundedByLoan')}…</option>
                      {loans.map((loan) => (
                        <option key={loan.id} value={loan.id}>
                          {loan.name}{loan.lender ? ` · ${loan.lender}` : ''}{loan.isActive === false ? ` (${t('settings.inactive')})` : ''}
                        </option>
                      ))}
                      {fundedByLoanId !== '' && !loans.some((loan) => loan.id === fundedByLoanId) && (
                        <option value={fundedByLoanId}>{fundedByLoanId}</option>
                      )}
                    </select>
                  </div>
                )}
              </div>
            )}
            {(driverPaidValue ?? 0) > 0 && (
              <div>
                <label className="label" htmlFor="txn-vehicle">
                  {t('txn.vehicleForExpense')}
                </label>
                <select
                  id="txn-vehicle"
                  className="input"
                  value={effectiveVehicleId ?? ''}
                  disabled={disabled}
                  onChange={(event) => {
                    setVehicleChoice(event.target.value)
                    const vehicle = vehicles.find((row) => row.id === event.target.value)
                    if (vehicle?.currentDriverId) setDriverChoice(vehicle.currentDriverId)
                  }}
                >
                  <option value="">{t('txn.vehicleForExpense')}</option>
                  {pickerVehicles(vehicles, effectiveVehicleId).map((vehicle) => (
                    <option key={vehicle.id} value={vehicle.id}>
                      {vehicle.plateNumber}
                      {vehicleStatus(vehicle) !== 'active'
                        ? ` (${t(`entity.status.${vehicleStatus(vehicle)}`)})`
                        : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {(driverPaidValue ?? 0) > 0 && (
              <div>
                <label className="label" htmlFor="txn-driver">
                  {t('txn.driverPaidBy')}
                </label>
                <select
                  id="txn-driver"
                  className="input"
                  value={effectiveDriverId ?? ''}
                  disabled={disabled}
                  onChange={(event) => setDriverChoice(event.target.value)}
                >
                  <option value="">{t('txn.noDriver')}</option>
                  {pickerDrivers(drivers, effectiveDriverId).map((driver) => (
                    <option key={driver.id} value={driver.id}>
                      {driver.name}
                      {driverStatus(driver) !== 'active'
                        ? ` (${t(`entity.status.${driverStatus(driver)}`)})`
                        : ''}
                    </option>
                  ))}
                  {effectiveDriverId &&
                    !drivers.some((driver) => driver.id === effectiveDriverId) && (
                      <option value={effectiveDriverId}>{effectiveDriverId}</option>
                    )}
                </select>
                <p className="mt-1 text-xs text-ink-500">{t('txn.driverPaidByHelp')}</p>
              </div>
            )}
            {businessCashPart !== null && businessCashPart >= 0 && (
              <p className="tnum text-sm font-medium text-ink-900">
                {t('txn.businessCashPart', { amount: formatLkr(businessCashPart) })}
              </p>
            )}
            <FieldError message={errors.driverPaidLkr} />
          </div>
        )}

        {isRepayment && (
          <div className="space-y-4 rounded-xl border border-line bg-subtle p-4">
            <div>
              <label className="label" htmlFor="txn-loan">
                {t('loans.whichLoan')}
              </label>
              <select
                id="txn-loan"
                className="input"
                value={loanId}
                disabled={disabled}
                aria-describedby="txn-loan-help"
                onChange={(event) => {
                  const nextLoanId = event.target.value
                  setLoanId(nextLoanId)
                  /* Picking a loan fills its repayment category when the
                     current category is not already a repayment category. */
                  const loan = loans.find((item) => item.id === nextLoanId)
                  if (
                    loan?.category &&
                    !addCategory &&
                    !isRepaymentCategory(category, repaymentCategories)
                  ) {
                    setCategory(loan.category)
                  }
                }}
              >
                <option value="">{t('loans.noLoan')}</option>
                {loans.map((loan) => (
                  <option key={loan.id} value={loan.id}>
                    {loan.name}
                    {loan.lender ? ` · ${loan.lender}` : ''}
                    {loan.isActive === false ? ` (${t('settings.inactive')})` : ''}
                  </option>
                ))}
                {loanId !== '' && !loans.some((loan) => loan.id === loanId) && (
                  <option value={loanId}>{loanId}</option>
                )}
              </select>
              <p id="txn-loan-help" className="mt-1.5 text-xs text-ink-500">
                {t('loans.whichLoanHelp')}
              </p>
            </div>
            <div>
            <label className="label" htmlFor="txn-interest">
              {t('txn.interestQuestion')}
            </label>
            <input
              id="txn-interest"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              className="input tnum min-h-12 text-lg font-semibold"
              placeholder="0.00"
              value={interestInput}
              disabled={disabled}
              aria-describedby="txn-interest-help"
              onChange={(event) => {
                setInterestInput(event.target.value)
                setErrors((prev) => ({ ...prev, interestLkr: '' }))
              }}
            />
            <p id="txn-interest-help" className="mt-1.5 text-xs text-ink-500">
              {t('txn.interestHelp')}
            </p>
            {principalPreview !== null && (
              <p className="tnum mt-1 text-sm font-medium text-ink-900">
                {t('txn.principalPreview', { amount: formatLkr(principalPreview) })}
              </p>
            )}
            {principalPreview !== null &&
              presetRemaining !== undefined &&
              principalPreview > presetRemaining + 0.01 && (
                <Notice tone="warning">
                  {t('loans.overpayWarning', {
                    amount: formatLkr(principalPreview - presetRemaining),
                    remaining: formatLkr(presetRemaining),
                  })}
                </Notice>
              )}
            <FieldError message={errors.interestLkr} />
            </div>
          </div>
        )}

        {type === 'income' && loanId !== '' && (
          <div className="space-y-2 rounded-xl border border-line bg-subtle p-4">
            <label className="label" htmlFor="txn-loan-income">
              {t('loans.whichLoan')}
            </label>
            <select
              id="txn-loan-income"
              className="input"
              value={loanId}
              disabled={disabled}
              onChange={(event) => setLoanId(event.target.value)}
            >
              <option value="">{t('loans.noLoan')}</option>
              {loans.map((loan) => (
                <option key={loan.id} value={loan.id}>
                  {loan.name}
                  {loan.lender ? ` · ${loan.lender}` : ''}
                </option>
              ))}
              {loanId !== '' && !loans.some((loan) => loan.id === loanId) && (
                <option value={loanId}>{loanId}</option>
              )}
            </select>
            <p className="text-xs text-ink-500">{t('loans.moneyReceivedHelp')}</p>
          </div>
        )}

        <div>
          <label className="label" htmlFor="txn-notes">
            {t('txn.notes')}
          </label>
          <textarea
            id="txn-notes"
            rows={3}
            className="input min-h-20 resize-y"
            value={notes}
            disabled={disabled}
            onChange={(event) => {
              setNotes(event.target.value)
              setErrors((prev) => ({ ...prev, notes: '' }))
            }}
          />
          <FieldError message={errors.notes} />
        </div>

        <div>
          <p className="label">{t('common.proof')}</p>
          <ProofInput
            value={proof}
            onChange={(next) => {
              setProof(next)
              setErrors((prev) => ({ ...prev, proofUrl: '' }))
            }}
            uid={profile.uid}
            disabled={disabled}
            idPrefix="txn-proof"
          />
          <FieldError message={errors.proofUrl} />
        </div>

        <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
          <Link to={returnTo} className="btn-secondary">
            {t('common.cancel')}
          </Link>
          <button type="submit" className="btn-primary sm:min-w-36" disabled={disabled}>
            {saving ? t('common.saving') : t('common.save')}
          </button>
        </div>
      </form>
    </div>
  )
}

export function TransactionFormPage({ presetType }: { presetType?: TxnType }) {
  const { t } = useI18n()
  const { txnId } = useParams<{ txnId?: string }>()
  const [searchParams] = useSearchParams()
  const requestedReturn = searchParams.get('returnTo')
  const returnTo = (RETURN_PATHS as readonly string[]).includes(requestedReturn ?? '')
    ? (requestedReturn as string)
    : presetType === 'income'
      ? '/other-income'
      : presetType === 'expense'
        ? '/expenses'
        : '/accounts'
  const isEdit = Boolean(txnId)

  const accountsQuery = useAsyncData(() => listAccounts(true), [])
  const usedCategoriesQuery = useAsyncData(async () => {
    try {
      return await listUsedCategories()
    } catch {
      return EMPTY_USED_CATEGORIES
    }
  }, [])
  const categoryRecordsQuery = useAsyncData(async () => {
    try {
      return await listCategories(true)
    } catch {
      return EMPTY_CATEGORY_RECORDS
    }
  }, [])
  const repaymentCategoriesQuery = useAsyncData(async () => {
    try {
      return await getRepaymentCategories()
    } catch {
      return [...DEFAULT_REPAYMENT_CATEGORIES]
    }
  }, [])
  const driversQuery = useAsyncData(async () => {
    try {
      return await listDrivers(true)
    } catch {
      return EMPTY_DRIVERS
    }
  }, [])
  const vehiclesQuery = useAsyncData(async () => {
    try {
      return await listVehicles(true)
    } catch {
      return EMPTY_VEHICLES
    }
  }, [])
  const loansQuery = useAsyncData(async () => {
    try {
      return await listLoans()
    } catch {
      return EMPTY_LOANS
    }
  }, [])

  /* Pay-installment prefill (Loans page): loan + category + amount. */
  const presetLoanId = !isEdit ? (searchParams.get('loanId') ?? undefined) : undefined
  const presetCategory = !isEdit
    ? (searchParams.get('category')?.slice(0, 80) ?? undefined)
    : undefined
  const presetAmountRaw = !isEdit ? searchParams.get('amount') : null
  const presetInterestRaw = !isEdit ? searchParams.get('interest') : null
  const presetInterestValue = presetInterestRaw ? parseNumberInput(presetInterestRaw) : null
  const presetInterest =
    presetInterestValue !== null && presetInterestValue >= 0
      ? String(presetInterestValue)
      : undefined
  const presetRemainingRaw = !isEdit ? searchParams.get('remaining') : null
  const presetRemainingValue = presetRemainingRaw
    ? parseNumberInput(presetRemainingRaw)
    : null
  const presetRemaining =
    presetRemainingValue !== null && presetRemainingValue >= 0
      ? presetRemainingValue
      : undefined
  const presetAmountValue = presetAmountRaw ? parseNumberInput(presetAmountRaw) : null
  const presetAmount =
    presetAmountValue !== null && presetAmountValue > 0
      ? String(presetAmountValue)
      : undefined
  const txnQuery = useAsyncData(
    async () => (txnId ? getTransaction(txnId) : null),
    [txnId],
  )

  const txn = txnQuery.data ?? null
  const accounts = accountsQuery.data ?? EMPTY_ACCOUNTS
  const usedCategories = usedCategoriesQuery.data ?? EMPTY_USED_CATEGORIES
  const accountsError = accountsQuery.error ? t(errorMessageKey(accountsQuery.error)) : null

  if (isEdit && txnQuery.loading && !txnQuery.data) {
    return (
      <div>
        <PageHeader title={t('ledger.editTitle')} subtitle={t('txn.subtitle')} icon="plus" />
        <LoadingState />
      </div>
    )
  }
  if (isEdit && txnQuery.error) {
    return (
      <div>
        <PageHeader title={t('ledger.editTitle')} subtitle={t('txn.subtitle')} icon="plus" />
        <ErrorState message={t('txn.loadError')} onRetry={txnQuery.reload} />
      </div>
    )
  }
  if (isEdit && !txnQuery.loading && !txnQuery.data) {
    return (
      <div>
        <PageHeader title={t('ledger.editTitle')} subtitle={t('txn.subtitle')} icon="plus" />
        <EmptyState title={t('txn.notFound')} />
      </div>
    )
  }

  return (
    <TransactionForm
      key={`${txnId ?? 'new'}:${txn?.id ?? ''}:${presetType ?? ''}:${presetLoanId ?? ''}`}
      txnId={txnId}
      txn={txn}
      presetType={presetType}
      returnTo={returnTo}
      accounts={accounts}
      accountsError={accountsError}
      onRetryAccounts={accountsQuery.reload}
      usedCategories={usedCategories}
      categoryRecords={categoryRecordsQuery.data ?? EMPTY_CATEGORY_RECORDS}
      repaymentCategories={
        repaymentCategoriesQuery.data ?? [...DEFAULT_REPAYMENT_CATEGORIES]
      }
      loans={loansQuery.data ?? EMPTY_LOANS}
      drivers={driversQuery.data ?? EMPTY_DRIVERS}
      vehicles={vehiclesQuery.data ?? EMPTY_VEHICLES}
      presetLoanId={presetLoanId}
      presetCategory={presetCategory}
      presetAmount={presetAmount}
          presetInterest={presetInterest}
          presetRemaining={presetRemaining}
    />
  )
}
