import { Badge } from '@/components/ui'
import { useI18n } from '@/lib/i18n'
import type { LogStatus } from '@/types/models'

/** Day status pill with its translated label. */
export function StatusBadge({ status }: { status: LogStatus }) {
  const { t } = useI18n()
  const tone =
    status === 'received'
      ? 'emerald'
      : status === 'pending'
        ? 'amber'
        : status === 'repair_day'
          ? 'rose'
          : 'sky'
  const labelKey =
    status === 'received'
      ? 'entry.status.received'
      : status === 'pending'
        ? 'entry.status.pending'
        : status === 'repair_day'
          ? 'entry.status.repair_day'
          : 'entry.status.leave'
  return <Badge tone={tone}>{t(labelKey)}</Badge>
}
