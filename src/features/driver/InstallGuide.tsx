import { useEffect, useState } from 'react'
import { Icon } from '@/components/icons'
import { installPlatformFor } from '@/domain/driver'
import { useI18n } from '@/lib/i18n'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  const nav = window.navigator as Navigator & { standalone?: boolean }
  return (
    window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true
  )
}

/**
 * Phase 11 "Install on phone" guide for the driver: a real install button
 * when Chrome offers one (Android), plus plain steps for Android and
 * iPhone. Collapsed by default so the driver's one-screen form stays one
 * screen; the platform matching this phone is listed first.
 */
export function InstallGuide() {
  const { t } = useI18n()
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null)
  const [installed, setInstalled] = useState(isStandalone)

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault()
      setInstallEvent(event as BeforeInstallPromptEvent)
    }
    const onInstalled = () => {
      setInstalled(true)
      setInstallEvent(null)
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  const platform =
    typeof navigator === 'undefined'
      ? 'other'
      : installPlatformFor(navigator.userAgent, navigator.maxTouchPoints ?? 0)

  const android = (
    <div key="android">
      <h3 className="text-sm font-semibold text-ink-900">{t('driver.installAndroid')}</h3>
      <p className="mt-1 text-sm text-ink-500">{t('driver.installAndroidSteps')}</p>
    </div>
  )
  const ios = (
    <div key="ios">
      <h3 className="text-sm font-semibold text-ink-900">{t('driver.installIos')}</h3>
      <p className="mt-1 text-sm text-ink-500">{t('driver.installIosSteps')}</p>
    </div>
  )

  return (
    <details className="card p-4">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-[15px] font-semibold text-ink-900 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary/25 [&::-webkit-details-marker]:hidden">
        <Icon name="download" className="h-5 w-5 text-primary" aria-hidden />
        {t('driver.installTitle')}
        <Icon name="chevronRight" className="ml-auto h-5 w-5 text-ink-400" aria-hidden />
      </summary>
      <div className="mt-3 space-y-4 border-t border-line pt-4">
        {installed ? (
          <p className="flex items-center gap-2 text-sm font-medium text-success">
            <Icon name="check" className="h-5 w-5" aria-hidden />
            {t('driver.installDone')}
          </p>
        ) : (
          <>
            {installEvent && (
              <button
                type="button"
                className="btn-primary min-h-12 w-full text-base"
                onClick={() => {
                  void installEvent.prompt().then(async () => {
                    const choice = await installEvent.userChoice
                    if (choice.outcome === 'accepted') setInstalled(true)
                    setInstallEvent(null)
                  })
                }}
              >
                <Icon name="download" className="h-5 w-5" aria-hidden />
                {t('driver.installButton')}
              </button>
            )}
            {platform === 'ios' ? [ios, android] : [android, ios]}
          </>
        )}
      </div>
    </details>
  )
}
