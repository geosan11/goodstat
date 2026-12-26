import { isHooperProActive } from '../lib/plans'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getLocalUserId } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { StandingsTable, type PlayerCategory, type StandingsRow } from '../components/StandingsTable'
import {
  ALL_COURTS, computeCourtPlayerStandings, computeCourtStandings, computeTeamStandings, filterGamesByTimeRange, listCourts,
  sortPlayerStandingsByFgPct, sortPlayerStandingsByStat, type PlayerStatKey, type StandingsTimeRange,
} from '../lib/standings'
import { FollowButton } from '../components/FollowButton'
import { courtTargetId } from '../lib/followsAndAlerts'
import { CourtsDirectory } from '../components/CourtsDirectory'
import { BackButton } from '../components/BackButton'

type Tab = 'players' | 'courts' | 'teams'
const TABS: { key: Tab; label: string }[] = [
  { key: 'players', label: 'Players' },
  { key: 'courts', label: 'Courts' },
  { key: 'teams', label: 'Teams' },
]

const TIME_RANGES: { key: StandingsTimeRange; label: string }[] = [
  { key: 'all', label: 'All time' },
  { key: '30d', label: '30d' },
  { key: '7d', label: '7d' },
]

const isStat = (c: PlayerCategory): c is PlayerStatKey => c !== 'overall' && c !== 'form' && c !== 'fgPct'

