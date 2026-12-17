import { useState, type FormEvent } from 'react'
import { FirebaseError } from 'firebase/app'
import { signInWithEmailAndPassword } from 'firebase/auth'
import { Navigate, useLocation } from 'react-router-dom'
import { homeFor, useAuth } from '@/app/authContext'
import { useConnectionStatus } from '@/hooks/useConnectionStatus'
import { getAuthInstance } from '@/lib/firebase'
import { useI18n, type MessageKey } from '@/lib/i18n'
import { LanguageToggle } from '@/app/LanguageToggle'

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

  return (
    <div className="flex min-h-screen flex-col bg-zinc-50 lg:flex-row">
      <section className="flex flex-col justify-between bg-brand-900 px-6 py-8 text-brand-50 lg:w-[44%] lg:px-12 lg:py-12">
        <div>
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-400 text-lg font-black text-brand-950">
              LK
            </span>
            <div>
              <p className="text-sm font-semibold tracking-wide text-brand-100">
                {t('app.company')}
              </p>
              <p className="text-xs text-brand-200">{t('app.tagline')}</p>
            </div>
          </div>
          <h1 className="mt-10 max-w-sm text-3xl font-semibold leading-tight tracking-tight lg:mt-16 lg:text-4xl">
            {t('app.name')}
          </h1>
          <p className="mt-3 max-w-sm text-sm leading-relaxed text-brand-100">
            {t('dashboard.subtitle')}
          </p>
        </div>
        <p
          className={`mt-6 text-xs ${
            connectionStatus === 'offline'
              ? 'rounded-lg bg-amber-500/20 px-3 py-2 text-amber-200'
              : 'hidden text-brand-300 lg:mt-10 lg:block'
          }`}
        >
          {connectionStatus === 'offline' ? t('common.offline') : t('auth.offlineReady')}
        </p>
      </section>

      <section className="flex flex-1 items-center justify-center px-4 py-10 sm:px-6">
        <div className="w-full max-w-sm">
          <div className="mb-6 flex items-center justify-between">
            <h2 className="text-xl font-semibold tracking-tight text-zinc-900">{t('auth.title')}</h2>
            <LanguageToggle />
          </div>

          <form onSubmit={handleSubmit} className="card space-y-4 p-5 sm:p-6" noValidate>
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
              <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
                {t(errorKey)}
              </p>
            )}

            <button type="submit" className="btn-primary w-full" disabled={submitting}>
              {submitting ? t('auth.signingIn') : t('auth.signIn')}
            </button>
          </form>

          <p className="mt-4 text-center text-xs text-zinc-500">{t('app.company')}</p>
        </div>
      </section>
    </div>
  )
}
