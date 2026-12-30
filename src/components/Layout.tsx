import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useEffect, useState, type ReactNode } from 'react'
import { readOAuthCallbackError, takeOAuthCallbackMessage } from '../lib/oauth'
import { SetupBanner } from './SetupBanner'
import { PwaInstallPrompt } from './PwaInstallPrompt'
import { SyncStatus } from './SyncStatus'
import { useAuth } from '../auth/AuthProvider'
import { BrandLockup } from './BrandMark'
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
const HomeIcon = ({ className = 'h-6 w-6' }: IconProps) => (
  <svg className={className} {...svgProps}><path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z" /></svg>
)
const GamesIcon = ({ className = 'h-6 w-6' }: IconProps) => (
  <svg className={className} {...svgProps}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M3.5 12h17M12 3.5v17M6 6c3 3.2 3 8.8 0 12M18 6c-3 3.2-3 8.8 0 12" />
  </svg>
)
const EventIcon = ({ className = 'h-6 w-6' }: IconProps) => (
  <svg className={className} {...svgProps}>
    <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
    <path d="M8 3.5v3M16 3.5v3M3.5 10h17" />
    <path d="M12 12.5v5M9.5 15h5" />
  </svg>
)
const PlayersIcon = ({ className = 'h-6 w-6' }: IconProps) => (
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
const ProfileIcon = ({ className = 'h-6 w-6' }: IconProps) => (
  <svg className={className} {...svgProps}><circle cx="12" cy="8" r="3.8" /><path d="M4.8 20c.8-4 3.6-6 7.2-6s6.4 2 7.2 6" /></svg>
)

type NavItem = { to: string; label: string; end?: boolean; icon: (p: IconProps) => ReactNode; center?: boolean }

const tabs: NavItem[] = [
  { to: '/', label: 'Home', end: true, icon: HomeIcon },
  { to: '/games', label: 'Games', icon: GamesIcon },
  { to: '/events', label: 'Event', icon: EventIcon, center: true },
  { to: '/players', label: 'Players', icon: PlayersIcon },
  { to: '/profile', label: 'Profile', icon: ProfileIcon },
]

const desktopExtras: NavItem[] = [
  { to: '/feed', label: 'Feed', icon: HomeIcon },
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

function isItemActive(item: NavItem, isActive: boolean, pathname: string): boolean {
  if (isActive) return true
  if (item.to === '/players') return pathname === '/players' || pathname.startsWith('/players/')
  if (item.to === '/events') return pathname === '/events' || pathname.startsWith('/events/')
  if (item.to === '/games') return pathname === '/games'
  if (item.to === '/profile') return pathname === '/profile'
  return false
}

export function Layout() {
  const isDesktop = useIsDesktop()
  const { configured, user } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [ticketSheetOpen, setTicketSheetOpen] = useState(false)

  // Google/Supabase return OAuth failures to the Site URL (usually "/").
  // Move the user to the sign-in screen, which shows a friendly message.
  useEffect(() => {
    if (location.pathname === '/auth') return
    if (!readOAuthCallbackError(window.location.href)) return
    takeOAuthCallbackMessage()
    navigate('/auth', { replace: true })
  }, [location.pathname, location.search, location.hash, navigate])

  useEffect(() => {
    const onSheet = (e: globalThis.Event) => {
      const detail = (e as CustomEvent<{ open?: boolean }>).detail
      setTicketSheetOpen(Boolean(detail?.open))
    }
    window.addEventListener('goodstat:ticket-sheet', onSheet)
    return () => window.removeEventListener('goodstat:ticket-sheet', onSheet)
  }, [])

  useEffect(() => { setTicketSheetOpen(false) }, [location.pathname])

  const onQuickLog = location.pathname.startsWith('/games/')
  const hideMobileNav = onQuickLog || ticketSheetOpen

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col overflow-x-clip bg-bg text-fg lg:max-w-5xl">
      <header className="app-header sticky top-0 z-20 flex h-14 items-center justify-between px-3 pt-[env(safe-area-inset-top)] backdrop-blur-md lg:px-6">
        <NavLink to="/" aria-label="goodStat home" className="flex min-h-11 items-center px-1">
          <BrandLockup className="h-8 w-auto" />
        </NavLink>
        <div className="flex items-center justify-end gap-0.5">
          <SyncStatus signedIn={Boolean(user)} onlyProblems />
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
                    const active = isItemActive(t, isActive, location.pathname)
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
        </aside>
        )}

        <main data-testid="app-main" className={'min-w-0 flex-1 px-3.5 pt-3 lg:px-0 page-scroll-pad' + (onQuickLog ? '' : ' pb-28 lg:pb-12')}>
          <Outlet />
        </main>
      </div>

      {/* Mobile/tablet bottom navigation: Home / Games / Event (raised red center) / Players / Profile */}
      {!hideMobileNav && !isDesktop && (
        <div
          className="pointer-events-none fixed inset-x-0 bottom-0 z-40 mx-auto max-w-xl px-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] lg:hidden"
          data-testid="floating-dock"
        >
          <nav
            aria-label="Main"
            className="dock-pill pointer-events-auto grid grid-cols-5 items-end rounded-[26px] px-1.5 pb-1.5 pt-1"
          >
            {tabs.map((t) => {
              const Icon = t.icon
              return (
                <NavLink
                  key={t.to}
                  to={t.to}
                  end={t.end}
                  className={() => (t.center ? 'flex flex-col items-center justify-end gap-0.5' : 'flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 py-1')}
                >
                  {({ isActive }) => {
                    const active = isItemActive(t, isActive, location.pathname)
                    if (t.center) {
                      return (
                        <>
                          <span
                            className={
                              'flex h-12 w-12 -translate-y-3 items-center justify-center rounded-full border-[3px] border-bg shadow-lg transition-transform active:scale-95 ' +
                              (active ? 'bg-brand-fill text-white' : 'bg-brand-fill text-white')
                            }
                          >
                            <Icon className="h-6 w-6" />
                          </span>
                          <span className="-mt-2.5 text-[10px] font-extrabold text-white">{t.label}</span>
                        </>
                      )
                    }
                    return (
                      <>
                        <span className={
                          'flex h-7 w-11 items-center justify-center rounded-full transition-colors ' +
                          (active ? 'bg-brand-fill text-white' : 'text-[var(--dock-fg)]')
                        }>
                          <Icon className="h-[21px] w-[21px]" />
                        </span>
                        <span className={'text-[10px] font-bold ' + (active ? 'text-white' : 'text-[var(--dock-fg)]')}>{t.label}</span>
                      </>
                    )
                  }}
                </NavLink>
              )
            })}
          </nav>
        </div>
      )}
    </div>
  )
}