/** Standings & Leaderboards: players per court, courts, and teams. All computed from local Dexie data. */
export function StandingsPage() {
  const { user } = useAuth()
  const [uid, setUid] = useState<string | null>(null)
  useEffect(() => { void getLocalUserId(user?.id ?? null).then(setUid) }, [user?.id])

  const games = useLiveQuery(() => db.games.toArray(), [])
  const players = useLiveQuery(() => db.game_players.toArray(), [])
  const events = useLiveQuery(() => db.game_events.toArray(), [])
  const teams = useLiveQuery(() => db.teams.toArray(), [])
  const profiles = useLiveQuery(() => db.profiles.toArray(), [])

  const [tab, setTab] = useState<Tab>('players')
  const [court, setCourt] = useState<string>(ALL_COURTS)
  const [category, setCategory] = useState<PlayerCategory>('overall')
  const [timeRange, setTimeRange] = useState<StandingsTimeRange>('all')
  const [playerQuery, setPlayerQuery] = useState('')
  const [teamMode, setTeamMode] = useState<'overall' | 'form'>('overall')

  const loading = !games || !players || !events || !teams || !profiles
  const scopedGames = useMemo(() => filterGamesByTimeRange(games ?? [], timeRange), [games, timeRange])
  const courts = useMemo(() => listCourts(scopedGames), [scopedGames])
  const activeCourt = court === ALL_COURTS || courts.includes(court) ? court : ALL_COURTS

  const allPlayerRows = useMemo(() => {
    const base = computeCourtPlayerStandings(scopedGames, players ?? [], events ?? [], activeCourt, { profiles: profiles ?? [] })
    const sorted =
      category === 'fgPct'
        ? sortPlayerStandingsByFgPct(base)
        : isStat(category)
          ? sortPlayerStandingsByStat(base, category)
          : base
    const profileById = new Map((profiles ?? []).map((pr) => [pr.id, pr]))
    return sorted.map((p): StandingsRow => {
      const pid = p.key.startsWith('u:') ? p.key.slice(2) : null
      const verified = pid ? isHooperProActive(profileById.get(pid) ?? null) : false
      return {
        id: p.key, name: p.name, avatarUrl: p.avatarUrl, verified, mp: p.mp, w: p.w, l: p.l, pct: p.pct, form: p.form,
        statTotal: isStat(category) ? p.stats[category].total : undefined,
        statAvg: isStat(category) ? p.stats[category].avg : undefined,
        fgm: p.fgm, fga: p.fga, fgPct: p.fgPct,
      }
    })
  }, [scopedGames, players, events, profiles, activeCourt, category])

  const playerRows = useMemo(() => {
    const q = playerQuery.trim().toLowerCase()
    if (!q) return allPlayerRows
    return allPlayerRows.filter((r) => r.name.toLowerCase().includes(q))
  }, [allPlayerRows, playerQuery])

  const courtRows = useMemo(() => computeCourtStandings(games ?? [], players ?? [], events ?? []).map((c): StandingsRow => ({
    id: 'c:' + c.court, name: c.court, mp: c.mp, players: c.players, avgPts: c.avgPts,
  })), [games, players, events])

  const teamRows = useMemo(() => computeTeamStandings(teams ?? [], games ?? [], players ?? [], events ?? []).map((t): StandingsRow => ({
    id: t.teamId, name: t.name, mp: t.mp, w: t.w, l: t.l, pct: t.pct, form: t.form,
  })), [teams, games, players, events])

  const hasCompleted = (games ?? []).some((g) => g.status === 'completed')

  return (
    <div className="space-y-3" data-testid="standings-page">
      <div className="space-y-2">
        <BackButton to="/" />
        <header>
          <h1 className="page-title">Standings &amp; Leaderboards</h1>
          <p className="mt-1 text-xs text-muted">Ranked from your completed games on this device.</p>
        </header>
      </div>

      <div className="flex gap-1 rounded-full bg-surface-2 p-1" role="tablist" aria-label="Standings sections">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={'h-9 flex-1 rounded-full px-3 text-xs font-bold transition-colors '
              + (tab === t.key ? 'bg-brand-fill text-white shadow-sm' : 'text-muted hover:text-fg')}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="text-sm text-muted">Loading standings…</p>
      ) : !hasCompleted && tab === 'courts' ? (
        <div className="space-y-3" role="tabpanel">
          <CourtsDirectory games={games ?? []} players={players ?? []} events={events ?? []} profiles={profiles ?? []} />
        </div>
      ) : !hasCompleted ? (
        <div className="card text-center" data-testid="standings-empty">
          <p className="text-base font-bold">No completed games yet</p>
          <p className="mt-1 text-sm text-muted">Finish a game and its players, court and teams will show up here.</p>
          <Link to="/" className="btn mt-4 inline-flex items-center justify-center">Start or log a game</Link>
        </div>
      ) : tab === 'players' ? (
        <div className="space-y-3" role="tabpanel">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto pb-1 [scrollbar-width:none]" role="group" aria-label="Court">
              {[ALL_COURTS, ...courts].map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={activeCourt === c}
                  onClick={() => setCourt(c)}
                  className={'min-h-9 shrink-0 rounded-full border px-3 text-xs font-bold transition-colors '
                    + (activeCourt === c ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-surface text-muted hover:text-fg')}
                >
                  {c}
                </button>
              ))}
            </div>
            <div className="inline-flex shrink-0 rounded-full bg-surface-2 p-0.5" role="group" aria-label="Time range">
              {TIME_RANGES.map((tr) => (
                <button
                  key={tr.key}
                  type="button"
                  aria-pressed={timeRange === tr.key}
                  onClick={() => setTimeRange(tr.key)}
                  className={'h-7 rounded-full px-2.5 text-[11px] font-bold transition-colors '
                    + (timeRange === tr.key ? 'bg-[#6e0d25] text-white shadow-sm' : 'text-muted hover:text-fg')}
                >
                  {tr.label}
                </button>
              ))}
            </div>
          </div>

          {allPlayerRows.length > 5 && (
            <input
              type="search"
              value={playerQuery}
              onChange={(e) => setPlayerQuery(e.target.value)}
              placeholder="Filter players by name"
              aria-label="Filter players"
              data-testid="standings-player-search"
              className="input min-h-10 w-full text-sm"
            />
          )}

          {activeCourt !== ALL_COURTS && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-1.5" data-testid="court-filter-follow">
              <span className="min-w-0 truncate text-xs font-bold">{activeCourt}</span>
              <FollowButton compact targetType="court" targetId={courtTargetId(activeCourt)} label={activeCourt} />
            </div>
          )}
          <StandingsTable
            variant="players"
            rows={playerRows}
            title={activeCourt === ALL_COURTS ? 'All Courts' : activeCourt}
            category={category}
            onCategoryChange={setCategory}
            highlightId={uid ? 'u:' + uid : null}
            snapshotScope={timeRange}
            emptyText={playerQuery.trim() ? 'No player matches your search.' : 'No players recorded in completed games at this court yet.'}
          />
        </div>
      ) : tab === 'courts' ? (
        <div className="space-y-3" role="tabpanel">
          <CourtsDirectory games={games ?? []} players={players ?? []} events={events ?? []} profiles={profiles ?? []} />
          <StandingsTable variant="courts" rows={courtRows} title="Courts" emptyText="No completed games at any court yet." />
          {courtRows.length > 0 && (
            <details className="card group !py-2.5" data-testid="standings-follow-courts">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-bold select-none"><span>Follow courts for live start alerts</span><span aria-hidden className="text-xs text-muted transition-transform group-open:rotate-180">▾</span></summary>
              <ul className="mt-2 divide-y divide-line">
                {courtRows.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-2 py-1.5">
                    <span className="min-w-0 truncate text-xs font-semibold">{c.name}</span>
                    <FollowButton compact targetType="court" targetId={courtTargetId(c.name)} label={c.name} />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      ) : (
        <div className="space-y-2" role="tabpanel">
          <StandingsTable
            variant="teams"
            rows={teamRows}
            title="Teams"
            mode={teamMode}
            onModeChange={setTeamMode}
            emptyText="No named teams in completed games yet. Give the sides names (e.g. “Younger Guys” vs “Veterans”) when starting a game."
          />
          {teamRows.length > 0 && (
            <details className="card group !py-2.5" data-testid="standings-follow-teams">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-bold select-none"><span>Follow teams for live start alerts</span><span aria-hidden className="text-xs text-muted transition-transform group-open:rotate-180">▾</span></summary>
              <ul className="mt-2 divide-y divide-line">
                {teamRows.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-2 py-1.5">
                    <span className="min-w-0 truncate text-xs font-semibold">{t.name}</span>
                    <FollowButton compact targetType="team" targetId={t.id} label={t.name} />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  )
}
