import { useCallback, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, DragEvent } from 'react'
import { Link } from 'react-router-dom'
import type { Timestamp } from 'firebase/firestore'
import { useProfile } from '@/app/authContext'
import { Notice } from '@/components/Notice'
import { errorMessageKey } from '@/components/errorMessage'
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  KpiCard,
  LoadingState,
  PageHeader,
  SectionCard,
} from '@/components/ui'
import { useAsyncData } from '@/hooks/useAsync'
import { formatAmount, formatLkr, formatNumber } from '@/lib/format'
import { useI18n, type MessageKey } from '@/lib/i18n'
import type { ImportBatch, LedgerTotals } from '@/types/models'
import {
  commitImport,
  listImportBatches,
  previewImport,
  rollbackImport,
  type ImportProgress,
} from './engine/commit'
import type { ImportConflict, ImportPlan, SanitizeWarning } from './engine/plan'

type Step = 'upload' | 'preview' | 'result'
type Tone = 'neutral' | 'brand' | 'warning' | 'danger'
type Translate = ReturnType<typeof useI18n>['t']

interface CommitSummary {
  batchId: string
  fileName: string
  totalsAfter: LedgerTotals
  counts: { created: number; updated: number; skipped: number; errors: number }
  rolledBack: boolean
}

function formatWhen(value: Timestamp | null | undefined, locale: string): string {
  if (!value || typeof value.toDate !== 'function') return '—'
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Colombo',
    }).format(value.toDate())
  } catch {
    return '—'
  }
}

function statusTone(status: ImportBatch['status']): Tone {
  if (status === 'committed') return 'brand'
  if (status === 'rolled_back') return 'warning'
  return 'neutral'
}

function conflictKey(type: ImportConflict['type']): MessageKey {
  switch (type) {
    case 'unmatched_form':
      return 'import.conflict.unmatched_form'
    case 'ambiguous_form':
      return 'import.conflict.ambiguous_form'
    case 'calc_mismatch':
      return 'import.conflict.calc_mismatch'
    default:
      return 'import.conflict.invalid_row'
  }
}

function progressLabel(t: Translate, progress: ImportProgress | null): string {
  if (!progress) return t('import.committing')
  if (progress.phase === 'writing') {
    return t('import.committingProgress', { done: progress.done, total: progress.total })
  }
  if (progress.phase === 'reading') return t('import.finalising')
  return t('import.committing')
}

function CutoffToggle({
  checked,
  disabled,
  onChange,
  t,
}: {
  checked: boolean
  disabled?: boolean
  onChange: (next: boolean) => void
  t: Translate
}) {
  return (
    <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-2xl border border-teal-900/10 bg-white p-3 text-sm text-slate-700">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4 shrink-0 accent-teal-700"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{t('import.cutoff')}</span>
    </label>
  )
}

