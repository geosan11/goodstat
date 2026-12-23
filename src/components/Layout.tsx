import { NavLink, Outlet } from 'react-router-dom'
import { SetupBanner } from './SetupBanner'
import { PwaInstallPrompt } from './PwaInstallPrompt'
import { SyncStatus } from './SyncStatus'
import { useAuth } from '../auth/AuthProvider'
import { ThemeToggle } from './ThemeToggle'
import { BrandLockup } from './BrandMark'

const tabs = [
  { to: '/', label: 'Games', end: true },
  { to: '/teams', label: 'Teams' },
  { to: '/profile', label: 'Profile' },
]

export function Layout() {
  const { configured, user } = useAuth()
  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col overflow-x-clip bg-bg text-fg">
      <header className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-bg/95 px-4 py-2.5 backdrop-blur">
        <NavLink to="/" aria-label="goodStat home" className="flex min-h-11 items-center"><BrandLockup className="h-9 w-auto" /></NavLink>
        <div className="flex items-center gap-2">
          <SyncStatus signedIn={Boolean(user)} />
          <ThemeToggle />
        </div>
      </header>
      {!configured && <SetupBanner />}
      <PwaInstallPrompt />
      <main className="flex-1 px-4 pb-24 pt-4">
        <Outlet />
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-10 mx-auto grid max-w-xl grid-cols-3 border-t border-line bg-bg pb-[env(safe-area-inset-bottom)]">
        {tabs.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            end={t.end}
            className={({ isActive }) =>
              'flex min-h-12 items-center justify-center text-sm font-bold ' + (isActive ? 'text-fg underline decoration-2 underline-offset-8' : 'text-muted')
            }
          >
            {t.label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
