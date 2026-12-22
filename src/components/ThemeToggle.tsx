import { useEffect, useState } from 'react'

type Theme = 'light' | 'dark' | 'system'

function apply(theme: Theme) {
  const root = document.documentElement
  if (theme === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', theme)
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem('goodstat-theme') as Theme) || 'system')
  useEffect(() => { apply(theme); localStorage.setItem('goodstat-theme', theme) }, [theme])
  const next: Theme = theme === 'system' ? 'dark' : theme === 'dark' ? 'light' : 'system'
  return (
    <button type="button" onClick={() => setTheme(next)} className="rounded-full border border-line px-3 py-1 text-xs font-semibold" aria-label={'Theme: ' + theme}>
      {theme === 'system' ? 'Auto' : theme === 'dark' ? 'Dark' : 'Light'}
    </button>
  )
}
