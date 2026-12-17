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
import { todayBusinessDate } from '@/lib/dates'
import { useI18n } from '@/lib/i18n'
import { listAccounts } from '@/services/catalog'
import {
  createTransaction,
  getTransaction,
  listUsedCategories,
  updateTransaction,
} from '@/services/transactions'
import { SEED_CATEGORIES, type Account, type Transaction, type TxnType } from '@/types/models'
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

const RETURN_PATHS = ['/accounts', '/expenses', '/other-income'] as const

function TransactionForm({
  txnId,
  txn,
  presetType,
  returnTo,
  accounts,
  accountsError,
  onRetryAccounts,
  usedCategories,
}: {
  txnId?: string
  txn: Transaction | null
  presetType?: TxnType
  returnTo: string
  accounts: Account[]
  accountsError: string | null
  onRetryAccounts: () => void
  usedCategories: { income: string[]; expense: string[] }
}) {
  const { t } = useI18n()
  const profile = useProfile()
  const navigate = useNavigate()
  const isEdit = Boolean(txnId)
  const isAdmin = profile.role === 'admin'

  const accountOptions = useMemo(() => {
    const list = [...accounts]
    if (txn && txn.accountId && !list.some((account) => account.id === txn.accountId)) {
      list.push({ id: txn.accountId, name: txn.accountId, type: 'cash', isActive: false })
    }
    return list
  }, [accounts, txn])

  const [type, setType] = useState<TxnType>(() => txn?.type ?? presetType ?? 'expense')
  /* New records default to the account last used for this type; edit keeps its own. */
  const [accountId, setAccountId] = useState(
    () => txn?.accountId ?? readLastAccount(txn?.type ?? presetType ?? 'expense') ?? '',
  )
  const [accountTouched, setAccountTouched] = useState(false)

  /* A remembered account that no longer exists counts as not chosen. */
  const effectiveAccountId =
    isEdit ||
    accountTouched ||
    accounts.length === 0 ||
    accounts.some((account) => account.id === accountId)
      ? accountId
      : ''
  const [category, setCategory] = useState(() => txn?.category ?? '')
  const [addCategory, setAddCategory] = useState(false)
  const [newCategory, setNewCategory] = useState('')
  const [amountInput, setAmountInput] = useState(() => (txn ? String(txn.amountLkr) : ''))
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

  const categories = useMemo(() => {
    const set = new Set<string>([
      ...SEED_CATEGORIES[type],
      ...usedCategories[type],
    ])
    if (txn && txn.type === type && txn.category) set.add(txn.category)
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [type, txn, usedCategories])

  const linked = Boolean(txn?.linkedVehicleLogId)
  const disabled = linked || saving

  function chooseType(next: TxnType) {
    setType(next)
    if (!isEdit && !accountTouched) {
      const remembered = readLastAccount(next)
      setAccountId(
        remembered && accountOptions.some((account) => account.id === remembered)
          ? remembered
          : '',
      )
    }
    setErrors((prev) => ({ ...prev, category: '' }))
    setAddCategory(false)
    if (category) {
      const allowed = new Set<string>([
        ...SEED_CATEGORIES[next],
        ...usedCategories[next],
      ])
      if (txn && txn.type === next) allowed.add(txn.category)
      if (!allowed.has(category)) setCategory('')
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (linked) return
    setSaveError(null)

    const amount = parseNumberInput(amountInput)
    const finalCategory = addCategory ? newCategory.trim() : category
    const candidate = {
      businessDate,
      accountId: effectiveAccountId,
      type,
      category: finalCategory,
      amountLkr: amount ?? Number.NaN,
      notes,
      proofUrl: proof.url,
      proofStoragePath: proof.path,
      includeInAccountsLedger,
    }
    const parsed = transactionInputSchema.safeParse(candidate)
    const nextErrors: Record<string, string> = {}
    if (amount === null || (amount !== null && amount <= 0)) {
      nextErrors.amountLkr = t('txn.amountPositive')
    }
    if (!parsed.success) {
      const raw = fieldErrors(parsed.error)
      const map: Record<string, string> = {
        businessDate: t('txn.dateInvalid'),
        accountId: t('txn.accountRequired'),
        category: t('txn.categoryRequired'),
        amountLkr: t('txn.amountPositive'),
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
                type === 'expense' ? 'bg-white text-danger shadow-sm' : 'text-ink-500 hover:text-ink-900'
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
                type === 'income' ? 'bg-white text-success shadow-sm' : 'text-ink-500 hover:text-ink-900'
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
                {categories.map((option) => (
                  <option key={option} value={option}>
                    {option}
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
                  {account.isActive === false ? ` (${t('settings.inactive')})` : ''}
                </option>
              ))}
            </select>
            <FieldError message={errors.accountId} />
          </div>
        </div>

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

  const accountsQuery = useAsyncData(() => listAccounts(false), [])
  const usedCategoriesQuery = useAsyncData(async () => {
    try {
      return await listUsedCategories()
    } catch {
      return EMPTY_USED_CATEGORIES
    }
  }, [])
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
      key={`${txnId ?? 'new'}:${txn?.id ?? ''}:${presetType ?? ''}`}
      txnId={txnId}
      txn={txn}
      presetType={presetType}
      returnTo={returnTo}
      accounts={accounts}
      accountsError={accountsError}
      onRetryAccounts={accountsQuery.reload}
      usedCategories={usedCategories}
    />
  )
}
