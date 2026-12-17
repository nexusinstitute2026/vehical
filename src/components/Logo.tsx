/** Flat solid teal logo mark used in the shell, login, splash and message screens. */
export function LogoMark({ size = 'h-10 w-10 text-sm' }: { size?: string }) {
  return (
    <span
      aria-hidden
      className={`flex ${size} shrink-0 items-center justify-center rounded-lg bg-brand-600 font-semibold text-white`}
    >
      LK
    </span>
  )
}
