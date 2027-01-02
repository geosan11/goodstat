import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getLocalUserId } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { computeCourtPlayerStandings } from '../lib/standings'
import { PlayerAvatar } from '../components/PlayerAvatar'

export function PlayersPage() {
  const { user } = useAuth()
  const [uid, setUid] = useState<string | null>(null)
  useEffect(() => { void getLocalUserId(user?.id ?? null).then(setUid) }, [user?.id])

  const games = useLiveQuery(() => db.games.toArray(), [])
  const players = useLiveQuery(() => db.game_players.toArray(), [])
  const events = useLiveQuery(() => db.game_events.toArray(), [])
  const profiles = useLiveQuery(() => db.profiles.toArray(), [])
  const teams = useLiveQuery(() => db.teams.toArray(), [])
  const members = useLiveQuery(() => db.team_members.toArray(), [])

  const [search, setSearch] = useState('')
  const [sortBy, setSortBy] = useState<'ppg' | 'games'>('ppg')
  const [minGames, setMinGames] = useState(1)

  const loading = !games || !players || !events || !profiles || !teams || !members

  const rows = useMemo(() => {
    if (!games || !players || !events || !profiles) return []
    return computeCourtPlayerStandings(games, players, events, null, {
      profiles,
      minGames,
    })
  }, [games, players, events, profiles, minGames])

  const teamNameByUser = useMemo(() => {
    const teamById = new Map((teams ?? []).map((t) => [t.id, t.name]))
    const map = new Map<string, string>()
    for (const m of members ?? []) {
      const name = teamById.get(m.team_id)
      if (name && !map.has(m.user_id)) map.set(m.user_id, name)
    }
    return map
  }, [teams, members])

  const profileByUser = useMemo(() => new Map((profiles ?? []).map((p) => [p.id, p])), [profiles])

  // Build searchable player list including 0-game players from profiles
  const allSearchablePlayers = useMemo(() => {
    const playersWithGames = new Set(rows.map(r => r.userId).filter(Boolean))
    const zeroGameProfiles = (profiles ?? [])
      .filter(p => p.id && !playersWithGames.has(p.id))
      .map(p => {
        const emptyStats: Record<string, { total: number; avg: number }> = {}
        const statKeys = ['pts', 'ast', 'reb', 'ft', 'threePt', 'twoPt', 'stl', 'blk', 'tov', 'pf'] as const
        for (const k of statKeys) {
          emptyStats[k] = { total: 0, avg: 0 }
        }
        return {
          key: p.id,
          userId: p.id,
          name: p.display_name?.trim() || p.handle || 'Player',
          avatarUrl: p.avatar_url ?? null,
          mp: 0,
          w: 0,
          l: 0,
          ties: 0,
          pct: 0,
          totalPts: 0,
          ppg: 0,
          fgm: 0,
          fga: 0,
          fgPct: null,
          stats: emptyStats,
          form: [],
          rankPct: 0,
          rankPpg: 0,
          rankRates: emptyStats,
          rankFgPct: null,
          rateBasis: 'per_game' as const,
          verificationCounts: { self_logged: 0, coach_confirmed: 0, official: 0 },
          verificationMix: '',
          confidence: 'low' as const,
        }
      })
    return [...rows, ...zeroGameProfiles]
  }, [rows, profiles])

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    const filtered = q
      ? allSearchablePlayers.filter((r) => {
          const team = r.userId ? teamNameByUser.get(r.userId) : undefined
          const prof = r.userId ? profileByUser.get(r.userId) : undefined
          const handle = prof?.handle ? '@' + prof.handle : ''
          const position = prof?.position ? prof.position : ''
          return (
            r.name.toLowerCase().includes(q) ||
            (team ?? '').toLowerCase().includes(q) ||
            handle.toLowerCase().includes(q) ||
            position.toLowerCase().includes(q)
          )
        })
      : allSearchablePlayers
    return [...filtered].sort((a, b) => {
      if (sortBy === 'games') return b.mp - a.mp || b.ppg - a.ppg || a.name.localeCompare(b.name)
      return b.ppg - a.ppg || b.mp - a.mp || a.name.localeCompare(b.name)
    })
  }, [allSearchablePlayers, search, sortBy, teamNameByUser, profileByUser])

  const topScorers = useMemo(
    () => [...rows].sort((a, b) => b.ppg - a.ppg || b.mp - a.mp || a.name.localeCompare(b.name)).slice(0, 5),
    [rows],
  )

  return (
    <section className="page-scroll-pad space-y-4" data-testid="players-page">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="page-title">Players</h1>
          <p className="mt-0.5 text-xs text-muted">Find a player and see their key stats.</p>
        </div>
        {uid && (
          <Link
            to={'/players/' + encodeURIComponent('u:' + uid)}
            className="inline-flex min-h-9 shrink-0 items-center rounded-full border border-line bg-surface px-3 text-xs font-bold text-fg"
          >
            My stats
          </Link>
        )}
      </div>

      {rows.length > 0 && (
        <section className="card space-y-2" data-testid="players-top-leaderboard">
          <div className="flex items-center justify-between gap-2">
            <h2 className="type-section text-fg">Top scorers</h2>
            <Link to="/standings" className="link-quiet text-xs" data-testid="players-leaderboard-see-all">See All</Link>
          </div>
          <ol className="divide-y divide-line/60">
            {topScorers.map((p, i) => (
              <li key={p.key}>
                <Link to={'/players/' + encodeURIComponent(p.key)} className="flex min-h-10 items-center justify-between gap-2 py-1.5 text-xs">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="w-4 shrink-0 text-[11px] font-bold text-muted tabular-nums">{i + 1}</span>
                    <span className="truncate font-bold text-fg">{p.name}</span>
                  </span>
                  <span className="shrink-0 font-extrabold tabular-nums text-fg">{p.ppg.toFixed(1)} PPG</span>
                </Link>
              </li>
            ))}
          </ol>
        </section>
      )}

      {rows.length > 0 && (
        <div className="space-y-2">
          {rows.length > 8 && (
            <label className="block">
              <span className="sr-only">Search players</span>
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search players or teams"
                className="input mt-0 min-h-11 text-sm"
                data-testid="players-search"
              />
            </label>
          )}
          <details className="rounded-2xl border border-line bg-surface px-3 py-2" data-testid="players-filters">
            <summary className="flex min-h-9 cursor-pointer items-center justify-between text-xs font-extrabold text-fg">
              Filters
              <span className="text-[11px] font-semibold text-muted">{sortBy === 'ppg' ? 'Top scorers' : 'Most games'} · {minGames}+ games</span>
            </summary>
            <div className="mt-2 space-y-2">
              <div className="flex gap-1.5" role="group" aria-label="Sort players">
                <button
                  type="button"
                  aria-pressed={sortBy === 'ppg'}
                  onClick={() => setSortBy('ppg')}
                  className={'min-h-9 flex-1 rounded-full px-3 text-xs font-bold ' + (sortBy === 'ppg' ? 'chip-filter-active' : 'chip-filter')}
                >
                  Points per game
                </button>
                <button
                  type="button"
                  aria-pressed={sortBy === 'games'}
                  onClick={() => setSortBy('games')}
                  className={'min-h-9 flex-1 rounded-full px-3 text-xs font-bold ' + (sortBy === 'games' ? 'chip-filter-active' : 'chip-filter')}
                >
                  Games played
                </button>
              </div>
              <label className="block text-[11px] font-semibold text-muted">
                Minimum games
                <select
                  className="input min-h-10 text-sm"
                  value={minGames}
                  onChange={(e) => setMinGames(Number(e.target.value) || 1)}
                >
                  <option value={1}>1+ game</option>
                  <option value={3}>3+ games</option>
                  <option value={5}>5+ games</option>
                </select>
              </label>
            </div>
          </details>
        </div>
      )}

      {loading ? (
        <p className="text-sm text-muted" data-testid="players-loading">Loading players…</p>
      ) : rows.length === 0 ? (
        <div className="card space-y-2 py-8 text-center" data-testid="players-empty">
          <p className="text-sm font-bold text-fg">No player stats yet</p>
          <p className="text-xs text-muted">Finish a game on the Games tab and players will appear here.</p>
        </div>
      ) : visible.length === 0 ? (
        <div className="card space-y-1 py-6 text-center" data-testid="players-no-results">
          <p className="text-sm font-bold text-fg">No players match “{search}”</p>
          <p className="text-xs text-muted">Try a different name or team.</p>
        </div>
      ) : (
        <ul className="space-y-2" data-testid="players-list">
          {visible.map((p) => {
            const prof = p.userId ? profileByUser.get(p.userId) : undefined
            const team = p.userId ? teamNameByUser.get(p.userId) : undefined
            const position = prof?.position ?? null
            const meta = [team, position].filter(Boolean).join(' · ')
            return (
              <li key={p.key}>
                <Link
                  to={'/players/' + encodeURIComponent(p.key)}
                  className="card flex min-h-[4rem] items-center gap-3 transition-colors hover:bg-surface-2/40"
                  data-testid={'player-card-' + p.key}
                >
                  <PlayerAvatar avatarUrl={p.avatarUrl} name={p.name} size="md" className="shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-extrabold text-fg">{p.name}</p>
                    <p className="truncate text-[11px] text-muted">{meta || 'Player'}</p>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <p className="text-sm font-black text-fg">{p.ppg.toFixed(1)} <span className="text-[10px] font-bold text-muted">PPG</span></p>
                    <p className="text-[11px] font-semibold text-muted">{p.mp} GP · {(p.stats.reb?.avg || 0).toFixed(1)} RPG</p>
                  </div>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
