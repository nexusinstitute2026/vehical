import { useState, type FormEvent } from 'react'
import { FirebaseError } from 'firebase/app'
import { signInWithEmailAndPassword } from 'firebase/auth'
import { Navigate, useLocation } from 'react-router-dom'
import { homeFor, useAuth } from '@/app/authContext'
import { useConnectionStatus } from '@/hooks/useConnectionStatus'
import { getAuthInstance } from '@/lib/firebase'
import { useI18n, type MessageKey } from '@/lib/i18n'
import { LanguageToggle } from '@/app/LanguageToggle'
import { Icon, type IconName } from '@/components/icons'

/** Bright fleet illustration: sun, hills, road and the KE0595 vehicle. */
function FleetIllustration() {
  return (
    <svg
      viewBox="0 0 520 300"
      role="img"
      aria-label="KE0595"
      className="h-auto w-full max-w-[520px]"
    >
      <defs>
        <linearGradient id="lk-sky" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#bae6fd" />
          <stop offset="55%" stopColor="#ccfbf1" />
          <stop offset="100%" stopColor="#fef3c7" />
        </linearGradient>
        <linearGradient id="lk-van" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#0d9488" />
          <stop offset="60%" stopColor="#10b981" />
          <stop offset="100%" stopColor="#0ea5e9" />
        </linearGradient>
        <linearGradient id="lk-sun" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fde047" />
          <stop offset="100%" stopColor="#fb923c" />
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="512" height="292" rx="36" fill="url(#lk-sky)" />
      <circle cx="438" cy="62" r="34" fill="url(#lk-sun)" />
      <circle cx="438" cy="62" r="48" fill="#fbbf24" opacity="0.25" />
      <g fill="#ffffff" opacity="0.9">
        <ellipse cx="105" cy="58" rx="42" ry="16" />
        <ellipse cx="135" cy="48" rx="30" ry="14" />
        <ellipse cx="300" cy="42" rx="36" ry="13" />
      </g>
      <path d="M4 205 Q120 150 245 195 T516 185 V296 H4Z" fill="#6ee7b7" opacity="0.75" />
      <path d="M4 232 Q150 190 290 222 T516 218 V296 H4Z" fill="#34d399" opacity="0.8" />
      {/* palm trees */}
      <g stroke="#047857" strokeWidth="6" strokeLinecap="round" fill="none">
        <path d="M62 232 q4-34-6-52" />
        <path d="M56 180 q-24-14-38-4M56 180 q-8-24 6-34M56 180 q16-20 34-16M56 180 q26-8 36 6" strokeWidth="5" />
        <path d="M462 238 q-3-30 5-46" />
        <path d="M467 192 q-22-12-34-3M467 192 q-6-22 6-30M467 192 q15-17 30-13" strokeWidth="5" />
      </g>
      {/* road */}
      <path d="M4 262 H516 V296 H4Z" fill="#134e4a" opacity="0.88" />
      <g fill="#fde68a">
        <rect x="28" y="276" width="42" height="7" rx="3.5" />
        <rect x="104" y="276" width="42" height="7" rx="3.5" />
        <rect x="374" y="276" width="42" height="7" rx="3.5" />
        <rect x="450" y="276" width="42" height="7" rx="3.5" />
      </g>
      {/* vehicle */}
      <g>
        <path
          d="M118 244 v-58 a14 14 0 0 1 14-14 h150 l44 40 h62 a16 16 0 0 1 16 16 v16 a10 10 0 0 1-10 10 h-18"
          fill="url(#lk-van)"
        />
        <path d="M118 244 h44 M206 244 h118 M368 244 h26" stroke="#0f766e" strokeWidth="10" strokeLinecap="round" />
        <rect x="140" y="186" width="52" height="34" rx="8" fill="#e0f2fe" />
        <rect x="204" y="186" width="52" height="34" rx="8" fill="#e0f2fe" />
        <path d="M292 186 h34 l30 28 h-64Z" fill="#bae6fd" />
        <rect x="132" y="228" width="252" height="9" rx="4.5" fill="#fbbf24" />
        <circle cx="184" cy="246" r="24" fill="#0f172a" />
        <circle cx="184" cy="246" r="11" fill="#e2e8f0" />
        <circle cx="346" cy="246" r="24" fill="#0f172a" />
        <circle cx="346" cy="246" r="11" fill="#e2e8f0" />
        <rect x="228" y="196" width="76" height="26" rx="8" fill="#ffffff" />
        <text
          x="266"
          y="214"
          textAnchor="middle"
          fontSize="17"
          fontWeight="900"
          fill="#065f46"
          fontFamily="ui-sans-serif, system-ui, sans-serif"
        >
          KE0595
        </text>
      </g>
      {/* coins */}
      <g fontFamily="ui-sans-serif, system-ui, sans-serif" fontWeight="900">
        <circle cx="92" cy="122" r="21" fill="#fbbf24" stroke="#f59e0b" strokeWidth="4" />
        <text x="92" y="129" textAnchor="middle" fontSize="17" fill="#92400e">
          Rs
        </text>
        <circle cx="428" cy="132" r="16" fill="#fde047" stroke="#f59e0b" strokeWidth="4" />
        <text x="428" y="138" textAnchor="middle" fontSize="13" fill="#92400e">
          Rs
        </text>
      </g>
    </svg>
  )
}

