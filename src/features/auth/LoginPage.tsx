import { useState, type FormEvent } from 'react'
import { FirebaseError } from 'firebase/app'
import { signInWithEmailAndPassword } from 'firebase/auth'
import { Navigate, useLocation } from 'react-router-dom'
import { homeFor, useAuth } from '@/app/authContext'
import { useConnectionStatus } from '@/hooks/useConnectionStatus'
import { getAuthInstance } from '@/lib/firebase'
import { useI18n, type MessageKey } from '@/lib/i18n'
import { LanguageToggle } from '@/app/LanguageToggle'
import { Icon } from '@/components/icons'
import { LogoMark } from '@/components/Logo'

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

  const offline = connectionStatus === 'offline'

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-2">
      {/* ---------- Brand panel (desktop) ---------- */}
      <section className="relative hidden overflow-hidden bg-primary text-on-primary lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-primary-container/60"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-32 -left-20 h-96 w-96 rounded-full bg-secondary/20"
        />
        <div className="relative flex items-center gap-3 animate-fade-up">
          <span
            aria-hidden
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-on-primary font-display text-base font-medium text-primary shadow-sm"
          >
            LK
          </span>
          <div>
            <p className="font-display text-lg font-medium text-on-primary">{t('app.company')}</p>
            <p className="text-sm text-on-primary/75">{t('app.tagline')}</p>
          </div>
        </div>
        <div className="relative animate-fade-up stagger-2">
          <span className="inline-flex items-center gap-2 rounded-full bg-on-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-on-primary/90">
            <span className="h-1.5 w-1.5 rounded-full bg-secondary-soft animate-pulse-soft" aria-hidden />
            KE 0595 · Fleet &amp; Finance
          </span>
          <h1 className="mt-4 font-display text-4xl font-medium text-on-primary xl:text-5xl">
            {t('app.name')}
          </h1>
          <p className="mt-4 max-w-md text-[15px] leading-relaxed text-on-primary/80">
            {t('dashboard.subtitle')}
          </p>
        </div>
        <p className="relative flex items-center gap-2 text-sm text-on-primary/80 animate-fade-up stagger-3">
          <Icon name={offline ? 'alert' : 'shield'} className="h-4 w-4 shrink-0" />
          {offline ? t('common.offline') : t('auth.offlineReady')}
        </p>
      </section>

      {/* ---------- Sign-in form ---------- */}
      <section className="relative flex min-h-screen items-center justify-center bg-bg px-4 py-12 sm:px-8 lg:min-h-0">
        <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
          <LanguageToggle />
        </div>
        <div className="card animate-fade-up w-full max-w-[420px] p-6 sm:p-8 shadow-sm">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <LogoMark size="h-11 w-11 text-base" />
            <div>
              <p className="font-display text-lg font-medium text-ink-900">
                {t('app.company')}
              </p>
              <p className="text-sm text-ink-500">{t('app.tagline')}</p>
            </div>
          </div>

          <h2 className="font-display text-3xl font-medium text-ink-900">{t('auth.title')}</h2>
          <p className="mt-1.5 text-sm text-ink-500">{t('app.company')}</p>

          <form onSubmit={handleSubmit} className="mt-8 space-y-4" noValidate>
            <div>
              <label className="label" htmlFor="email">
                {t('auth.email')}
              </label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
                inputMode="email"
                className="input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div>
              <label className="label" htmlFor="password">
                {t('auth.password')}
              </label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                className="input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            {errorKey && (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-danger/25 bg-danger-soft px-3 py-2.5 text-sm text-danger"
              >
                <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />
                {t(errorKey)}
              </p>
            )}

            <button type="submit" className="btn-primary min-h-12 w-full" disabled={submitting}>
              {submitting ? (
                <>
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-on-primary/40 border-t-on-primary" />
                  {t('auth.signingIn')}
                </>
              ) : (
                t('auth.signIn')
              )}
            </button>
          </form>

          <p
            className={`mt-6 flex items-start gap-2 text-sm lg:hidden ${
              offline
                ? 'rounded-lg border border-warning/25 bg-warning-soft px-3 py-2.5 text-warning'
                : 'text-ink-500'
            }`}
          >
            <Icon name={offline ? 'alert' : 'shield'} className="mt-0.5 h-4 w-4 shrink-0" />
            {offline ? t('common.offline') : t('auth.offlineReady')}
          </p>
          <p className="mt-8 text-center text-xs text-ink-400">
            {t('app.company')} · {t('app.tagline')}
          </p>
        </div>
      </section>
    </div>
  )
}
