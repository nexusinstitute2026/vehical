import { useI18n } from '@/lib/i18n'
import { isImageUrl, isPdfUrl } from '@/components/proof'

/** Compact proof cell for tables and cards: thumbnail for images, PDF or link badge otherwise. */
export function ProofLink({ url }: { url: string | null | undefined }) {
  const { t } = useI18n()
  if (!url) {
    return <span className="text-xs text-slate-400">{t('logs.noProof')}</span>
  }
  const isImg = isImageUrl(url)
  const isPdf = !isImg && isPdfUrl(url)

  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      title={t('logs.proofOpen')}
      className="inline-flex items-center gap-1.5 rounded-2xl text-xs font-extrabold text-teal-700 hover:underline focus:outline-none focus-visible:ring-4 focus-visible:ring-amber-300/70"
    >
      {isImg ? (
        <img
          src={url}
          alt={t('logs.proofOpen')}
          loading="lazy"
          className="h-9 w-9 rounded-md border border-teal-900/10 bg-teal-50/70 object-cover"
        />
      ) : (
        <span className="flex h-9 min-w-9 items-center justify-center rounded-md border border-teal-900/10 bg-teal-50/70 px-1.5 text-[10px] font-bold text-teal-700">
          {isPdf ? 'PDF' : t('entry.proofLinkBadge')}
        </span>
      )}
      <span className="hidden xl:inline">{t('common.open')}</span>
    </a>
  )
}
