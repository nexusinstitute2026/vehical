/** Deep-green serif logo mark used in the shell, login, splash and message screens. */
export function LogoMark({ size = 'h-10 w-10 text-sm' }: { size?: string }) {
  return (
    <span
      aria-hidden
      className={`flex ${size} shrink-0 items-center justify-center rounded-lg bg-primary font-display font-medium text-on-primary`}
    >
      LK
    </span>
  )
}
