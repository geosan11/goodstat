import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useEffect, useState, type ReactNode } from 'react'
import { readOAuthCallbackError, takeOAuthCallbackMessage } from '../lib/oauth'
import { SetupBanner } from './SetupBanner'
import { PwaInstallPrompt } from './PwaInstallPrompt'
import { SyncStatus } from './SyncStatus'
import { useAuth } from '../auth/AuthProvider'
import { ThemeToggle } from './ThemeToggle'
import { BrandLockup } from './BrandMark'
import { focusStartGame } from '../lib/startGame'
import { LiveAlertBanner } from './LiveAlerts'
import { CelebrationToast } from './CelebrationToast'
import { CelebrationWatcher } from './CelebrationWatcher'

type IconProps = { className?: string }
const svgProps = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.9,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  focusable: 'false' as const,
}
const PlusIcon = ({ className = 'h-6 w-6' }: IconProps) => (
  <svg className={className} {...svgProps}><path d="M12 5v14M5 12h14" /></svg>
)
const FeedIcon = ({ className = 'h-6 w-6' }: IconProps) => (
  <svg className={className} {...svgProps}><path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z" /></svg>
)
const GamesIcon = ({ className = 'h-6 w-6' }: IconProps) => (
  <svg className={className} {...svgProps}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M3.5 12h17M12 3.5v17M6 6c3 3.2 3 8.8 0 12M18 6c-3 3.2-3 8.8 0 12" />
  </svg>
)
const TeamsIcon = ({ className = 'h-6 w-6' }: IconProps) => (
  <svg className={className} {...svgProps}>
    <circle cx="9" cy="8.5" r="3.2" />
    <path d="M3.5 19.5c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5" />
    <circle cx="16.5" cy="9.5" r="2.5" />
    <path d="M15.5 14.6c2.4.1 4.3 1.8 4.9 4.6" />
  </svg>
)
const TrophyIcon = ({ className = 'h-6 w-6' }: IconProps) => (
  <svg className={className} {...svgProps}>
    <path d="M7 4h10v5a5 5 0 0 1-10 0z" />
    <path d="M7 6H4.5a2.5 2.5 0 0 0 2.7 4M17 6h2.5a2.5 2.5 0 0 1-2.7 4" />
    <path d="M12 14v3.5M8.5 20h7M9.5 17.5h5" />
  </svg>
)
const CalendarIcon = ({ className = 'h-6 w-6' }: IconProps) => (
  <svg className={className} {...svgProps}>
    <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
    <path d="M8 3.5v3M16 3.5v3M3.5 10h17" />
  </svg>
)
const MarketIcon = ({ className = 'h-6 w-6' }: IconProps) => (
  <svg className={className} {...svgProps}>
    <path d="M5 8h14l-1 11.2a1.5 1.5 0 0 1-1.5 1.3h-9A1.5 1.5 0 0 1 6 19.2z" />
    <path d="M9 10V6.5a3 3 0 0 1 6 0V10" />
  </svg>
)
const ProfileIcon = ({ className = 'h-6 w-6' }: IconProps) => (
  <svg className={className} {...svgProps}><circle cx="12" cy="8" r="3.8" /><path d="M4.8 20c.8-4 3.6-6 7.2-6s6.4 2 7.2 6" /></svg>
)

const tabs: { to: string; label: string; end?: boolean; icon: (p: IconProps) => ReactNode }[] = [
  { to: '/feed', label: 'Feed', icon: FeedIcon },
  { to: '/', label: 'Games', end: true, icon: GamesIcon },
  { to: '/teams', label: 'Teams', icon: TeamsIcon },
  { to: '/marketplace', label: 'Market', icon: MarketIcon },
  { to: '/players', label: 'Profile', icon: ProfileIcon },
]

const desktopExtras: { to: string; label: string; end?: boolean; icon: (p: IconProps) => ReactNode }[] = [
  { to: '/events', label: 'Events', icon: CalendarIcon },
  { to: '/standings', label: 'Standings', icon: TrophyIcon },
]

function useIsDesktop() {
  const [desktop, setDesktop] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1024px)').matches
      : false,
  )
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(min-width: 1024px)')
    const update = () => setDesktop(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])
  return desktop
}