function Stepper({ step, t }: { step: Step; t: Translate }) {
  const steps: { id: Step; label: string }[] = [
    { id: 'upload', label: t('import.step1') },
    { id: 'preview', label: t('import.step2') },
    { id: 'result', label: t('import.step3') },
  ]
  const activeIndex = steps.findIndex((item) => item.id === step)
  return (
    <ol className="mb-5 flex flex-wrap items-center gap-2 text-sm">
      {steps.map((item, index) => {
        const active = index === activeIndex
        const done = index < activeIndex
        return (
          <li key={item.id} className="flex items-center gap-2" aria-current={active ? 'step' : undefined}>
            <span
              className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold ${
                active
                  ? 'bg-gradient-to-br from-teal-600 to-emerald-500 text-white shadow-lg shadow-emerald-600/35'
                  : done
                    ? 'bg-emerald-100 text-emerald-900 ring-1 ring-emerald-200'
                    : 'bg-teal-50 text-slate-500'
              }`}
            >
              {index + 1}
            </span>
            <span className={active ? 'font-semibold text-teal-950' : 'text-slate-500'}>
              {item.label}
            </span>
            {index < steps.length - 1 && <span className="mx-1 h-px w-6 bg-zinc-300" aria-hidden="true" />}
          </li>
        )
      })}
    </ol>
  )
}

function CompareRow({
  label,
  actual,
  expected,
  ok,
}: {
  label: string
  actual: string
  expected: string
  ok: boolean
}) {
  return (
    <tr>
      <td className="td font-medium text-teal-950/85">{label}</td>
      <td className={`td tnum text-right font-semibold ${ok ? 'text-teal-700' : 'text-red-600'}`}>
        {actual}
      </td>
      <td className="td tnum text-right text-slate-500">{expected}</td>
    </tr>
  )
}

function WarningsTable({ warnings, t }: { warnings: SanitizeWarning[]; t: Translate }) {
  if (warnings.length === 0) {
    return <p className="text-sm text-slate-500">{t('import.noWarnings')}</p>
  }
  return (
    <div className="max-h-64 overflow-auto rounded-2xl border border-teal-900/10">
      <table className="min-w-full divide-y divide-teal-900/10">
        <thead className="sticky top-0 bg-teal-50/70">
          <tr>
            <th className="th">{t('import.sheet')}</th>
            <th className="th">{t('import.row')}</th>
            <th className="th">{t('import.column')}</th>
            <th className="th">{t('import.rawValue')}</th>
            <th className="th">{t('import.detail')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-teal-900/5">
          {warnings.map((warning, index) => (
            <tr key={`${warning.sheetName}-${warning.rowIndex}-${warning.column}-${index}`}>
              <td className="td">{warning.sheetName}</td>
              <td className="td tnum">{warning.rowIndex}</td>
              <td className="td">{warning.column}</td>
              <td className="td font-mono text-xs">{warning.raw || '—'}</td>
              <td className="td whitespace-normal text-slate-500">{warning.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ConflictsTable({ conflicts, t }: { conflicts: ImportConflict[]; t: Translate }) {
  if (conflicts.length === 0) {
    return <p className="text-sm text-slate-500">{t('import.noConflicts')}</p>
  }
  return (
    <div className="overflow-x-auto rounded-2xl border border-teal-900/10">
      <table className="min-w-full divide-y divide-teal-900/10">
        <thead className="bg-teal-50/70">
          <tr>
            <th className="th">{t('import.sheet')}</th>
            <th className="th">{t('import.row')}</th>
            <th className="th">{t('import.issue')}</th>
            <th className="th">{t('import.detail')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-teal-900/5">
          {conflicts.map((conflict, index) => (
            <tr key={`${conflict.sheetName}-${conflict.rowIndex}-${conflict.type}-${index}`}>
              <td className="td">{conflict.sheetName}</td>
              <td className="td tnum">{conflict.rowIndex}</td>
              <td className="td">
                <Badge tone={conflict.type === 'calc_mismatch' || conflict.type === 'invalid_row' ? 'danger' : 'warning'}>
                  {t(conflictKey(conflict.type))}
                </Badge>
              </td>
              <td className="td whitespace-normal text-slate-600">{conflict.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function ImportPage() {
  const profile = useProfile()
  const { t, locale } = useI18n()
  const isAdmin = profile.role === 'admin'

  // ------------------------------------------------------------------ state
  const [step, setStep] = useState<Step>('upload')
  const [matchLedgerStart, setMatchLedgerStart] = useState(true)
  const [file, setFile] = useState<File | null>(null)
  const [plan, setPlan] = useState<ImportPlan | null>(null)
  const planRef = useRef<ImportPlan | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [progress, setProgress] = useState<ImportProgress | null>(null)
  const [commitError, setCommitError] = useState<string | null>(null)
  const [summary, setSummary] = useState<CommitSummary | null>(null)
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const [rollbackTarget, setRollbackTarget] = useState<{ batchId: string; fileName: string } | null>(null)
  const [rollingBack, setRollingBack] = useState(false)
  const requestSeq = useRef(0)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const applyPlan = useCallback((next: ImportPlan | null) => {
    planRef.current = next
    setPlan(next)
  }, [])

  const loadHistory = useCallback(() => listImportBatches(), [])
  const history = useAsyncData<ImportBatch[]>(loadHistory, [])

  const warnings = useMemo<SanitizeWarning[]>(
    () => (plan ? Object.values(plan.perSheet).flatMap((sheet) => sheet.warnings) : []),
    [plan],
  )
  const sheetRows = useMemo(() => (plan ? Object.entries(plan.perSheet) : []), [plan])
  const willUpdateCount = useMemo(
    () =>
      plan
        ? plan.logs.filter((item) => item.action === 'update').length +
          plan.transactions.filter((item) => item.action === 'update').length
        : 0,
    [plan],
  )
  const batches = history.data ?? []

  // ------------------------------------------------------------------ actions
  const runPreview = useCallback(
    async (nextFile: File, match: boolean): Promise<void> => {
      const seq = ++requestSeq.current
      setPreviewing(true)
      setPreviewError(null)
      setCommitError(null)
      try {
        const next = await previewImport(nextFile, { matchLedgerStart: match })
        if (seq !== requestSeq.current) return
        applyPlan(next)
        setStep('preview')
      } catch (reason) {
        if (seq !== requestSeq.current) return
        setPreviewError(t(errorMessageKey(reason, 'error.unknown')))
        // A failed re-plan (e.g. cutoff toggled while offline) leaves the old preview valid.
        if (planRef.current) setMatchLedgerStart(planRef.current.options.matchLedgerStart)
      } finally {
        if (seq === requestSeq.current) setPreviewing(false)
      }
    },
    [applyPlan, t],
  )

  const chooseFile = useCallback(
    (next: File | null | undefined) => {
      if (!next) return
      setNotice(null)
      setSummary(null)
      setCommitError(null)
      setPreviewError(null)
      if (!/\.(xlsx|csv)$/i.test(next.name)) {
        setPreviewError(t('import.badFile'))
        return
      }
      setFile(next)
      applyPlan(null)
      setStep('upload')
      void runPreview(next, matchLedgerStart)
    },
    [applyPlan, matchLedgerStart, runPreview, t],
  )

  const onInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const next = event.target.files?.[0]
    // Clear so picking the same file again still fires onChange (e.g. after an error).
    event.target.value = ''
    chooseFile(next)
  }

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragging(false)
    chooseFile(event.dataTransfer.files?.[0])
  }

  const onToggleCutoff = (checked: boolean) => {
    if (checked === matchLedgerStart) return
    setMatchLedgerStart(checked)
    if (file) void runPreview(file, checked)
  }

  const onBack = () => {
    setStep('upload')
    setPreviewError(null)
    setCommitError(null)
  }

  const onCommit = async () => {
    if (!plan || committing) return
    setCommitting(true)
    setCommitError(null)
    setNotice(null)
    const currentPlan = plan
    setProgress({
      phase: 'writing',
      done: 0,
      total: currentPlan.logs.length + currentPlan.transactions.length,
    })
    try {
      const result = await commitImport(currentPlan, profile.uid, (next) => setProgress(next))
      const counts = {
        created:
          currentPlan.logs.filter((log) => log.action === 'create').length +
          currentPlan.transactions.filter((txn) => txn.action === 'create').length,
        updated:
          currentPlan.logs.filter((log) => log.action === 'update').length +
          currentPlan.transactions.filter((txn) => txn.action === 'update').length,
        skipped: Object.values(currentPlan.perSheet).reduce((sum, sheet) => sum + sheet.skip, 0),
        errors: Object.values(currentPlan.perSheet).reduce(
          (sum, sheet) => sum + sheet.warnings.length,
          0,
        ),
      }
      setSummary({
        batchId: result.batchId,
        fileName: currentPlan.fileName,
        totalsAfter: result.totalsAfter,
        counts,
        rolledBack: false,
      })
      setStep('result')
      history.reload()
    } catch (reason) {
      setCommitError(t(errorMessageKey(reason, 'error.unknown')))
    } finally {
      setCommitting(false)
      setProgress(null)
    }
  }

  const onRollbackConfirmed = async () => {
    const target = rollbackTarget
    if (!target || rollingBack) return
    setRollingBack(true)
    setNotice(null)
    try {
      await rollbackImport(target.batchId, profile.uid)
      setSummary((current) =>
        current && current.batchId === target.batchId ? { ...current, rolledBack: true } : current,
      )
      setNotice({
        tone: 'success',
        text: t('import.rollbackDoneFor', { file: target.fileName }),
      })
      setRollbackTarget(null)
      history.reload()
    } catch (reason) {
      setNotice({ tone: 'error', text: t(errorMessageKey(reason, 'error.unknown')) })
      setRollbackTarget(null)
    } finally {
      setRollingBack(false)
    }
  }

  const onReset = () => {
    requestSeq.current += 1
    setFile(null)
    applyPlan(null)
    setMatchLedgerStart(true)
    setStep('upload')
    setSummary(null)
    setPreviewing(false)
    setPreviewError(null)
    setCommitError(null)
    setProgress(null)
    setNotice(null)
    if (inputRef.current) inputRef.current.value = ''
  }

  if (!isAdmin) {
    return (
      <div>
        <PageHeader title={t('import.title')} subtitle={t('import.subtitle')} icon="import" />
        <Notice tone="warning">{t('import.adminOnly')}</Notice>
      </div>
    )
  }

  return (
    <div>
      <PageHeader title={t('import.title')} subtitle={t('import.subtitle')} icon="import" />
      <Stepper step={step} t={t} />

      {notice && (
        <div className="mb-4">
          <Notice tone={notice.tone} onDismiss={() => setNotice(null)}>
            {notice.text}
          </Notice>
        </div>
      )}

      {/* ------------------------------------------------------------ Upload */}
      {step === 'upload' && (
        <SectionCard title={t('import.step1')} icon="import">
          <div
            onDragOver={(event) => {
              event.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={`flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-6 py-10 text-center transition ${
              dragging ? 'border-amber-400 bg-amber-50' : 'border-teal-500/40 bg-teal-50/70'
            }`}
          >
            <p className="text-sm text-slate-600">{t('import.dropHint')}</p>
            <input
              ref={inputRef}
              id="import-file"
              type="file"
              accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              className="sr-only"
              onChange={onInputChange}
            />
            <button
              type="button"
              className="btn-primary"
              onClick={() => inputRef.current?.click()}
              disabled={previewing || committing}
            >
              {file ? t('import.changeFile') : t('import.chooseFile')}
            </button>
            {file && (
              <p className="text-xs text-slate-500">
                {t('import.selectedFile')}:{' '}
                <span className="font-medium text-slate-700">{file.name}</span>
              </p>
            )}
          </div>

          <CutoffToggle
            checked={matchLedgerStart}
            disabled={previewing || committing}
            onChange={onToggleCutoff}
            t={t}
          />

          {previewing && (
            <div className="mt-4">
              <LoadingState label={t('import.parsing')} />
            </div>
          )}
          {previewError && (
            <div className="mt-4">
              <ErrorState message={previewError} onRetry={() => file && void runPreview(file, matchLedgerStart)} />
            </div>
          )}
        </SectionCard>
      )}

      {/* ----------------------------------------------------------- Preview */}
      {step === 'preview' && plan && (
        <div className="space-y-5">
          {previewing && <Notice tone="info">{t('import.reparse')}</Notice>}
          {previewError && <Notice tone="error">{previewError}</Notice>}

          <SectionCard
            title={t('import.previewTitle', { file: plan.fileName })}
            description={t('import.commitHelp', {
              logs: plan.logs.length,
              txns: plan.transactions.length,
            })}
            actions={<Badge tone="neutral">{plan.batchId}</Badge>}
          >
            <CutoffToggle
              checked={matchLedgerStart}
              disabled={previewing || committing}
              onChange={onToggleCutoff}
              t={t}
            />

            <div className="mt-4 space-y-3">
              <Notice tone={plan.totalsMatchExpected ? 'success' : 'warning'}>
                {plan.totalsMatchExpected ? t('import.totalsMatch') : t('import.totalsDiffer')}
              </Notice>
              {!plan.options.matchLedgerStart && (
                <Notice tone="info">{t('import.cutoffOffWarning')}</Notice>
              )}
              {(willUpdateCount > 0 || plan.overwriteEditedCount > 0) && (
                <Notice tone="warning">
                  <p>{t('import.overwriteWarning', { count: willUpdateCount })}</p>
                  {plan.overwriteEditedCount > 0 && (
                    <p className="font-semibold">
                      {t('import.overwriteEditedWarning', { edited: plan.overwriteEditedCount })}
                    </p>
                  )}
                </Notice>
              )}
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <KpiCard
                label={t('import.totalIncome')}
                value={formatLkr(plan.totals.income)}
                tone="positive"
                icon="wallet"
              />
              <KpiCard label={t('import.totalExpenses')} value={formatLkr(plan.totals.expenses)} tone="rose" icon="receipt" />
              <KpiCard
                label={t('import.net')}
                value={formatLkr(plan.totals.net)}
                tone={plan.totals.net < 0 ? 'negative' : 'teal'}
              icon="scale"
              />
              <KpiCard
                icon="ledger"
              label={t('import.records')}
                value={formatNumber(plan.totals.count, 0)}
                hint={`${t('import.expectedExpenseCount')}: ${formatNumber(plan.totals.expenseCount, 0)}`}
              />
            </div>

            <div className="mt-5 overflow-x-auto rounded-2xl border border-teal-900/10">
              <table className="min-w-full divide-y divide-teal-900/10">
                <thead className="bg-teal-50/70">
                  <tr>
                    <th className="th">{t('import.metric')}</th>
                    <th className="th text-right">{t('import.calculated')}</th>
                    <th className="th text-right">{t('import.expected')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-teal-900/5">
                  <CompareRow
                    label={t('import.totalIncome')}
                    actual={formatLkr(plan.totals.income)}
                    expected={formatLkr(plan.expected.income)}
                    ok={Math.abs(plan.totals.income - plan.expected.income) < 0.005}
                  />
                  <CompareRow
                    label={t('import.totalExpenses')}
                    actual={formatLkr(plan.totals.expenses)}
                    expected={formatLkr(plan.expected.expenses)}
                    ok={Math.abs(plan.totals.expenses - plan.expected.expenses) < 0.005}
                  />
                  <CompareRow
                    label={t('import.net')}
                    actual={formatLkr(plan.totals.net)}
                    expected={formatLkr(plan.expected.net)}
                    ok={Math.abs(plan.totals.net - plan.expected.net) < 0.005}
                  />
                  <CompareRow
                    label={t('import.expectedExpenseCount')}
                    actual={formatNumber(plan.totals.expenseCount, 0)}
                    expected={formatNumber(plan.expected.expenseCount, 0)}
                    ok={plan.totals.expenseCount === plan.expected.expenseCount}
                  />
                </tbody>
              </table>
            </div>

            <h3 className="mt-6 text-sm font-semibold text-teal-950">{t('import.sheetStats')}</h3>
            <div className="mt-2 overflow-x-auto rounded-2xl border border-teal-900/10">
              <table className="min-w-full divide-y divide-teal-900/10">
                <thead className="bg-teal-50/70">
                  <tr>
                    <th className="th">{t('import.sheet')}</th>
                    <th className="th text-right">{t('import.detected')}</th>
                    <th className="th text-right">{t('import.willCreate')}</th>
                    <th className="th text-right">{t('import.willUpdate')}</th>
                    <th className="th text-right">{t('import.skipped')}</th>
                    <th className="th text-right">{t('import.errors')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-teal-900/5">
                  {sheetRows.map(([sheetName, stats]) => (
                    <tr key={sheetName}>
                      <td className="td font-medium text-teal-950/85">{sheetName}</td>
                      <td className="td tnum text-right">{stats.detected}</td>
                      <td className="td tnum text-right">{stats.create}</td>
                      <td className="td tnum text-right">{stats.update}</td>
                      <td className="td tnum text-right">{stats.skip}</td>
                      <td className="td tnum text-right">{stats.warnings.length}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {plan.ignoredSheets.length > 0 && (
              <div className="mt-4 rounded-2xl bg-teal-50/70 px-3.5 py-2.5 text-sm text-slate-600">
                <p>
                  <span className="font-medium text-teal-950/85">{t('import.ignoredSheets')}:</span>{' '}
                  {plan.ignoredSheets.join(', ')}
                </p>
                <p className="mt-0.5 text-xs text-slate-500">{t('import.ignoredSheetsHelp')}</p>
              </div>
            )}

            <h3 className="mt-6 text-sm font-semibold text-teal-950">
              {t('import.warnings')}{' '}
              <span className="font-normal text-slate-500">({warnings.length})</span>
            </h3>
            <div className="mt-2">
              <WarningsTable warnings={warnings} t={t} />
            </div>

            <h3 className="mt-6 text-sm font-semibold text-teal-950">
              {t('import.conflicts')}{' '}
              <span className="font-normal text-slate-500">({plan.conflicts.length})</span>
            </h3>
            <div className="mt-2">
              <ConflictsTable conflicts={plan.conflicts} t={t} />
            </div>

            {plan.driverIncomeChecks.length > 0 && (
              <>
                <h3 className="mt-6 text-sm font-semibold text-teal-950">
                  {t('import.driverChecks')}
                </h3>
                <div className="mt-2 overflow-x-auto rounded-2xl border border-teal-900/10">
                  <table className="min-w-full divide-y divide-teal-900/10">
                    <thead className="bg-teal-50/70">
                      <tr>
                        <th className="th">{t('import.sheetRow')}</th>
                        <th className="th text-right">{t('import.sheetKm')}</th>
                        <th className="th text-right">{t('import.calcKm')}</th>
                        <th className="th text-right">{t('import.sheetRemain')}</th>
                        <th className="th text-right">{t('import.calcRemain')}</th>
                        <th className="th">{t('import.status')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-teal-900/5">
                      {plan.driverIncomeChecks.map((check) => (
                        <tr key={check.sheetRow}>
                          <td className="td tnum">{check.sheetRow}</td>
                          <td className="td tnum text-right">
                            {check.sheetKm === null ? '—' : formatNumber(check.sheetKm, 0)}
                          </td>
                          <td className="td tnum text-right">
                            {check.expectedKm === null ? '—' : formatNumber(check.expectedKm, 0)}
                          </td>
                          <td className="td tnum text-right">
                            {check.sheetRemain === null ? '—' : formatAmount(check.sheetRemain)}
                          </td>
                          <td className="td tnum text-right">
                            {check.expectedRemain === null
                              ? '—'
                              : formatAmount(check.expectedRemain)}
                          </td>
                          <td className="td">
                            <Badge tone={check.match ? 'brand' : 'danger'}>
                              {check.match ? t('import.match') : t('import.mismatch')}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {committing && (
              <div className="mt-5">
                <LoadingState label={progressLabel(t, progress)} />
              </div>
            )}
            {commitError && (
              <div className="mt-5">
                <Notice tone="error">{commitError}</Notice>
              </div>
            )}

            <div className="mt-5 flex flex-col-reverse gap-2 border-t border-teal-900/5 pt-4 sm:flex-row sm:justify-end">
              <button
                type="button"
                className="btn-secondary"
                onClick={onBack}
                disabled={committing || previewing}
              >
                {t('common.back')}
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => void onCommit()}
                disabled={committing || previewing}
              >
                {committing ? t('import.committing') : t('import.commit')}
              </button>
            </div>
          </SectionCard>
        </div>
      )}

      {/* ------------------------------------------------------------ Result */}
      {step === 'result' && summary && (
        <SectionCard
          title={t('import.batchResult')}
          description={summary.fileName}
          actions={
            <Badge tone={summary.rolledBack ? 'warning' : 'brand'}>
              {t(summary.rolledBack ? 'import.batchStatus.rolled_back' : 'import.batchStatus.committed')}
            </Badge>
          }
        >
          <div className="space-y-3">
            {!summary.rolledBack ? (
              <Notice tone="success">{t('import.done')}</Notice>
            ) : (
              <Notice tone="warning">{t('import.rolledBack')}</Notice>
            )}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard
              label={t('import.totalIncome')}
              value={formatLkr(summary.totalsAfter.income)}
              hint={t('import.totalsAfter')}
              tone="positive"
            />
            <KpiCard
              tone="rose"
              icon="receipt"
              label={t('import.totalExpenses')}
              value={formatLkr(summary.totalsAfter.expenses)}
              hint={t('import.totalsAfter')}
            />
            <KpiCard
              label={t('import.net')}
              value={formatLkr(summary.totalsAfter.net)}
              hint={t('import.totalsAfter')}
              tone={summary.totalsAfter.net < 0 ? 'negative' : 'teal'}
              icon="scale"
            />
            <KpiCard
              icon="ledger"
              label={t('import.records')}
              value={formatNumber(summary.totalsAfter.count, 0)}
              hint={t('import.totalsAfter')}
            />
          </div>

          <dl className="mt-4 grid gap-x-6 gap-y-2 rounded-2xl bg-teal-50/70 px-3.5 py-3 text-sm sm:grid-cols-2">
            <div className="flex justify-between gap-3">
              <dt className="text-slate-500">{t('import.batch')}</dt>
              <dd className="break-all font-mono text-xs text-teal-950/85">{summary.batchId}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-slate-500">{t('import.file')}</dt>
              <dd className="truncate font-medium text-teal-950/85">{summary.fileName}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-slate-500">{t('import.counts')}</dt>
              <dd className="tnum font-medium text-teal-950/85">
                {summary.counts.created} / {summary.counts.updated} / {summary.counts.skipped} /{' '}
                {summary.counts.errors}
              </dd>
            </div>
          </dl>

          <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Link to="/" className="btn-secondary">
              {t('import.toDashboard')}
            </Link>
            <Link to="/ledger" className="btn-secondary">
              {t('import.toLedger')}
            </Link>
            <button
              type="button"
              className="btn-danger"
              disabled={summary.rolledBack || rollingBack}
              onClick={() =>
                setRollbackTarget({ batchId: summary.batchId, fileName: summary.fileName })
              }
            >
              {t('import.rollback')}
            </button>
            <button type="button" className="btn-ghost" onClick={onReset} disabled={rollingBack}>
              {t('import.another')}
            </button>
          </div>
        </SectionCard>
      )}

      {/* ----------------------------------------------------------- History */}
      <div className="mt-6">
        <SectionCard title={t('import.history')} icon="calendar">
          {history.loading && !history.data ? (
            <LoadingState />
          ) : history.error ? (
            <ErrorState
              message={t(errorMessageKey(history.error, 'error.unknown'))}
              onRetry={history.reload}
            />
          ) : batches.length === 0 ? (
            <EmptyState title={t('import.noHistory')} />
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-teal-900/10">
              <table className="min-w-full divide-y divide-teal-900/10">
                <thead className="bg-teal-50/70">
                  <tr>
                    <th className="th">{t('import.when')}</th>
                    <th className="th">{t('import.file')}</th>
                    <th className="th">{t('import.status')}</th>
                    <th className="th">{t('import.counts')}</th>
                    <th className="th">{t('import.totals')}</th>
                    <th className="th">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-teal-900/5">
                  {batches.map((batch) => (
                    <tr key={batch.id}>
                      <td className="td whitespace-normal text-slate-500">
                        {formatWhen(batch.startedAt, locale)}
                      </td>
                      <td className="td">
                        <p className="font-medium text-teal-950/85">{batch.fileName}</p>
                        <p className="font-mono text-[11px] text-slate-400">{batch.id}</p>
                      </td>
                      <td className="td">
                        <Badge tone={statusTone(batch.status)}>
                          {t(`import.batchStatus.${batch.status}` as MessageKey)}
                        </Badge>
                      </td>
                      <td className="td tnum">
                        {batch.counts.created} / {batch.counts.updated} / {batch.counts.skipped} /{' '}
                        {batch.counts.errors}
                      </td>
                      <td className="td tnum whitespace-normal">
                        <span className="block">{formatLkr(batch.totalsAfter.income)}</span>
                        <span className="block text-slate-500">
                          {formatLkr(batch.totalsAfter.expenses)} → {formatLkr(batch.totalsAfter.net)}
                        </span>
                      </td>
                      <td className="td">
                        {batch.status === 'committed' ? (
                          <button
                            type="button"
                            className="btn-ghost min-h-9 px-2.5 text-red-600 hover:bg-red-50"
                            disabled={rollingBack}
                            onClick={() =>
                              setRollbackTarget({ batchId: batch.id, fileName: batch.fileName })
                            }
                          >
                            {t('import.rollback')}
                          </button>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      </div>

      <ConfirmDialog
        open={rollbackTarget !== null}
        title={t('import.rollbackConfirm')}
        body={t('import.rollbackBody')}
        confirmLabel={t('import.rollback')}
        cancelLabel={t('common.cancel')}
        destructive
        busy={rollingBack}
        onConfirm={() => void onRollbackConfirmed()}
        onCancel={() => {
          if (!rollingBack) setRollbackTarget(null)
        }}
      />
    </div>
  )
}
