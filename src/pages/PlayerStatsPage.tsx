import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getLocalUserId } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { PlayerMatchLogRow } from '../components/PlayerMatchLogRow'
import { computePlayerProfileStats, type PlayerProfileStats } from '../lib/playerProfileStats'

type Tab = 'matches' | 'career' | 'courts'
const TABS: { key: Tab; label: string }[] = [
  { key: 'matches', label: 'Matches' },
  { key: 'career', label: 'Career' },
  { key: 'courts', label: 'Courts' },
]

const POSITION_NAMES: Record<string, string> = { PG: 'Point Guard', SG: 'Shooting Guard', SF: 'Small Forward', PF: 'Power Forward', C: 'Center' }

function initials(name: string): string {
  const parts = name.replace(/^@/, '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1]?.[0] ?? '' : '')).toUpperCase()
}

const fmt1 = (n: number) => n.toFixed(1)
const record = (w: number, l: number, t: number) => `${w}-${l}` + (t > 0 ? `-${t}` : '')
/** Flashscore-style win percentage, e.g. 66.7%. */
const pctLabel = (p: number) => (p * 100).toFixed(1) + '%'

function StatTile({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="flex min-w-0 flex-col justify-between rounded-xl border border-line bg-surface-2/50 px-2.5 py-2" title={hint}>
      <span className="text-[10px] font-extrabold uppercase leading-tight tracking-wider text-muted">{label}</span>
      <span className="text-lg font-black tabular-nums text-fg">{value}</span>
    </div>
  )
}

function StatGroup({ title, children, testId }: { title: string; children: ReactNode; testId: string }) {
  return (
    <section className="card" data-testid={testId}>
      <h2 className="overline mb-3">{title}</h2>
      <div className="grid grid-cols-3 gap-2">{children}</div>
    </section>
  )
}

function CareerTab({ data }: { data: PlayerProfileStats }) {
  const { totals: t, averages: a, highs: h } = data.career
  const c = data.career
  return (
    <div className="space-y-3" role="tabpanel" aria-label="Career" data-testid="player-career">
      <StatGroup title="Scoring" testId="career-scoring">
        <StatTile label="PPG" value={fmt1(a.pts)} />
        <StatTile label="Total PTS" value={t.pts} />
        <StatTile label="Career High PTS" value={h.pts} />
        <StatTile label="2PT" value={t.twoPt} hint={`${fmt1(a.twoPt)} per game`} />
        <StatTile label="3PT" value={t.threePt} hint={`${fmt1(a.threePt)} per game`} />
        <StatTile label="FT (Free Throws)" value={t.ft} hint={`${fmt1(a.ft)} per game · career high ${h.ft}`} />
      </StatGroup>
      <StatGroup title="Playmaking & Defense" testId="career-playmaking">
        <StatTile label="APG" value={fmt1(a.ast)} />
        <StatTile label="RPG" value={fmt1(a.reb)} />
        <StatTile label="STL" value={t.stl} hint={`${fmt1(a.stl)} per game`} />
        <StatTile label="BLK" value={t.blk} hint={`${fmt1(a.blk)} per game`} />
        <StatTile label="Career High AST" value={h.ast} />
        <StatTile label="Career High REB" value={h.reb} />
      </StatGroup>
      <StatGroup title="Record & Discipline" testId="career-record">
        <StatTile label="GP" value={c.gamesPlayed} />
        <StatTile label="W-L" value={record(c.wins, c.losses, c.ties)} />
        <StatTile label="Win %" value={pctLabel(c.winPct)} />
        <StatTile label="TOV/G" value={fmt1(a.tov)} />
        <StatTile label="Fouls/G" value={fmt1(a.pf)} />
        <StatTile label="Avg Rating" value={c.avgRating === null ? '–' : fmt1(c.avgRating)} />
      </StatGroup>
    </div>
  )
}

const th = 'px-2 py-2 text-right text-[10px] font-extrabold uppercase tracking-wider text-muted'
const td = 'px-2 py-2 text-right text-[13px] tabular-nums text-fg'

function CourtsTab({ data }: { data: PlayerProfileStats }) {
  return (
    <div className="space-y-3" role="tabpanel" aria-label="Courts" data-testid="player-courts">
      <section className="card !p-0 overflow-hidden">
        <h2 className="overline px-4 pt-4 pb-2">Courts played</h2>
        {data.courts.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-muted">No courts recorded yet.</p>
        ) : (
          <table className="w-full table-fixed border-collapse">
            <thead className="border-y border-line bg-surface-2/60">
              <tr>
                <th className={th + ' w-[34%] !text-left'}>Court</th>
                <th className={th}>GP</th>
                <th className={th}>W-L</th>
                <th className={th}>PPG</th>
                <th className={th}>RPG</th>
                <th className={th}>APG</th>
              </tr>
            </thead>
            <tbody>
              {data.courts.map((c) => (
                <tr key={c.courtName} className="border-b border-line last:border-b-0" data-testid="player-court-row">
                  <td className="truncate px-2 py-2 text-[13px] font-bold text-fg">{c.courtName}</td>
                  <td className={td}>{c.gamesPlayed}</td>
                  <td className={td}>{record(c.wins, c.losses, c.ties)}</td>
                  <td className={td}>{fmt1(c.ppg)}</td>
                  <td className={td}>{fmt1(c.rpg)}</td>
                  <td className={td}>{fmt1(c.apg)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card !p-0 overflow-hidden">
        <h2 className="overline px-4 pt-4 pb-2">Teams played for</h2>
        {data.teamsPlayed.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-muted">No named teams in this player's completed games yet.</p>
        ) : (
          <table className="w-full table-fixed border-collapse">
            <thead className="border-y border-line bg-surface-2/60">
              <tr>
                <th className={th + ' w-[40%] !text-left'}>Team</th>
                <th className={th}>GP</th>
                <th className={th}>W-L</th>
                <th className={th}>PPG</th>
              </tr>
            </thead>
            <tbody>
              {data.teamsPlayed.map((t) => (
                <tr key={t.teamName} className="border-b border-line last:border-b-0" data-testid="player-team-row">
                  <td className="truncate px-2 py-2 text-[13px] font-bold text-fg">{t.teamName}</td>
                  <td className={td}>{t.gamesPlayed}</td>
                  <td className={td}>{record(t.wins, t.losses, t.ties)}</td>
                  <td className={td}>{fmt1(t.ppg)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  )
}

const METER_TICKS = 18

/** Compact vertical-tick meter (reference "exp. |||||" style), filled in burgundy from real data. */
function TickMeter({ label, value, fraction, neutral }: { label: string; value: string; fraction: number; neutral: boolean }) {
  const filled = neutral ? 0 : Math.round(Math.max(0, Math.min(1, fraction)) * METER_TICKS)
  return (
    <div
      className="flex min-w-0 flex-1 items-center gap-2"
      data-testid="player-meter"
      data-neutral={neutral ? 'true' : undefined}
      role="meter"
      aria-label={neutral ? 'No completed games yet' : label + ' ' + value}
      aria-valuemin={0}
      aria-valuemax={METER_TICKS}
      aria-valuenow={filled}
    >
      <span className="shrink-0 text-xs font-bold lowercase text-muted">{label}</span>
      <span className="flex min-w-0 flex-1 items-end justify-between gap-[2px]" aria-hidden>
        {Array.from({ length: METER_TICKS }, (_, i) => (
          <span
            key={i}
            className={'w-[3px] shrink-0 rounded-full ' + (i % 3 === 0 ? 'h-4' : 'h-3')}
            style={{ background: i < filled ? 'var(--brand)' : 'var(--line)' }}
          />
        ))}
      </span>
      <span className="shrink-0 text-xs font-black tabular-nums text-fg">{neutral ? '–' : value}</span>
    </div>
  )
}

function StripStat({ value, label, sub }: { value: string | number; label: string; sub?: string }) {
  return (
    <div className="flex min-w-0 flex-col items-center px-1 py-3">
      <span className="truncate text-xl font-black tabular-nums text-fg">{value}</span>
      <span className="text-[10px] font-extrabold uppercase tracking-wider text-muted">{label}</span>
      {sub && <span className="truncate text-[10px] font-semibold tabular-nums text-muted">{sub}</span>}
    </div>
  )
}

export interface PlayerStatsPageProps {
  /** Optional explicit player key ('u:<id>', 'n:<name>', id or name). Defaults to :playerId, then the current user. */
  playerKey?: string
}

/**
 * Organized Player Stats & Match Log page (Flashscore-inspired) in goodStat's burgundy /
 * white-card / monochrome theme. Everything is computed from local Dexie data.
 */
export function PlayerStatsPage({ playerKey }: PlayerStatsPageProps = {}) {
  const params = useParams<{ playerId: string }>()
  const navigate = useNavigate()
  const { user } = useAuth()
  const [selfId, setSelfId] = useState<string | null>(null)
  useEffect(() => { void getLocalUserId(user?.id ?? null).then(setSelfId) }, [user?.id])

  const games = useLiveQuery(() => db.games.toArray(), [])
  const players = useLiveQuery(() => db.game_players.toArray(), [])
  const events = useLiveQuery(() => db.game_events.toArray(), [])
  const teams = useLiveQuery(() => db.teams.toArray(), [])
  const profiles = useLiveQuery(() => db.profiles.toArray(), [])
  const members = useLiveQuery(() => db.team_members.toArray(), [])

  const [tab, setTab] = useState<Tab>('matches')

  let routeKey = params.playerId
  if (routeKey) { try { routeKey = decodeURIComponent(routeKey) } catch { /* already decoded / literal % */ } }
  const explicitKey = playerKey ?? routeKey
  const key = explicitKey ?? (selfId ? 'u:' + selfId : undefined)

  const loading = !games || !players || !events || !teams || !profiles || !members || (!explicitKey && selfId === null)

  const data = useMemo(() => {
    if (loading || !key) return null
    return computePlayerProfileStats({
      playerKey: key,
      games: games!, gamePlayers: players!, gameEvents: events!,
      teams: teams!, profiles: profiles!, teamMembers: members!,
    })
  }, [loading, key, games, players, events, teams, profiles, members])

  const goBack = () => {
    if (window.history.length > 1) navigate(-1)
    else navigate('/')
  }

  if (loading || !data) {
    return <p className="text-sm text-muted" data-testid="player-stats-loading">Loading player stats…</p>
  }

  const h = data.header
  const c = data.career
  const subtitle = [
    h.position ? POSITION_NAMES[h.position] ?? h.position : null,
    h.jerseyNumber !== null ? '#' + h.jerseyNumber : null,
    h.homeCourt,
  ].filter(Boolean).join(' · ')

  const isSelf = Boolean(selfId && h.userId && h.userId === selfId) || !explicitKey
  const meterIsRating = c.avgRating !== null
  const meterFraction = meterIsRating ? c.avgRating! / 10 : c.winPct
  const meterValue = meterIsRating ? fmt1(c.avgRating!) : pctLabel(c.winPct)

  return (
    <div className="space-y-4" data-testid="player-stats-page">
      <button
        type="button"
        onClick={goBack}
        aria-label="Back"
        className="-mb-2 -ml-2 flex h-10 items-center gap-1 rounded-full px-2 text-sm font-bold text-fg hover:bg-surface-2"
      >
        <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M15 18l-6-6 6-6" />
        </svg>
        Back
      </button>

      <section className="card !p-0 overflow-hidden" data-testid="player-stats-header">
        <div className="px-4 pt-4">
          {/* Top row: circular avatar + tick meter beside it */}
          <div className="flex items-center gap-4">
            {h.avatarUrl ? (
              <img src={h.avatarUrl} alt="" className="h-20 w-20 shrink-0 rounded-full border-2 border-line object-cover shadow-sm" />
            ) : (
              <span
                aria-hidden
                data-testid="player-avatar-fallback"
                className="flex h-20 w-20 shrink-0 items-center justify-center rounded-full border-2 border-line bg-[#6e0d25] text-2xl font-black text-white shadow-sm"
              >
                {initials(h.displayName)}
              </span>
            )}
            <TickMeter
              label={meterIsRating ? 'rating' : 'win %'}
              value={meterValue}
              fraction={meterFraction}
              neutral={c.gamesPlayed === 0}
            />
          </div>

          {/* Name + action pill right beside the name */}
          <div className="mt-3 flex items-center justify-between gap-3">
            <h1 className="min-w-0 truncate text-xl font-bold tracking-tight text-fg">{h.displayName}</h1>
            {isSelf ? (
              <Link
                to="/profile"
                data-testid="player-profile-action"
                className="inline-flex min-h-9 shrink-0 items-center rounded-full border border-line bg-surface px-4 text-sm font-bold text-fg shadow-sm transition-colors hover:bg-surface-2"
              >
                Edit Profile
              </Link>
            ) : (
              <Link
                to="/standings"
                data-testid="player-profile-action"
                className="inline-flex min-h-9 shrink-0 items-center rounded-full border border-line bg-surface px-4 text-sm font-bold text-fg shadow-sm transition-colors hover:bg-surface-2"
              >
                Standings
              </Link>
            )}
          </div>

          {/* Left-aligned subtitle: position, jersey, home court, team */}
          {(subtitle || h.currentTeamName) && (
            <div className="mt-1 space-y-0.5 text-sm text-muted" data-testid="player-team-strip">
              {subtitle && <p className="truncate">{subtitle}</p>}
              {h.currentTeamName && (
                <p className="flex min-w-0 items-center gap-1.5">
                  <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-brand" />
                  <span className="truncate font-semibold text-fg/80">{h.currentTeamName}</span>
                </p>
              )}
            </div>
          )}
          {!data.found && <p className="mt-1 text-sm text-muted">No profile or completed games found for this player.</p>}
        </div>

        {/* 3-column hairline-divided stat strip */}
        <div className="mt-4 grid grid-cols-3 divide-x divide-line border-t border-line" data-testid="player-kpis">
          <StripStat value={c.gamesPlayed} label="GP" sub={c.gamesPlayed > 0 ? record(c.wins, c.losses, c.ties) + ' W-L' : undefined} />
          <StripStat value={fmt1(c.averages.pts)} label="PPG" />
          <StripStat value={fmt1(c.averages.reb)} label="RPG" sub={fmt1(c.averages.ast) + ' APG'} />
        </div>
      </section>

      <div className="flex border-b border-line" role="tablist" aria-label="Player stats sections">
        {TABS.map((t) => {
          const active = tab === t.key
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              id={`player-tab-${t.key}`}
              aria-selected={active}
              onClick={() => setTab(t.key)}
              className={'relative min-h-11 flex-1 px-2 text-xs font-extrabold uppercase tracking-[0.08em] transition-colors '
                + (active ? 'text-brand' : 'text-muted hover:text-fg')}
            >
              {t.label}
              {active && <span aria-hidden className="absolute inset-x-3 -bottom-px h-[3px] rounded-full bg-brand" />}
            </button>
          )
        })}
      </div>

      {tab === 'matches' ? (
        <div role="tabpanel" aria-label="Matches">
          {data.matches.length === 0 ? (
            <div className="card text-center" data-testid="player-matches-empty">
              <p className="text-base font-bold">No completed games yet</p>
              <p className="mt-1 text-sm text-muted">Finished games this player took part in will show up here with their stats.</p>
              <Link to="/" className="btn mt-4 inline-flex items-center justify-center">Go to games</Link>
            </div>
          ) : (
            <div className="card !p-0 divide-y divide-line overflow-hidden" data-testid="player-match-list">
              {data.matches.map((m) => <PlayerMatchLogRow key={m.gameId} match={m} />)}
            </div>
          )}
        </div>
      ) : tab === 'career' ? (
        <CareerTab data={data} />
      ) : (
        <CourtsTab data={data} />
      )}
    </div>
  )
}

export default PlayerStatsPage
