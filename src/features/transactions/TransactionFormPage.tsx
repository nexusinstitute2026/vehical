import { useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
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

const NEW_CATEGORY = '__new__'
const EMPTY_ACCOUNTS: Account[] = []
const EMPTY_USED_CATEGORIES = { income: [] as string[], expense: [] as string[] }

function FieldError({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p role="alert" className="mt-1 text-xs font-medium text-red-600">
      {message}
    </p>
  )
}

function TransactionForm({
  txnId,
  txn,
  accounts,
  accountsError,
  onRetryAccounts,
  usedCategories,
}: {
  txnId?: string
  txn: Transaction | null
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

  const [type, setType] = useState<TxnType>(() => txn?.type ?? 'expense')
  const [accountId, setAccountId] = useState(() => txn?.accountId ?? '')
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
      accountId,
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
        navigate('/ledger?updated=1')
      } else {
        await createTransaction(parsed.data!, profile.uid)
        navigate('/ledger?created=1')
      }
    } catch (reason) {
      setSaveError(t(errorMessageKey(reason, 'txn.saveError')))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeader
        title={isEdit ? t('ledger.editTitle') : t('txn.newTitle')}
        subtitle={t('txn.subtitle')}
        icon="plus"
        actions={
          <Link to="/ledger" className="btn-secondary">
            {t('common.back')}
          </Link>
        }
      />

      {linked && txn?.linkedVehicleLogId && (
        <Notice
          tone="warning"
          action={
            <Link
              to={`/logs/${txn.linkedVehicleLogId}/edit`}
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

      <form onSubmit={onSubmit} noValidate className="card animate-pop relative space-y-6 overflow-hidden p-5 sm:p-7">
        <span aria-hidden className="absolute inset-x-0 top-0 h-2 bg-gradient-to-r from-rose-400 via-amber-400 to-emerald-400" />
        {/* Type toggle */}
        <div>
          <p className="label">{t('common.type')}</p>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label={t('common.type')}>
            <button
              type="button"
              aria-pressed={type === 'expense'}
              disabled={disabled}
              onClick={() => chooseType('expense')}
              className={`flex min-h-16 items-center justify-center gap-2 rounded-3xl border-[3px] px-3 text-base font-black transition focus:outline-none focus-visible:ring-4 focus-visible:ring-rose-300/70 active:scale-[0.98] disabled:opacity-60 ${
                type === 'expense'
                  ? 'border-transparent bg-gradient-to-br from-rose-500 to-orange-500 text-white shadow-xl shadow-rose-500/35'
                  : 'border-rose-200 bg-rose-50/70 text-rose-700 hover:border-rose-300 hover:bg-rose-50'
              }`}
            >
              <Icon name="receipt" className="h-6 w-6" />
              {t('txn.typeExpense')}
            </button>
            <button
              type="button"
              aria-pressed={type === 'income'}
              disabled={disabled}
              onClick={() => chooseType('income')}
              className={`flex min-h-16 items-center justify-center gap-2 rounded-3xl border-[3px] px-3 text-base font-black transition focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300/70 active:scale-[0.98] disabled:opacity-60 ${
                type === 'income'
                  ? 'border-transparent bg-gradient-to-br from-emerald-500 to-teal-500 text-white shadow-xl shadow-emerald-600/35'
                  : 'border-emerald-200 bg-emerald-50/70 text-emerald-700 hover:border-emerald-300 hover:bg-emerald-50'
              }`}
            >
              <Icon name="wallet" className="h-6 w-6" />
              {t('txn.typeIncome')}
            </button>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="txn-account">
              {t('txn.account')}
            </label>
            <select
              id="txn-account"
              className="input"
              value={accountId}
              disabled={disabled}
              onChange={(event) => {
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
            {!isAdmin && <p className="mt-1 text-xs text-slate-500">{t('txn.categoryAddHint')}</p>}
            <FieldError message={errors.category} />
          </div>

          <div>
            <label className="label" htmlFor="txn-amount">
              {t('txn.amount')}
            </label>
            <input
              id="txn-amount"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              className="input tnum"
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

        <div className="flex flex-col-reverse gap-2 border-t border-teal-900/5 pt-4 sm:flex-row sm:justify-end">
          <Link to="/ledger" className="btn-secondary">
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

export function TransactionFormPage() {
  const { t } = useI18n()
  const { txnId } = useParams<{ txnId?: string }>()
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
      key={`${txnId ?? 'new'}:${txn?.id ?? ''}`}
      txnId={txnId}
      txn={txn}
      accounts={accounts}
      accountsError={accountsError}
      onRetryAccounts={accountsQuery.reload}
      usedCategories={usedCategories}
    />
  )
}
