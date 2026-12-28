import { useEffect, useState } from 'react'
import { applyTheme, readStoredTheme, wipeTheme, type Theme } from '../lib/themeTransition'

type Appearance = 'light' | 'dark'

function systemPrefersDark(): boolean {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  }
  return false
}

/** The light/dark appearance actually on screen for a stored preference. */
export function resolveAppearance(t: Theme, systemDark: boolean = systemPrefersDark()): Appearance {
  if (t === 'light' || t === 'dark') return t
  return systemDark ? 'dark' : 'light'
}

/**
 * Sun/moon toggle: one click always flips the appearance that is currently visible.
 * The old 3-way cycle (system -> dark -> light -> system) could land on a mode whose
 * appearance matched the current one, so the icon changed but the screen did not.
 */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(readStoredTheme)
  const [systemDark, setSystemDark] = useState<boolean>(systemPrefersDark)
  useEffect(() => { applyTheme(theme) }, [theme])
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => setSystemDark(mq.matches)
    onChange()
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange)
      return () => mq.removeEventListener('change', onChange)
    }
    return undefined
  }, [])
  const appearance = resolveAppearance(theme, systemDark)
  const next: Appearance = appearance === 'dark' ? 'light' : 'dark'
  const icon = appearance === 'dark'
    ? <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
    : <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" /></>
  return (
    <button
      type="button"
      onClick={(e) => {
        const target = next
        // Apply straight away so <html data-theme>, storage and React state commit on this click.
        wipeTheme(() => { applyTheme(target); setTheme(target) }, e)
      }}
      className="relative flex h-11 w-11 items-center justify-center rounded-full text-fg transition-colors hover:bg-brand-soft"
      aria-label={'Theme: ' + appearance + '. Switch to ' + next + ' mode'}
      title={'Theme: ' + appearance}
      data-appearance={appearance}
    >
      <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false">
        {icon}
      </svg>
    </button>
  )
}
