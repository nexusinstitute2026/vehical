import type { ReactNode } from 'react'

/**
 * Inline SVG icon set (stroke style, currentColor). No icon dependency:
 * every screen shares these so navigation, KPIs and states look consistent.
 */
export type IconName =
  | 'dashboard'
  | 'home'
  | 'entry'
  | 'truck'
  | 'ledger'
  | 'plus'
  | 'driver'
  | 'import'
  | 'settings'
  | 'more'
  | 'wallet'
  | 'receipt'
  | 'scale'
  | 'route'
  | 'fuel'
  | 'coins'
  | 'calendar'
  | 'logout'
  | 'check'
  | 'alert'
  | 'inbox'
  | 'x'
  | 'search'
  | 'download'
  | 'printer'
  | 'chevronRight'
  | 'chevronLeft'
  | 'shield'
  | 'sparkle'
  | 'bell'

const PATHS: Record<IconName, ReactNode> = {
  dashboard: (
    <>
      <rect x="3" y="3" width="7" height="9" rx="1.5" />
      <rect x="14" y="3" width="7" height="5" rx="1.5" />
      <rect x="14" y="12" width="7" height="9" rx="1.5" />
      <rect x="3" y="16" width="7" height="5" rx="1.5" />
    </>
  ),
  home: (
    <>
      <path d="m3.5 10.5 8.5-7 8.5 7" />
      <path d="M5.5 9.5V20a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V9.5" />
      <path d="M9.5 21v-6h5v6" />
    </>
  ),
  entry: (
    <>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </>
  ),
  truck: (
    <>
      <path d="M2 6a1 1 0 0 1 1-1h11v11H3a1 1 0 0 1-1-1Z" />
      <path d="M14 9h4l3.5 3.5V16H14" />
      <circle cx="6.5" cy="17.5" r="1.8" />
      <circle cx="17" cy="17.5" r="1.8" />
      <path d="M8.3 17.5h6.9" />
    </>
  ),
  ledger: (
    <>
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V4a1 1 0 0 0-1-1H6.5A2.5 2.5 0 0 0 4 5.5Z" />
      <path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5" />
      <path d="M9 7h7M9 11h5" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  driver: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="2.6" />
      <path d="M12 3v6.4M3.6 15.5l5.9-2M20.4 15.5l-5.9-2" />
    </>
  ),
  import: (
    <>
      <path d="M12 15V4" />
      <path d="m6.5 9.5 5.5-5.5 5.5 5.5" />
      <path d="M4 16v3.5A1.5 1.5 0 0 0 5.5 21h13a1.5 1.5 0 0 0 1.5-1.5V16" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none" />
    </>
  ),
  wallet: (
    <>
      <path d="M3 7a2 2 0 0 1 2-2h13a1 1 0 0 1 1 1v2" />
      <path d="M3 7v11a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1H5a2 2 0 0 1-2-2Z" />
      <circle cx="16.5" cy="15" r="1.3" fill="currentColor" stroke="none" />
    </>
  ),
  receipt: (
    <>
      <path d="M5 3h14v18l-2.3-1.6L14.4 21l-2.4-1.6L9.6 21l-2.3-1.6L5 21Z" />
      <path d="M9 8h6M9 12h6" />
    </>
  ),
  scale: (
    <>
      <path d="M12 3v18M7 21h10" />
      <path d="M5 7h14" />
      <path d="m5 7-2.5 6a3.6 3.6 0 0 0 5 0Z" />
      <path d="m19 7-2.5 6a3.6 3.6 0 0 0 5 0Z" />
    </>
  ),
  route: (
    <>
      <circle cx="6" cy="19" r="2.5" />
      <circle cx="18" cy="5" r="2.5" />
      <path d="M8.5 19H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h.5" />
    </>
  ),
  fuel: (
    <>
      <path d="M5 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16" />
      <path d="M3.5 21h13" />
      <path d="M15 9h2.5A1.5 1.5 0 0 1 19 10.5V16a2 2 0 0 0 4 0V9.8a2 2 0 0 0-.6-1.4L20 6" />
      <path d="M8 7h4v4H8z" />
    </>
  ),
  coins: (
    <>
      <circle cx="9" cy="9" r="6" />
      <path d="M14.6 5.4A6 6 0 1 1 9 20.9" />
      <path d="M9 6.5v5M7.2 8.2c.5-.6 3.1-.6 3.6 0M7.2 10.2c.5.6 3.1.6 3.6 0" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
      <path d="m9 16 2 2 4-4" />
    </>
  ),
  logout: (
    <>
      <path d="M9 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3" />
      <path d="m16 17 5-5-5-5M21 12H9" />
    </>
  ),
  check: <path d="m4.5 12.5 5 5 10-11" />,
  alert: (
    <>
      <path d="M12 3.5 2.8 20h18.4Z" />
      <path d="M12 10v4.5" />
      <circle cx="12" cy="17.2" r="0.6" fill="currentColor" stroke="none" />
    </>
  ),
  inbox: (
    <>
      <path d="M3 13.5 5.6 5h12.8L21 13.5V19a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 19Z" />
      <path d="M3 13.5h6l1.2 2h3.6l1.2-2h6" />
    </>
  ),
  x: <path d="M6 6l12 12M18 6 6 18" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20.5 20.5-4.6-4.6" />
    </>
  ),
  download: (
    <>
      <path d="M12 4v11" />
      <path d="m6.5 10.5 5.5 5.5 5.5-5.5" />
      <path d="M4 19.5h16" />
    </>
  ),
  printer: (
    <>
      <path d="M7 8V3h10v5" />
      <path d="M5 8h14a2 2 0 0 1 2 2v6h-4" />
      <path d="M3 16v-6a2 2 0 0 1 2-2" />
      <rect x="7" y="14" width="10" height="7" rx="1" />
    </>
  ),
  chevronRight: <path d="m9 5 7 7-7 7" />,
  chevronLeft: <path d="m15 5-7 7 7 7" />,
  shield: (
    <>
      <path d="M12 3 5 5.8v5.4c0 4.6 3 7.7 7 9.3 4-1.6 7-4.7 7-9.3V5.8Z" />
      <path d="m9 11.8 2.2 2.2L15.4 9.8" />
    </>
  ),
  sparkle: (
    <path d="M12 3c.7 4.8 2.4 6.9 7 8-4.6 1.1-6.3 3.2-7 8-.7-4.8-2.4-6.9-7-8 4.6-1.1 6.3-3.2 7-8Z" />
  ),
  bell: (
    <>
      <path d="M18 16.5H6c1.2-1.6 1.8-3.4 1.8-5.7a4.2 4.2 0 0 1 8.4 0c0 2.3.6 4.1 1.8 5.7Z" />
      <path d="M10 20a2.2 2.2 0 0 0 4 0" />
      <path d="M12 3.5v2.3" />
    </>
  ),
}

export function Icon({
  name,
  className = 'h-5 w-5',
}: {
  name: IconName
  className?: string
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  )
}

/** Plain outline tile that holds an icon (headers, states). */
export function IconChip({
  name,
  iconClassName = 'h-5 w-5',
}: {
  name: IconName
  className?: string
  iconClassName?: string
}) {
  return (
    <span
      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line bg-subtle text-ink-500"
      aria-hidden
    >
      <Icon name={name} className={iconClassName} />
    </span>
  )
}
