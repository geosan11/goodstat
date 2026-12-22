import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { createGameLocal, db, getLocalUserId } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { canCreateGame, FREE_GAME_LIMIT, partitionGameHistory } from '../lib/plans'
import { trackEvent } from '../lib/analytics'
import { UpgradeCard } from '../components/UpgradeCard'
import { OnboardingFlow } from '../components/OnboardingFlow'

export function HomePage() {
  const { user, configured } = useAuth()
  const navigate = useNavigate()
  const [uid, setUid] = useState<string | null>(null)
  useEffect(() => { void getLocalUserId(user?.id ?? null).then(setUid) }, [user?.id])

  const profile = useLiveQuery(() => (uid ? db.profiles.get(uid) : undefined), [uid])
  const games = useLiveQuery(() => db.games.orderBy('played_at').reverse().toArray(), [], [])
  const teams = useLiveQuery(() => db.teams.toArray(), [], [])

  const [title, setTitle] = useState('')
  const [court, setCourt] = useState('')
  const [selectedTeamId, setSelectedTeamId] = useState('')

  const allowedToCreate = canCreateGame(games.length, profile)
  const { visible, lockedCount } = partitionGameHistory(games, profile)
  const teamNameById = new Map(teams.map((t) => [t.id, t.name]))

  async function addGame(e: FormEvent) {
    e.preventDefault()
    if (!allowedToCreate) return
    const actor = await getLocalUserId(user?.id ?? null)
    const teamId = selectedTeamId || null
    const game = await createGameLocal({
      created_by: actor,
      team_id: teamId,
      title: title || (teamId ? (teamNameById.get(teamId) ?? 'Team game') : 'Pickup game'),
      court_name: court,
      status: 'live',
    })
    void trackEvent('game_started', { game_id: game.id, is_team_game: Boolean(teamId) })
    setTitle('')
    setCourt('')
    setSelectedTeamId('')
    navigate('/games/' + game.id)
  }

  return (
    <section className="space-y-5">
      <div className="flex items-baseline justify-between">
        <h1 className="text-2xl font-black">Games</h1>
        {configured && !user && <Link to="/auth" className="text-sm font-bold underline">Sign in</Link>}
      </div>

      <OnboardingFlow />

      {allowedToCreate ? (
        <form onSubmit={(e) => void addGame(e)} className="card space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-bold">Start a game</h2>
            {profile?.subscription_status !== 'active' && (
              <span className="text-xs text-muted">
                {games.length}/{FREE_GAME_LIMIT} free test games
              </span>
            )}
          </div>
          <label className="block text-xs font-bold text-muted">
            Team (optional)
            <select
              className="input min-h-11 text-sm font-normal"
              aria-label="Select team"
              value={selectedTeamId}
              onChange={(e) => setSelectedTeamId(e.target.value)}
            >
              <option value="">Pickup game (no team)</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </label>
          <input className="input min-h-11" placeholder="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Game title" />
          <input className="input min-h-11" placeholder="Court (optional)" value={court} onChange={(e) => setCourt(e.target.value)} aria-label="Court name" />
          <button className="btn min-h-11 w-full" type="submit">Start game & open Quick-Log</button>
          <p className="text-xs text-muted">Saved on this device first, then synced in batches when you are online and signed in.</p>
        </form>
      ) : (
        <UpgradeCard
          title="Free test game limit reached"
          description={'Free accounts can log up to ' + FREE_GAME_LIMIT + ' test games. Upgrade to Pro for unlimited games and full history.'}
        />
      )}

      {visible.length === 0 ? (
        <p className="text-sm text-muted">No games yet. Stats are recorded locally, with no external scores or feeds.</p>
      ) : (
        <ul className="space-y-2">
          {visible.map((g) => (
            <li key={g.id}>
              <Link to={'/games/' + g.id} className="card flex min-h-16 items-center justify-between gap-2 transition-colors hover:bg-surface">
                <div className="min-w-0">
                  <p className="truncate font-bold">{g.title ?? 'Pickup game'}</p>
                  <p className="truncate text-xs text-muted">
                    {g.court_name ?? 'Court not set'} · {new Date(g.played_at).toLocaleString()}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-lg font-black tabular-nums">{g.home_score}–{g.away_score}</p>
                  <span className={'text-xs font-bold ' + (g.status === 'live' ? 'text-live' : 'text-muted')}>
                    {g.team_id ? (teamNameById.get(g.team_id) ?? 'Team') : 'Pickup'} · {g.status}
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {lockedCount > 0 && (
        <UpgradeCard
          compact
          title={lockedCount + ' older ' + (lockedCount === 1 ? 'game' : 'games') + ' in your history'}
          description="Full game history is unlocked with Goodstat Pro (₦2,000/month)."
        />
      )}
    </section>
  )
}
