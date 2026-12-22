import { useEffect, useState } from 'react'

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const DISMISS_KEY = 'goodstat-pwa-dismissed'

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  const nav = window.navigator as Navigator & { standalone?: boolean }
  const matchStandalone = typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches
  return Boolean(matchStandalone || nav.standalone)
}

function isIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent
  return /iPhone|iPad|iPod/i.test(ua) && /Safari/i.test(ua) && !/CriOS|FxiOS/i.test(ua)
}

export function PwaInstallPrompt() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null)
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(DISMISS_KEY) === '1' } catch { return false }
  })
  const [showIosHint] = useState(() => !isStandalone() && isIosSafari())

  useEffect(() => {
    if (isStandalone()) return
    const onPrompt = (e: Event) => {
      e.preventDefault()
      setDeferred(e as BeforeInstallPromptEvent)
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    return () => window.removeEventListener('beforeinstallprompt', onPrompt)
  }, [])

  function dismiss() {
    setDismissed(true)
    setDeferred(null)
    try { localStorage.setItem(DISMISS_KEY, '1') } catch { /* ignore */ }
  }

  async function install() {
    if (!deferred) return
    await deferred.prompt()
    const choice = await deferred.userChoice
    if (choice.outcome === 'accepted') dismiss()
    else setDeferred(null)
  }

  if (dismissed || isStandalone()) return null

  if (deferred) {
    return (
      <div className="border-b border-line bg-surface px-4 py-2.5 text-sm" data-testid="pwa-install-banner">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="font-bold">Install goodstat</p>
            <p className="text-xs text-muted">Keep it on your home screen for offline court logging.</p>
          </div>
          <div className="flex shrink-0 gap-1.5">
            <button type="button" className="btn min-h-11 px-3 py-1.5 text-xs" onClick={() => void install()}>
              Install
            </button>
            <button type="button" className="btn-ghost min-h-11 px-2.5 py-1.5 text-xs" onClick={dismiss} aria-label="Dismiss install prompt">
              Later
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (showIosHint) {
    return (
      <div className="border-b border-line bg-surface px-4 py-2.5 text-xs" data-testid="ios-install-hint">
        <div className="flex items-center justify-between gap-2">
          <p>
            <strong>Add to Home Screen:</strong> tap Share, then <em>Add to Home Screen</em> for offline court stats.
          </p>
          <button type="button" className="btn-ghost min-h-11 shrink-0 px-2.5 py-1 text-xs" onClick={dismiss}>
            Got it
          </button>
        </div>
      </div>
    )
  }

  return null
}
