import { useRef, useState, type ChangeEvent } from 'react'
import { useI18n } from '@/lib/i18n'
import { uploadProof, validateProofFile } from '@/services/storage'
import { errorMessageKey } from '@/components/errorMessage'
import { Icon } from '@/components/icons'
import { isImageUrl, isPdfUrl, type ProofValue } from '@/components/proof'

/**
 * Proof attachment shared by the daily entry and transaction forms: upload a
 * photo/PDF to Storage (with progress) or paste an external link.
 */
export function ProofInput({
  value,
  onChange,
  uid,
  disabled = false,
  idPrefix = 'proof',
}: {
  value: ProofValue
  onChange: (next: ProofValue) => void
  uid: string
  disabled?: boolean
  idPrefix?: string
}) {
  const { t } = useI18n()
  const fileRef = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleFile(file: File | undefined) {
    if (!file) return
    setError(null)
    const invalid = validateProofFile(file)
    if (invalid === 'type') {
      setError(t('entry.proofTypeError'))
      return
    }
    if (invalid === 'size') {
      setError(t('entry.proofSizeError'))
      return
    }
    setBusy(true)
    setProgress(0)
    try {
      const uploaded = await uploadProof(file, uid, (percent) => setProgress(percent))
      onChange({ url: uploaded.url, path: uploaded.path })
    } catch (reason) {
      setError(t(errorMessageKey(reason, 'entry.errorSave')))
    } finally {
      setBusy(false)
      setProgress(null)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    void handleFile(event.target.files?.[0])
  }

  const uploaded = Boolean(value.path && value.url)
  const isImage = value.url ? isImageUrl(value.url) : false
  const isPdf = value.url ? isPdfUrl(value.url, value.path) : false

  return (
    <div className="space-y-2">
      {value.url && (
        <div className="flex items-start gap-3 rounded-xl border border-success/25    p-3.5">
          {isImage ? (
            <a href={value.url} target="_blank" rel="noreferrer" className="shrink-0">
              <img
                src={value.url}
                alt={t('entry.proof')}
                className="h-20 w-20 rounded-lg border border-line bg-white object-cover"
              />
            </a>
          ) : (
            <a
              href={value.url}
              target="_blank"
              rel="noreferrer"
              className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl border border-line bg-white px-1 text-center text-xs font-semibold text-brand-700"
            >
              {isPdf ? 'PDF' : t('entry.proofLinkBadge')}
            </a>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-ink-700">
              {uploaded ? t('entry.uploadProof') : t('entry.proofUrl')}
            </p>
            <a
              href={value.url}
              target="_blank"
              rel="noreferrer"
              className="mt-0.5 block truncate text-xs text-brand-700 hover:underline"
            >
              {value.url}
            </a>
            {!disabled && (
              <button
                type="button"
                className="btn-ghost mt-1 min-h-9 px-2 text-xs text-danger hover:bg-danger-soft hover:text-danger"
                onClick={() => {
                  setError(null)
                  onChange({ url: null, path: null })
                }}
              >
                {t('entry.clearProof')}
              </button>
            )}
          </div>
        </div>
      )}

      <input
        ref={fileRef}
        id={`${idPrefix}-file`}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        className="sr-only"
        disabled={disabled || busy}
        onChange={onFileChange}
      />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="flex min-h-16 w-full flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-line-strong bg-subtle px-4 py-3 text-sm font-medium text-ink-700 transition-colors duration-150 hover:border-brand-600 hover:bg-brand-50 focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-600/25 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto sm:min-w-56"
          disabled={disabled || busy}
          onClick={() => fileRef.current?.click()}
        >
          <Icon name="import" className="h-5 w-5 text-ink-500" />
          {busy ? t('entry.uploading') : t('entry.uploadProof')}
        </button>
        {busy && progress !== null && (
          <span className="self-center text-xs font-medium text-ink-700 tnum">{progress}%</span>
        )}
      </div>
      {busy && progress !== null && (
        <div
          className="h-2 w-full overflow-hidden rounded-full bg-line"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
        >
          <div
            className="h-full rounded-full    transition-all"
            style={{ width: `${progress}%` }}
          />
        </div>
      )}

      {!uploaded && (
        <div>
          <label className="label text-xs" htmlFor={`${idPrefix}-url`}>
            {t('entry.orPasteLink')}
          </label>
          <input
            id={`${idPrefix}-url`}
            type="url"
            inputMode="url"
            placeholder="https://"
            className="input"
            disabled={disabled || busy}
            value={value.url ?? ''}
            onChange={(event) =>
              onChange({ url: event.target.value.trim() === '' ? null : event.target.value, path: null })
            }
          />
        </div>
      )}

      <p className="text-xs text-ink-500">{t('entry.proofHelp')}</p>
      {error && (
        <p role="alert" className="text-xs font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  )
}
