import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getLocalUserId } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { AuthLoadingScreen } from '../components/RequireAuth'
import { loadProfileAfterSignIn, rememberCompletedOnboarding } from '../lib/postSignInProfile'
import { OnboardingFlow } from '../components/OnboardingFlow'
import { LiveNowStrip } from '../components/LiveAlerts'
import { clearFreshSignIn, needsOnboarding, peekFreshSignIn } from '../lib/onboarding'
import { formatNaira } from '../lib/events'

export function HomePage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [uid, setUid] = useState<string | null>(null)
  const [onboarded, setOnboarded] = useState(() => {
    try { return localStorage.getItem('goodstat-onboarded') === '1' } catch { return true }
  })
  useEffect(() => { void getLocalUserId(user?.id ?? null).then(setUid) }, [user?.id])

  // Courts directory / start-game requests still target "/": hand them to Games.
  useEffect(() => {
    const navState = location.state as { startGame?: boolean; courtName?: string } | null
    if (location.hash === '#start-game' || navState?.startGame) {
      navigate('/games', { replace: true, state: navState })
    }
  }, [location.hash, location.state, navigate])

  // Google, magic-link and email-confirmation sign-ins return to the app root.
  const [checkingSignIn, setCheckingSignIn] = useState(() => peekFreshSignIn())
  const signInCheck = useRef<{ uid: string; profile: ReturnType<typeof loadProfileAfterSignIn>; done: boolean } | null>(null)
  useEffect(() => {
    if (!user) return
    const authId = user.id
    let pending = signInCheck.current
    if (pending?.uid === authId && pending.done) return
    if (!pending || pending.uid !== authId) {
      if (!peekFreshSignIn()) {
        setCheckingSignIn(false)
        return
      }
      pending = { uid: authId, profile: loadProfileAfterSignIn(authId), done: false }
      signInCheck.current = pending
    }
    setCheckingSignIn(true)
    let alive = true
    const decision = pending
    void decision.profile.then((row) => {
      if (!alive || decision.done) return
      decision.done = true
      clearFreshSignIn()
      rememberCompletedOnboarding(row)
      if (needsOnboarding(row)) navigate('/onboarding', { replace: true })
      else setOnboarded(true)
      setCheckingSignIn(false)
    })
    return () => { alive = false }
  }, [user, navigate])

  const games = useLiveQuery(() => db.games.toArray(), [], [])
  const teams = useLiveQuery(() => db.teams.toArray(), [], [])
  const teamMembers = useLiveQuery(() => db.team_members.toArray(), [], [])
  const tickets = useLiveQuery(() => db.tickets.toArray(), [], [])
  const events = useLiveQuery(() => db.events.toArray(), [], [])
  const myEventRegs = useLiveQuery(async () => {
    if (!uid) return []
    return db.event_registrations.where('user_id').equals(uid).toArray()
  }, [uid], [])

  if (user && checkingSignIn) return <AuthLoadingScreen />

  const now = Date.now()
  const liveGames = games
    .filter((g) => g.status === 'live')
    .sort((a, b) => (b.played_at ?? '').localeCompare(a.played_at ?? ''))
  const upcomingGames = games
    .filter((g) => g.status === 'scheduled')
    .sort((a, b) => (a.played_at ?? '').localeCompare(b.played_at ?? ''))
  const featuredGame = liveGames[0] ?? upcomingGames.find((g) => Date.parse(g.played_at ?? '') >= now - 12 * 3600_000) ?? upcomingGames[0] ?? null

  const myTeam = uid
    ? teams.find((t) => t.owner_id === uid) ?? teams.find((t) => teamMembers.some((m) => m.team_id === t.id && m.user_id === uid)) ?? null
    : null
  const myTickets = tickets.filter(
    (t) =>
      !t.deleted_at &&
      t.payment_status === 'paid' &&
      t.ticket_type !== 'TEAM' &&
      Boolean(uid) &&
      (t.user_id === uid || (user?.email && t.attendee_email?.toLowerCase() === user.email.toLowerCase())),
  )
  const myPass = (myEventRegs ?? []).find((r) => !r.deleted_at && r.payment_status === 'paid') ?? null
  const nextEvent = events
    .filter((e) => !e.deleted_at && e.status === 'open')
    .sort((a, b) => a.event_date.localeCompare(b.event_date))[0] ?? null

  return (
    <section className="space-y-4">
      <LiveNowStrip />
      <OnboardingFlow onComplete={() => setOnboarded(true)} />

      {/* One hero: what is happening now / what's next */}
      {!onboarded ? null : featuredGame ? (
        <Link
          to={'/games/' + featuredGame.id}
          data-testid="home-featured-game"
          className="card-hero block space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="overline">
              {featuredGame.status === 'live' ? 'Live now' : 'Next game'}
            </span>
            <span className={
              'rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ' +
              (featuredGame.status === 'live' ? 'bg-brand-fill text-white' : 'bg-surface-2 text-muted')
            }>
              {featuredGame.status === 'live' ? 'Live' : 'Scheduled'}
            </span>
          </div>
          <h1 className="type-title text-fg truncate">{featuredGame.title || 'Pickup game'}</h1>
          <p className="flex items-baseline gap-2 text-3xl font-black leading-none tabular-nums text-fg">
            <span>{featuredGame.home_score}</span>
            <span className="text-lg text-muted">–</span>
            <span>{featuredGame.away_score}</span>
          </p>
          <p className="truncate text-xs text-muted">
            {(featuredGame.home_label?.trim() || 'Home') + ' vs ' + (featuredGame.away_label?.trim() || 'Away')}
            {' · ' + (featuredGame.court_name || 'Court not set')}
            {' · ' + new Date(featuredGame.played_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
          </p>
          <p className="text-xs font-bold text-brand">Open game →</p>
        </Link>
      ) : (
        <div className="card-hero space-y-2" data-testid="home-empty-game">
          <h1 className="type-title text-fg">No game right now</h1>
          <p className="text-sm text-muted">Pickup and team games you start appear here when live.</p>
          <Link to="/games" className="btn-primary inline-flex min-h-11 items-center justify-center px-4 text-sm">
            Go to Games
          </Link>
        </div>
      )}

      {/* Main Event call to action */}
      <Link
        to={nextEvent ? '/events/' + nextEvent.id : '/events'}
        data-testid="home-event-cta"
        className="card block space-y-2 transition-colors hover:bg-surface-2/40"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="overline text-brand">Event</span>
          <span className="text-xs font-bold text-brand">{nextEvent ? 'Open event →' : 'Browse events →'}</span>
        </div>
        {nextEvent ? (
          <>
            <p className="text-base font-extrabold leading-snug text-fg truncate">{nextEvent.title}</p>
            <p className="text-xs text-muted truncate">
              {new Date(nextEvent.event_date).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
              {' · ' + nextEvent.court_name}
            </p>
            <p className="text-xs font-bold text-fg tabular-nums">
              {nextEvent.registration_fee_ngn != null && nextEvent.registration_fee_ngn > 0
                ? formatNaira(nextEvent.registration_fee_ngn) + ' per team'
                : 'Free team entry'}
            </p>
          </>
        ) : (
          <p className="text-sm text-muted">Register a team or buy spectator tickets for upcoming events.</p>
        )}
      </Link>

      {/* My Team / My Pass / My Tickets — only when the user already has one */}
      {(myTeam || myPass || myTickets.length > 0) && (
        <div className="grid grid-cols-1 gap-2" data-testid="home-my-items">
          {myTeam && (
            <Link to="/teams" className="card flex min-h-12 items-center justify-between gap-3" data-testid="home-my-team">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted">My Team</p>
                <p className="truncate text-sm font-extrabold text-fg">{myTeam.name}</p>
              </div>
              <span className="text-xs font-bold text-brand">View →</span>
            </Link>
          )}
          {myPass && (
            <Link to="/profile#passes" className="card flex min-h-12 items-center justify-between gap-3" data-testid="home-my-pass">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted">My Pass</p>
                <p className="truncate text-sm font-extrabold text-fg">{myPass.player_name} · {myPass.registration_number}</p>
              </div>
              <span className="text-xs font-bold text-brand">View →</span>
            </Link>
          )}
          {myTickets.length > 0 && (
            <Link to="/profile#tickets" className="card flex min-h-12 items-center justify-between gap-3" data-testid="home-my-tickets">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted">My Tickets</p>
                <p className="truncate text-sm font-extrabold text-fg">{myTickets.length} event pass{myTickets.length === 1 ? '' : 'es'}</p>
              </div>
              <span className="text-xs font-bold text-brand">View →</span>
            </Link>
          )}
        </div>
      )}

      <p className="pt-1 text-center text-xs text-muted">
        <Link to="/privacy" className="underline underline-offset-2">Privacy Policy</Link>
      </p>
    </section>
  )
}
