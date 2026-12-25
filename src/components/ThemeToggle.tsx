import { useEffect, useState } from 'react'
import { applyTheme, readStoredTheme, wipeTheme, type Theme } from '../lib/themeTransition'

function resolveAppearance(t: Theme): 'light' | 'dark' {
  if (t === 'light' || t === 'dark') return t
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  return 'light'
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(readStoredTheme)
  useEffect(() => { applyTheme(theme) }, [theme])
  const next: Theme = theme === 'system' ? 'dark' : theme === 'dark' ? 'light' : 'system'
  const icon = theme === 'dark'
    ? <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
    : theme === 'light'
      ? <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" /></>
      : <><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" stroke="none" /></>
  return (
    <button
      type="button"
      onClick={(e) => {
        const target = next
        if (resolveAppearance(theme) === resolveAppearance(target)) {
          applyTheme(target)
          setTheme(target)
          return
        }
        wipeTheme(() => { applyTheme(target); setTheme(target) }, e)
      }}
      className="relative flex h-11 w-11 items-center justify-center rounded-full text-fg transition-colors hover:bg-brand-soft"
      aria-label={'Theme: ' + theme}
      title={'Theme: ' + theme}
    >
      <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false">
        {icon}
      </svg>
    </button>
  )
}