export function Layout() {
  const isDesktop = useIsDesktop()
  const { configured, user } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()

  // Google/Supabase return OAuth failures to the Site URL (usually "/").
  // Move the user to the sign-in screen, which shows a friendly message.
  useEffect(() => {
    if (location.pathname === '/auth') return
    if (!readOAuthCallbackError(window.location.href)) return
    takeOAuthCallbackMessage()
    navigate('/auth', { replace: true })
  }, [location.pathname, location.search, location.hash, navigate])

  const onQuickLog = location.pathname.startsWith('/games/')

  function newGame() {
    if (location.pathname === '/') {
      focusStartGame()
      return
    }
    navigate('/', { state: { startGame: true } })
  }

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col overflow-x-clip bg-bg text-fg lg:max-w-5xl">
      <header className="app-header sticky top-0 z-20 flex h-14 items-center justify-between px-3 pt-[env(safe-area-inset-top)] backdrop-blur-md lg:px-6">
        <NavLink to="/" aria-label="goodStat home" className="flex min-h-11 items-center px-1">
          <BrandLockup className="h-8 w-auto" />
        </NavLink>
        <div className="flex items-center justify-end gap-0.5">
          <NavLink
            to="/standings"
            aria-label="Standings & Leaderboards"
            title="Standings & Leaderboards"
            data-testid="topbar-standings"
            className={({ isActive }) =>
              'flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-brand-soft lg:hidden ' +
              (isActive ? 'bg-brand-soft text-brand' : 'text-fg')
            }
          >
            <TrophyIcon />
          </NavLink>
          <SyncStatus signedIn={Boolean(user)} />
          <ThemeToggle />
        </div>
      </header>
      {!configured && <SetupBanner />}
      <LiveAlertBanner />
      <CelebrationWatcher />
      <CelebrationToast />
      <PwaInstallPrompt />

      <div className="flex flex-1 flex-col lg:grid lg:grid-cols-[220px_1fr] lg:items-start lg:gap-8 lg:px-6">
        {isDesktop && (
        <aside
          aria-label="Desktop navigation"
          data-testid="desktop-nav"
          className="sticky top-16 flex flex-col gap-1.5 py-4"
        >
          <nav aria-label="Main" className="flex flex-col gap-1">
            {[...tabs, ...desktopExtras].map((t) => {
              const Icon = t.icon
              return (
                <NavLink
                  key={t.to}
                  to={t.to}
                  end={t.end}
                  className={({ isActive }) => {
                    const active = isActive || (t.to === '/players' && (location.pathname === '/profile' || location.pathname === '/players'))
                    return 'flex h-10 items-center gap-2.5 rounded-xl px-3 text-[13px] font-bold transition-colors ' +
                      (active ? 'dock-active shadow-sm' : 'text-fg/80 hover:bg-brand-soft hover:text-fg')
                  }}
                >
                  <Icon className="h-5 w-5 shrink-0" />
                  <span>{t.label}</span>
                </NavLink>
              )
            })}
          </nav>
          <button
            type="button"
            onClick={newGame}
            className="btn-brand mt-2.5 flex h-10 min-h-0 w-full items-center justify-center gap-2 text-xs"
            data-testid="fab-new-game"
          >
            <PlusIcon className="h-5 w-5" />
            <span>Start a game</span>
          </button>
        </aside>
        )}

        <main data-testid="app-main" className={'min-w-0 flex-1 px-3.5 pt-3 lg:px-0 page-scroll-pad' + (onQuickLog ? '' : ' pb-28 lg:pb-12')}>
          <Outlet />
        </main>
      </div>

      {/* Floating pill dock + detached circular + button (mobile/tablet only; hidden on Quick-Log) */}
      {!onQuickLog && !isDesktop && (
        <div
          className="pointer-events-none fixed inset-x-0 bottom-0 z-40 mx-auto flex max-w-xl items-center justify-center gap-2 px-2 pb-[calc(1rem+env(safe-area-inset-bottom))] min-[400px]:gap-3 min-[400px]:px-4 lg:hidden"
          data-testid="floating-dock"
        >
          <nav
            aria-label="Main"
            className="dock-pill pointer-events-auto flex min-w-0 items-center gap-0.5 rounded-full p-1 min-[400px]:gap-1 min-[400px]:p-1.5"
          >
            {tabs.map((t) => {
              const Icon = t.icon
              return (
                <NavLink
                  key={t.to}
                  to={t.to}
                  end={t.end}
                  className={({ isActive }) => {
                    const active = isActive || (t.to === '/players' && (location.pathname === '/profile' || location.pathname === '/players'))
                    return 'flex h-11 items-center justify-center rounded-full transition-colors ' +
                      (active ? 'dock-active gap-1.5 px-2.5 text-[13px] font-bold min-[400px]:gap-2 min-[400px]:px-4 min-[400px]:text-sm' : 'w-11 text-fg/80 hover:bg-brand-soft')
                  }}
                >
                  {({ isActive }) => {
                    const active = isActive || (t.to === '/players' && (location.pathname === '/profile' || location.pathname === '/players'))
                    return (
                      <>
                        <Icon className="h-[22px] w-[22px] shrink-0 min-[400px]:h-6 min-[400px]:w-6" />
                        {active ? <span>{t.label}</span> : <span className="sr-only">{t.label}</span>}
                      </>
                    )
                  }}
                </NavLink>
              )
            })}
          </nav>
          {!onQuickLog && (
            <button
              type="button"
              aria-label="Start a new game"
              onClick={newGame}
              className="fab pointer-events-auto flex h-12 w-12 shrink-0 min-[400px]:h-14 min-[400px]:w-14 items-center justify-center rounded-full transition-transform active:scale-95"
              data-testid="fab-new-game"
            >
              <PlusIcon className="h-7 w-7" />
            </button>
          )}
        </div>
      )}
    </div>
  )
}