export function LoginPage() {
  const { status, profile } = useAuth()
  const { t } = useI18n()
  const connectionStatus = useConnectionStatus()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errorKey, setErrorKey] = useState<MessageKey | null>(null)
  const [submitting, setSubmitting] = useState(false)

  if (status === 'signedIn' && profile) {
    const from = (location.state as { from?: string } | null)?.from
    return <Navigate to={from && from !== '/login' ? from : homeFor(profile.role)} replace />
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setErrorKey(null)
    setSubmitting(true)
    try {
      await signInWithEmailAndPassword(getAuthInstance(), email.trim(), password)
    } catch (error) {
      const code = error instanceof FirebaseError ? error.code : ''
      if (code === 'auth/too-many-requests') setErrorKey('auth.tooMany')
      else setErrorKey('auth.invalid')
    } finally {
      setSubmitting(false)
    }
  }

  const chips: { icon: IconName; label: string; classes: string }[] = [
    {
      icon: 'truck',
      label: 'KE0595',
      classes: 'bg-teal-600 text-white shadow-teal-600/30',
    },
    {
      icon: 'wallet',
      label: 'LKR',
      classes: 'bg-amber-400 text-amber-950 shadow-amber-500/40',
    },
    {
      icon: 'entry',
      label: t('nav.entry'),
      classes: 'bg-sky-500 text-white shadow-sky-500/30',
    },
    {
      icon: 'ledger',
      label: t('nav.ledger'),
      classes: 'bg-rose-500 text-white shadow-rose-500/30',
    },
  ]

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden lg:flex-row">
      <span
        aria-hidden
        className="pointer-events-none absolute -left-24 top-24 h-72 w-72 rounded-full bg-teal-300/30 blur-3xl"
      />
      <span
        aria-hidden
        className="pointer-events-none absolute -right-20 bottom-10 h-80 w-80 rounded-full bg-amber-300/35 blur-3xl"
      />

      {/* ---------- Hero ---------- */}
      <section className="relative flex flex-col justify-center px-5 pb-2 pt-8 sm:px-10 lg:w-[52%] lg:px-14 lg:py-12">
        <div className="flex items-center gap-3">
          <span className="relative flex h-14 w-14 items-center justify-center overflow-hidden rounded-[1.3rem] bg-gradient-to-br from-amber-300 via-orange-400 to-rose-400 text-xl font-black text-white shadow-xl shadow-orange-400/40 ring-2 ring-white/70">
            LK
            <span className="absolute -right-2 -top-3 h-7 w-7 rounded-full bg-white/35 blur-[2px]" />
          </span>
          <div>
            <p className="text-base font-black tracking-tight text-teal-950">{t('app.company')}</p>
            <p className="text-sm font-bold text-teal-900/60">{t('app.tagline')}</p>
          </div>
        </div>

        <h1 className="mt-8 max-w-lg text-4xl font-black leading-[1.05] tracking-tight text-teal-950 sm:text-5xl lg:mt-12 lg:text-6xl">
          {t('app.name')}
          <span
            aria-hidden
            className="mt-3 block h-2 w-28 rounded-full bg-gradient-to-r from-amber-400 via-orange-400 to-rose-400"
          />
        </h1>
        <p className="mt-4 max-w-md text-base font-medium leading-relaxed text-teal-950/65">
          {t('dashboard.subtitle')}
        </p>

        <div className="animate-float mt-7 hidden sm:block">
          <FleetIllustration />
        </div>

        <div className="mt-6 flex flex-wrap gap-2">
          {chips.map((chip) => (
            <span
              key={chip.label}
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-black shadow-lg ${chip.classes}`}
            >
              <Icon name={chip.icon} className="h-4 w-4" />
              {chip.label}
            </span>
          ))}
        </div>

        <p
          className={`mt-6 flex items-center gap-2 text-sm font-bold ${
            connectionStatus === 'offline'
              ? 'rounded-2xl border-2 border-amber-200 bg-amber-50 px-4 py-3 text-amber-900'
              : 'text-teal-900/60'
          }`}
        >
          <Icon
            name={connectionStatus === 'offline' ? 'alert' : 'shield'}
            className="h-5 w-5 shrink-0"
          />
          {connectionStatus === 'offline' ? t('common.offline') : t('auth.offlineReady')}
        </p>
      </section>

      {/* ---------- Sign-in form ---------- */}
      <section className="relative flex flex-1 items-center justify-center px-4 py-8 sm:px-8 lg:py-12">
        <div className="animate-pop w-full max-w-md">
          <div className="mb-5 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-3xl font-black tracking-tight text-teal-950">
                {t('auth.title')}
              </h2>
              <p className="mt-1 text-sm font-bold text-teal-900/55">{t('app.company')}</p>
            </div>
            <LanguageToggle />
          </div>

          <form
            onSubmit={handleSubmit}
            className="card relative overflow-hidden p-6 sm:p-8"
            noValidate
          >
            <span
              aria-hidden
              className="absolute inset-x-0 top-0 h-2 bg-gradient-to-r from-teal-500 via-emerald-400 to-amber-400"
            />
            <div className="space-y-5">
              <div>
                <label className="label" htmlFor="email">
                  {t('auth.email')}
                </label>
                <div className="relative">
                  <Icon
                    name="driver"
                    className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-teal-600"
                  />
                  <input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                    inputMode="email"
                    className="input pl-12"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
              </div>
              <div>
                <label className="label" htmlFor="password">
                  {t('auth.password')}
                </label>
                <div className="relative">
                  <Icon
                    name="shield"
                    className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-amber-500"
                  />
                  <input
                    id="password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                    className="input pl-12"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
              </div>

              {errorKey && (
                <p
                  role="alert"
                  className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-700"
                >
                  <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />
                  {t(errorKey)}
                </p>
              )}

              <button
                type="submit"
                className="btn-primary min-h-14 w-full text-base"
                disabled={submitting}
              >
                {submitting ? (
                  <>
                    <span className="h-5 w-5 animate-spin rounded-full border-[3px] border-white/40 border-t-white" />
                    {t('auth.signingIn')}
                  </>
                ) : (
                  <>
                    {t('auth.signIn')}
                    <Icon name="chevronRight" className="h-5 w-5" />
                  </>
                )}
              </button>
            </div>
          </form>

          <p className="mt-5 text-center text-xs font-bold text-teal-900/50">
            {t('app.company')} · {t('app.tagline')}
          </p>
        </div>
      </section>
    </div>
  )
}
