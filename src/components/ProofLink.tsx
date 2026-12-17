import { useI18n } from '@/lib/i18n'
import { isImageUrl, isPdfUrl } from '@/components/proof'

/** Compact proof cell for tables and cards: thumbnail for images, PDF or link badge otherwise. */
export function ProofLink({ url }: { url: string | null | undefined }) {
  const { t } = useI18n()
  if (!url) {
    return <span className="text-xs text-zinc-400">{t('logs.noProof')}</span>
  }
  const isImg = isImageUrl(url)
  const isPdf = !isImg && isPdfUrl(url)

  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      title={t('logs.proofOpen')}
      className="inline-flex items-center gap-1.5 rounded-lg text-xs font-medium text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600/40"
    >
      {isImg ? (
        <img
          src={url}
          alt={t('logs.proofOpen')}
          loading="lazy"
          className="h-9 w-9 rounded-md border border-zinc-200 bg-zinc-50 object-cover"
        />
      ) : (
        <span className="flex h-9 min-w-9 items-center justify-center rounded-md border border-zinc-200 bg-zinc-50 px-1.5 text-[10px] font-bold text-brand-700">
          {isPdf ? 'PDF' : t('entry.proofLinkBadge')}
        </span>
      )}
      <span className="hidden xl:inline">{t('common.open')}</span>
    </a>
  )
}
