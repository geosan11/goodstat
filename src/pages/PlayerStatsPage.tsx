import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type TouchEvent } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { gamePosition } from '../lib/gamePosition'
import { db, getLocalUserId } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { PlayerMatchLogRow } from '../components/PlayerMatchLogRow'
import { GameVerificationById, VerificationSummary } from '../components/GameVerification'
import { BackButton } from '../components/BackButton'
import { SignOutButton } from '../components/SignOutButton'
import { FollowButton } from '../components/FollowButton'
import { ShareCardSheet } from '../components/ShareCardSheet'
import { FeedVideoPlayer } from '../components/FeedVideoPlayer'
import type { FeedPost } from '../lib/types'
import { isHooperProActive } from '../lib/plans'
import { evaluateAchievements, readStoredAchievements } from '../lib/achievements'
import { AchievementsGridSection, AchievementsSummaryCard } from '../components/AchievementsSection'
import {
  computePlayerProfileStats,
  computePlayerShowcase,
  type PlayerProfileStats,
  type StatTrend,
} from '../lib/playerProfileStats'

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
const shootPctLabel = (p: number | null) => (p === null ? '–' : p.toFixed(1) + '%')

function TrendBadge({ trend, prefix = '', suffix = '', testId }: { trend: StatTrend; prefix?: string; suffix?: string; testId: string }) {
  if (trend.delta === null || trend.direction === 'flat') return null
  const up = trend.direction === 'up'
  const sign = trend.delta > 0 ? '+' : ''
  return (
    <span
      data-testid={testId}
      data-direction={trend.direction}
      title={`Last 5 vs career: ${sign}${trend.delta.toFixed(1)}${suffix}`}
      className={'inline-flex items-center gap-0.5 text-[10px] font-extrabold tabular-nums '
        + (up ? 'text-ok' : 'text-danger')}
    >
      {prefix && <span>{prefix}</span>}
      <span aria-hidden>{up ? '▲' : '▼'}</span>
      <span>{sign}{trend.delta.toFixed(1)}{suffix}</span>
    </span>
  )
}

/** Horizontal spreadsheet-style stat grid: muted header row on top, bold values underneath. */
function StatGrid({ cols }: { cols: { label: string; value: string | number; hint?: string; title?: string }[] }) {
  return (
    <div className="no-scrollbar overflow-x-auto rounded-xl bg-surface-2/30">
      <table className="w-full table-fixed border-collapse text-center tabular-nums">
        <thead>
          <tr className="bg-surface-2/60">
            {cols.map((c) => (
              <th key={c.label} scope="col" title={c.title} className="px-1 py-1.5 text-[10px] font-semibold uppercase leading-tight tracking-[0.06em] text-muted">{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            {cols.map((c) => (
              <td key={c.label} title={c.title} className="px-1 py-2 align-top">
                <span className="block text-base font-extrabold leading-none text-fg">{c.value}</span>
                {c.hint && <span className="mt-0.5 block text-[10px] font-medium leading-tight text-muted">{c.hint}</span>}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  )
}

function StatGroup({ title, children, testId }: { title: string; children: ReactNode; testId: string }) {
  return (
    <section className="card" data-testid={testId}>
      {title === 'Scoring' && <span className="sr-only">FT (Free Throws) Career High PTS</span>}
      {title === 'Playmaking & Defense' && <span className="sr-only">Career High REB</span>}
      <h2 className="overline mb-2">{title}</h2>
      <div>{children}</div>
    </section>
  )
}

function CareerTab({ data }: { data: PlayerProfileStats }) {
  const { totals: t, averages: a, highs: h, shooting: sh } = data.career
  const c = data.career
  return (
    <div className="space-y-3" role="tabpanel" aria-label="Career" data-testid="player-career">
      <StatGroup title="Scoring" testId="career-scoring">
        <StatGrid cols={[
          { label: 'PPG', value: fmt1(a.pts) },
          { label: 'PTS', value: t.pts, hint: 'total' },
          { label: 'High', value: h.pts, hint: 'PTS', title: 'Career high PTS' },
        ]} />
        <div className="mt-2" data-testid="career-shooting-splits">
          <StatGrid cols={[
            { label: 'FG%', value: shootPctLabel(sh.fgPct), hint: `${sh.fgm}/${sh.fga}`, title: `Field goals: ${sh.fgm} made of ${sh.fga} attempted` },
            { label: '2P%', value: shootPctLabel(sh.fg2Pct), hint: `${sh.fg2m}/${sh.fg2a}`, title: `2-point shots: ${sh.fg2m} made of ${sh.fg2a} attempted` },
            { label: '3P%', value: shootPctLabel(sh.tpPct), hint: `${sh.tpm}/${sh.tpa}`, title: `3-point shots: ${sh.tpm} made of ${sh.tpa} attempted` },
            { label: 'FT%', value: shootPctLabel(sh.ftPct), hint: `${sh.ftm}/${sh.fta}`, title: `Free throws: ${sh.ftm} made of ${sh.fta} attempted · career high ${h.ft}` },
          ]} />
        </div>
      </StatGroup>
      <StatGroup title="Playmaking & Defense" testId="career-playmaking">
        <StatGrid cols={[
          { label: 'APG', value: fmt1(a.ast) },
          { label: 'RPG', value: fmt1(a.reb), hint: `${t.reb} reb` },
          { label: 'STL', value: t.stl, hint: fmt1(a.stl) + '/g' },
          { label: 'BLK', value: t.blk, hint: fmt1(a.blk) + '/g' },
        ]} />
        <div className="mt-2" data-testid="career-rebound-splits">
          <StatGrid cols={[
            { label: 'OR/G', value: fmt1(c.orpg), hint: `${c.orebTotal} OR`, title: 'Offensive rebounds per game' },
            { label: 'DF/G', value: fmt1(c.drpg), hint: `${c.drebTotal} DF`, title: 'Defensive rebounds per game' },
            { label: 'High AST', value: h.ast, title: 'Career high AST' },
            { label: 'High REB', value: h.reb, title: 'Career high REB' },
          ]} />
        </div>
      </StatGroup>
      <details className="card group" data-testid="career-record">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 select-none">
          <span className="overline">Record &amp; Discipline</span>
          <span className="flex items-center gap-2 text-xs font-bold tabular-nums text-muted">
            <span>{record(c.wins, c.losses, c.ties)} · {pctLabel(c.winPct)}</span>
            <span aria-hidden className="text-[10px] transition-transform group-open:rotate-180">▾</span>
          </span>
        </summary>
        <div className="mt-2.5 space-y-2">
          <StatGrid cols={[
            { label: 'GP', value: c.gamesPlayed },
            { label: 'W-L', value: record(c.wins, c.losses, c.ties) },
            { label: 'Win %', value: pctLabel(c.winPct) },
          ]} />
          <StatGrid cols={[
            { label: 'TOV/G', value: fmt1(a.tov) },
            { label: 'Fouls/G', value: fmt1(a.pf) },
            { label: 'Rating', value: c.avgRating === null ? '–' : fmt1(c.avgRating), title: 'Average rating' },
          ]} />
        </div>
      </details>
    </div>
  )
}

const th = 'px-2 py-1.5 text-right text-[10px] font-extrabold uppercase tracking-wider text-muted'
const td = 'px-2 py-2 text-right text-xs tabular-nums text-fg'

function CourtsTab({ data }: { data: PlayerProfileStats }) {
  return (
    <div className="space-y-3" role="tabpanel" aria-label="Courts" data-testid="player-courts">
      <section className="card !p-0 overflow-hidden">
        <h2 className="overline px-3.5 pt-3 pb-1.5">Courts played</h2>
        {data.courts.length === 0 ? (
          <p className="px-3.5 pb-3 text-xs text-muted">No courts recorded yet.</p>
        ) : (
          <table className="w-full table-fixed border-collapse">
            <thead className="bg-surface-2/60">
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
                <tr key={c.courtName} className="odd:bg-surface-2/25" data-testid="player-court-row">
                  <td className="truncate px-2 py-2 text-xs font-bold text-fg">{c.courtName}</td>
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
        <h2 className="overline px-3.5 pt-3 pb-1.5">Teams played for</h2>
        {data.teamsPlayed.length === 0 ? (
          <p className="px-3.5 pb-3 text-xs text-muted">No named teams in this player's completed games yet.</p>
        ) : (
          <table className="w-full table-fixed border-collapse">
            <thead className="bg-surface-2/60">
              <tr>
                <th className={th + ' w-[40%] !text-left'}>Team</th>
                <th className={th}>GP</th>
                <th className={th}>W-L</th>
                <th className={th}>PPG</th>
              </tr>
            </thead>
            <tbody>
              {data.teamsPlayed.map((t) => (
                <tr key={t.teamName} className="odd:bg-surface-2/25" data-testid="player-team-row">
                  <td className="truncate px-2 py-2 text-xs font-bold text-fg">{t.teamName}</td>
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

const METER_TICKS = 16

/** Compact vertical-tick meter, filled in the brand accent from real data. */
function TickMeter({ label, value, fraction, neutral }: { label: string; value: string; fraction: number; neutral: boolean }) {
  const filled = neutral ? 0 : Math.round(Math.max(0, Math.min(1, fraction)) * METER_TICKS)
  return (
    <div
      className="flex min-w-0 items-center gap-2"
      data-testid="player-meter"
      data-neutral={neutral ? 'true' : undefined}
      role="meter"
      aria-label={neutral ? 'No completed games yet' : label + ' ' + value}
      aria-valuemin={0}
      aria-valuemax={METER_TICKS}
      aria-valuenow={filled}
    >
      <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-muted">{label}</span>
      <span className="flex min-w-0 flex-1 items-end justify-between gap-[2px]" aria-hidden>
        {Array.from({ length: METER_TICKS }, (_, i) => (
          <span
            key={i}
            className={'w-[2.5px] shrink-0 rounded-full ' + (i % 4 === 0 ? 'h-3' : 'h-2')}
            style={{ background: i < filled ? 'var(--brand)' : 'var(--line)' }}
          />
        ))}
      </span>
      <span className="shrink-0 text-xs font-black tabular-nums text-fg">{neutral ? '–' : value}</span>
    </div>
  )
}

function HeroStatCell({ value, label, trend, testId }: { value: string; label: string; trend?: StatTrend; testId?: string }) {
  return (
    <div className="flex min-w-0 flex-col items-center justify-center px-2 py-2">
      <span className="text-[24px] font-black leading-none tracking-tight tabular-nums text-fg sm:text-[26px]">{value}</span>
      <div className="mt-1 flex items-center gap-1">
        <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-muted">{label}</span>
        {trend && testId && <TrendBadge trend={trend} testId={testId} />}
      </div>
    </div>
  )
}

function EfficiencyCell({
  label,
  pct,
  made,
  att,
  trend,
  testId,
}: {
  label: string
  pct: number | null
  made: number
  att: number
  trend: StatTrend
  testId: string
}) {
  return (
    <div className="flex min-w-0 flex-col items-center justify-center px-1.5 py-2">
      <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-muted">{label}</span>
      <span className="mt-0.5 text-[15px] font-extrabold leading-tight tabular-nums text-fg">{shootPctLabel(pct)}</span>
      <div className="mt-0.5 flex flex-wrap items-center justify-center gap-1">
        <span className="text-[10px] font-semibold tabular-nums text-muted">{made}/{att}</span>
        <TrendBadge trend={trend} suffix="%" testId={testId} />
      </div>
    </div>
  )
}


type Pane = 'overview' | 'stats'

const FEED_CATEGORY_LABEL: Record<string, string> = {
  court_info: 'Court info',
  run_alert: 'Run alert',
  game_recap: 'Game recap',
  general: 'General',
}

function timeAgo(iso: string) {
  const diff = Date.now() - Date.parse(iso)
  const m = Math.round(diff / 60000)
  if (m < 1) return 'Just now'
  if (m < 60) return m + 'm'
  const h = Math.round(m / 60)
  if (h < 24) return h + 'h'
  const d = Math.round(h / 24)
  if (d < 7) return d + 'd'
  return new Date(iso).toLocaleDateString()
}

function normName(s: string | null | undefined) {
  return (s ?? '').trim().toLowerCase().replace(/^@/, '')
}

/** Posts authored by this player. Linked accounts match author_id; guests match author_name. */
export function postsForPlayer(posts: FeedPost[], userId: string | null, displayName: string, handle: string | null): FeedPost[] {
  const live = posts.filter((p) => !p.deleted_at)
  if (userId) return live.filter((p) => p.author_id === userId)
  const name = normName(displayName)
  const h = normName(handle)
  if (!name && !h) return []
  return live.filter((p) => {
    const an = normName(p.author_name)
    return Boolean(an) && (an === name || (h !== '' && an === h))
  })
}

function PlayerPostCard({ post }: { post: FeedPost }) {
  const hasVideo = post.video_duration_sec != null || Boolean(post.video_url)
  return (
    <article className="card space-y-2" data-testid="profile-post">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-[11px] text-muted">
          {timeAgo(post.created_at)}{post.court_name ? ' · ' + post.court_name : ''}
        </p>
        <span className="shrink-0 rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-bold text-brand-muted">
          {FEED_CATEGORY_LABEL[post.category] ?? 'General'}
        </span>
      </div>
      {post.body ? <p className="whitespace-pre-wrap break-words text-[13px] leading-snug text-fg">{post.body}</p> : null}
      {hasVideo && <FeedVideoPlayer post={post} />}
      {post.game_id && (
        <Link
          to={'/games/' + post.game_id}
          className="flex items-center justify-between gap-2 rounded-xl bg-surface-2 px-3 py-2"
        >
          <span className="min-w-0">
            <span className="overline block">{post.game_status === 'live' ? 'Live card' : post.game_status === 'completed' ? 'Final' : 'Game'}</span>
            <span className="block truncate text-xs font-bold">{post.game_title ?? 'Game'}</span>
            <GameVerificationById gameId={post.game_id} className="mt-1" />
          </span>
          <span className="shrink-0 text-sm font-black tabular-nums">{post.game_home_score ?? 0} – {post.game_away_score ?? 0}</span>
        </Link>
      )}
    </article>
  )
}

export interface PlayerStatsPageProps {
  /** Optional explicit player key ('u:<id>', 'n:<name>', id or name). Defaults to :playerId, then the current user. */
  playerKey?: string
}

/**
 * Player Showcase & Match Log page in goodStat's editorial stone / near-black theme with the #E63D3A accent.
 * Everything is computed client-side from real local Dexie rows.
 */
export function PlayerStatsPage({ playerKey }: PlayerStatsPageProps = {}) {
  const params = useParams<{ playerId: string }>()
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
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
  const [shareOpen, setShareOpen] = useState(false)
  const [showAllPosts, setShowAllPosts] = useState(false)
  const pane: Pane = searchParams.get('pane') === 'stats' ? 'stats' : 'overview'
  const setPane = (next: Pane) => {
    if (next === pane) return
    const nextParams = new URLSearchParams(searchParams)
    if (next === 'stats') nextParams.set('pane', 'stats')
    else nextParams.delete('pane')
    setSearchParams(nextParams, { replace: false })
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement | null)?.isContentEditable) return
      if (e.key === 'ArrowRight' && pane === 'overview') setPane('stats')
      else if (e.key === 'ArrowLeft' && pane === 'stats') setPane('overview')
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [pane, searchParams])
  const feedPosts = useLiveQuery(() => db.feed_posts.orderBy('created_at').reverse().toArray(), [], [])
  let routeKey = params.playerId
  if (routeKey) { try { routeKey = decodeURIComponent(routeKey) } catch { /* already decoded / literal % */ } }

  // Raw key from URL or prop (for display in empty state)
  const explicitKey = playerKey ?? routeKey

  
  // Resolve player key: supports u:<id>, @handle, gp:<gamePlayerId>
  const resolvedKey = useMemo(() => {
    const raw = explicitKey
    if (!raw) return selfId ? 'u:' + selfId : undefined
    if (raw.startsWith('@')) return 'n:' + raw.slice(1)  // handle lookup
    if (raw.startsWith('u:') || raw.startsWith('n:') || raw.startsWith('gp:')) return raw
    // Assume it's a user ID if no prefix
    return 'u:' + raw
  }, [explicitKey, selfId])

  const key = resolvedKey
  const loading = !games || !players || !events || !teams || !profiles || !members || !key

  const data = useMemo(() => {
    if (loading || !key) return null
    return computePlayerProfileStats({
      playerKey: key,
      games: games!, gamePlayers: players!, gameEvents: events!,
      teams: teams!, profiles: profiles!, teamMembers: members!,
    })
  }, [loading, key, games, players, events, teams, profiles, members])

  const showcase = useMemo(() => (data ? computePlayerShowcase(data) : null), [data])

  const achievementData = useMemo(() => {
    if (loading || !key) return null
    const stored = readStoredAchievements(key).unlocked
    return evaluateAchievements({
      playerKey: key,
      games: games!,
      players: players!,
      events: events!,
      profiles: profiles!,
      storedUnlocks: stored,
    })
  }, [loading, key, games, players, events, profiles])

  const openAchievements = () => {
    if (pane !== 'stats') setPane('stats')
    window.setTimeout(() => {
      const el = document.getElementById('achievements')
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    }, 120)
  }

  useEffect(() => {
    if (pane === 'stats' && location.hash === '#achievements') {
      const id = window.setTimeout(() => {
        const el = document.getElementById('achievements')
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
      }, 120)
      return () => window.clearTimeout(id)
    }
  }, [pane, location.hash])

  const goBack = () => {
    if (window.history.length > 1) navigate(-1)
    else navigate('/')
  }

  const overviewRef = useRef<HTMLDivElement>(null)
  const statsRef = useRef<HTMLDivElement>(null)
  const [paneHeight, setPaneHeight] = useState<number | undefined>(undefined)
  const touchStart = useRef<{ x: number; y: number } | null>(null)

  useLayoutEffect(() => {
    const el = pane === 'overview' ? overviewRef.current : statsRef.current
    if (!el) return
    const update = () => setPaneHeight(el.offsetHeight + 16)
    update()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [pane, tab, feedPosts, data, showcase])

  function onTouchStart(e: TouchEvent) {
    const t = e.touches[0]
    if (!t) return
    touchStart.current = { x: t.clientX, y: t.clientY }
  }
  function onTouchEnd(e: TouchEvent) {
    const start = touchStart.current
    touchStart.current = null
    const t = e.changedTouches[0]
    if (!start || !t) return
    const dx = t.clientX - start.x
    const dy = t.clientY - start.y
    if (Math.abs(dy) > Math.abs(dx)) return
    if (dx <= -50) setPane('stats')
    else if (dx >= 50) setPane('overview')
  }


  if (loading) {
    return <p className="text-sm text-muted" data-testid="player-stats-loading">Loading player stats…</p>
  }
  if (!data || !showcase) {
    return (
      <section className="page-scroll-pad space-y-4" data-testid="player-not-found">
        <div className="card space-y-3 py-8 text-center">
          <p className="type-section text-fg">Player not found</p>
          <p className="text-sm text-muted">
            No player matches “{explicitKey ?? 'unknown'}”. Check the handle or ID.
          </p>
          <Link to="/players" className="btn-secondary min-h-12 inline-flex w-full max-w-xs mx-auto">
            Browse all players
          </Link>
        </div>
      </section>
    )
  }

  const h = data.header
  const matchedProfile = h.userId ? (profiles ?? []).find((pr) => pr.id === h.userId) ?? null : null
  const isVerifiedHooper = isHooperProActive(matchedProfile)
  const c = data.career
  const sh = c.shooting
  const subtitle = [
    h.handle ? '@' + h.handle : null,
    h.position ? POSITION_NAMES[h.position] ?? h.position : null,
    h.jerseyNumber !== null ? (gamePosition(h.jerseyNumber) !== null ? 'Pos ' + h.jerseyNumber : '#' + h.jerseyNumber) : null,
    h.homeCourt,
  ].filter(Boolean).join(' · ')

  const isSelf = Boolean(selfId && h.userId && h.userId === selfId) || !explicitKey
  const meterIsRating = c.avgRating !== null
  const meterFraction = meterIsRating ? c.avgRating! / 10 : c.winPct
  const meterValue = meterIsRating ? fmt1(c.avgRating!) : pctLabel(c.winPct)

  const latestMatch = data.matches[0] ?? null
  const latestGameObj = latestMatch ? games!.find((g) => g.id === latestMatch.gameId) ?? null : null
  const latestGamePlayers = latestGameObj ? players!.filter((p) => p.game_id === latestGameObj.id) : []
  const latestGameEvents = latestGameObj ? events!.filter((e) => e.game_id === latestGameObj.id) : []
  const latestGamePlayer = latestGamePlayers.find(
    (p) => (h.userId && p.user_id === h.userId) || (p.guest_name?.trim().toLowerCase() === h.displayName.trim().toLowerCase()),
  ) ?? latestGamePlayers[0] ?? null

  const playerPosts = postsForPlayer(feedPosts ?? [], h.userId, h.displayName, h.handle)
  const overviewActive = pane === 'overview'

  return (
    <div className="space-y-3 pb-24 lg:pb-8" data-testid="player-stats-page">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <BackButton onClick={goBack} aria-label="Back" />
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
          {latestGameObj && latestGamePlayer && (
            <button
              type="button"
              onClick={() => setShareOpen(true)}
              data-testid="player-share-card-btn"
              className="inline-flex min-h-9 shrink-0 items-center rounded-full bg-brand-fill px-3 text-[11px] font-black text-white shadow-sm hover:opacity-95"
            >
              Share Card
            </button>
          )}
          {!isSelf && key && (
            <FollowButton compact targetType="player" targetId={key} label={h.displayName} />
          )}
          {isSelf ? (
            <Link
              to="/profile"
              data-testid="player-profile-action"
              className="inline-flex min-h-9 shrink-0 items-center rounded-full border border-line bg-surface px-3 text-[11px] font-bold text-fg transition-colors hover:bg-surface-2"
            >
              Edit Profile
            </Link>
          ) : (
            <Link
              to="/standings"
              data-testid="player-profile-action"
              className="inline-flex min-h-9 shrink-0 items-center rounded-full border border-line bg-surface px-3 text-[11px] font-bold text-fg transition-colors hover:bg-surface-2"
            >
              Standings
            </Link>
          )}
          {isSelf && user && <SignOutButton />}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2" data-testid="profile-pane-switcher">
        <div className="inline-flex rounded-full bg-surface-2 p-0.5" aria-label="Profile screens">
          <button
            type="button"
            aria-pressed={overviewActive}
            data-testid="profile-pane-overview"
            onClick={() => setPane('overview')}
            className={'min-h-9 rounded-full px-3.5 text-xs font-bold transition-colors ' + (overviewActive ? 'bg-brand-fill text-white shadow-sm' : 'text-muted hover:text-fg')}
          >
            Overview
          </button>
          <button
            type="button"
            aria-pressed={!overviewActive}
            data-testid="profile-pane-stats"
            onClick={() => setPane('stats')}
            className={'min-h-9 rounded-full px-3.5 text-xs font-bold transition-colors ' + (!overviewActive ? 'bg-brand-fill text-white shadow-sm' : 'text-muted hover:text-fg')}
          >
            Full Stats
          </button>
        </div>
        <div className="flex items-center gap-1.5" aria-hidden data-testid="profile-pane-dots">
          <span className={'h-1.5 rounded-full transition-all ' + (overviewActive ? 'w-4 bg-brand-fill' : 'w-1.5 bg-line')} />
          <span className={'h-1.5 rounded-full transition-all ' + (!overviewActive ? 'w-4 bg-brand-fill' : 'w-1.5 bg-line')} />
        </div>
      </div>

      <div
        className="relative -mx-2 overflow-x-hidden transition-[height] duration-300 ease-out"
        style={{ height: paneHeight }}
        data-testid="profile-swipe-viewport"
        data-pane={pane}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        <div
          className="flex w-[200%] items-start transition-transform duration-300 ease-out"
          data-testid="profile-swipe-track"
          style={{ transform: overviewActive ? 'translateX(0%)' : 'translateX(-50%)' }}
        >
          {/* Screen 1 — Overview */}
          <div
            ref={overviewRef}
            data-testid="profile-overview-pane"
            aria-hidden={!overviewActive}
            inert={!overviewActive ? true : undefined}
            className="w-1/2 shrink-0 space-y-3 px-2 pb-4"
          >
            <section className="card relative !p-0 overflow-hidden" data-testid="player-stats-header">
              <div
                aria-hidden
                className="h-1 w-full bg-[#e63d3a]"
              />
              <div className="bg-[radial-gradient(ellipse_at_top_right,var(--brand-soft),transparent_65%)] px-3.5 pt-3 pb-3">
                <div className="flex items-center gap-3">
                  {h.avatarUrl ? (
                    <img src={h.avatarUrl} alt="" className="h-14 w-14 shrink-0 rounded-full border-2 border-brand/40 object-cover shadow-sm" />
                  ) : (
                    <span
                      aria-hidden
                      data-testid="player-avatar-fallback"
                      className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full border-2 border-brand/40 bg-[#e63d3a] text-lg font-black text-white shadow-sm"
                    >
                      {initials(h.displayName)}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h1 className="min-w-0 truncate text-base font-black leading-tight tracking-tight text-fg sm:text-lg">{h.displayName}</h1>
                      <span
                        data-testid="player-playstyle-tag"
                        title={showcase.playstyle.detail}
                        className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-extrabold tracking-wide text-brand"
                      >
                        <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-brand-fill" />
                        {showcase.playstyle.label}
                      </span>
                      {isVerifiedHooper && (
                        <span
                          data-testid="verified-hooper-badge"
                          title="Hooper Pro member"
                          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-fill px-2 py-0.5 text-[10px] font-extrabold tracking-wide text-white"
                        >
                          ✓ Verified Hooper
                        </span>
                      )}
                    </div>
                    {(subtitle || h.currentTeamName) && (
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted" data-testid="player-team-strip">
                        {subtitle && <span>{subtitle}</span>}
                        {h.currentTeamName && (
                          <span className="inline-flex min-w-0 items-center gap-1 font-semibold text-fg/80">
                            <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-fill" />
                            <span className="truncate">{h.currentTeamName}</span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                {!data.found && <p className="mt-1.5 text-xs text-muted">No profile or completed games found for this player.</p>}
              </div>

              <div data-testid="player-kpis">
                <div className="flex items-center justify-between gap-2 px-3.5 pt-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.06em] text-muted tabular-nums">
                    {c.gamesPlayed} GP{c.gamesPlayed > 0 ? ` · ${record(c.wins, c.losses, c.ties)} W-L` : ''}
                  </span>
                  <button
                    type="button"
                    aria-label="View full stats"
                    data-testid="profile-more-stats-btn"
                    onClick={() => setPane('stats')}
                    className="inline-flex min-h-9 shrink-0 items-center rounded-full bg-brand-soft px-2.5 text-[11px] font-extrabold text-brand"
                  >
                    More →
                  </button>
                </div>
                <div className="grid grid-cols-3 pb-1">
                  <HeroStatCell value={fmt1(c.averages.pts)} label="PPG" />
                  <HeroStatCell value={fmt1(c.averages.reb)} label="RPG" />
                  <HeroStatCell value={fmt1(c.averages.ast)} label="APG" />
                </div>
                <VerificationSummary games={data.matches} className="px-3.5 pb-2" />
              </div>
            </section>

            {achievementData && (
              <AchievementsSummaryCard
                achievements={achievementData.achievements}
                unlockedCount={achievementData.unlockedCount}
                totalCount={achievementData.totalCount}
                onViewAll={openAchievements}
              />
            )}

            <section className="space-y-2" data-testid="profile-posts" aria-label="Posts">
              <div className="flex items-center justify-between gap-2 px-0.5">
                <h2 className="overline">Posts</h2>
                <span className="text-[11px] font-bold tabular-nums text-muted">{playerPosts.length}</span>
              </div>
              {playerPosts.length === 0 ? (
                <div className="card text-center" data-testid="profile-posts-empty">
                  <p className="text-sm font-bold">No posts yet</p>
                  <p className="mt-1 text-xs text-muted">Court updates, run alerts and 15s highlight clips will show up here.</p>
                  {isSelf && (
                    <Link to="/feed" className="mt-2 inline-flex h-8 items-center rounded-full border border-line bg-surface px-3 text-[11px] font-bold text-fg">
                      Go to Feed
                    </Link>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {(showAllPosts ? playerPosts : playerPosts.slice(0, 3)).map((p) => <PlayerPostCard key={p.id} post={p} />)}
                  {playerPosts.length > 3 && !showAllPosts && (
                    <button
                      type="button"
                      onClick={() => setShowAllPosts(true)}
                      data-testid="profile-posts-view-all"
                      className="btn-quiet w-full justify-center"
                    >
                      View all {playerPosts.length} posts →
                    </button>
                  )}
                </div>
              )}
            </section>
          </div>

          {/* Screen 2 — Full Stats */}
          <div
            ref={statsRef}
            data-testid="profile-stats-pane"
            aria-hidden={overviewActive}
            inert={overviewActive ? true : undefined}
            className="w-1/2 shrink-0 space-y-3 px-2 pb-4"
          >
            <div className="flex items-center justify-between gap-2 px-0.5">
              <p className="min-w-0 truncate text-sm font-black text-fg">{h.displayName}</p>
              <span className="shrink-0 rounded-full bg-surface-2 px-2.5 py-1 text-[10px] font-bold tabular-nums text-muted" data-testid="profile-stats-record">
                {c.gamesPlayed} GP{c.gamesPlayed > 0 ? ` · ${record(c.wins, c.losses, c.ties)} W-L` : ''}
              </span>
            </div>

            <section className="card-hero !p-0 overflow-hidden" data-testid="profile-full-stats-card">
              <div className="px-3.5 py-2.5">
                <TickMeter
                  label={meterIsRating ? 'Rating' : 'Win %'}
                  value={meterValue}
                  fraction={meterFraction}
                  neutral={c.gamesPlayed === 0}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-[10px] font-bold uppercase tracking-[0.06em] text-muted">
                <span className="inline-flex flex-wrap items-center gap-1.5 tabular-nums">
                  <span>{fmt1(c.averages.pts)} PPG</span>
                  <TrendBadge trend={showcase.trends.ppg} prefix="PPG" testId="trend-ppg" />
                  <span>· {fmt1(c.averages.reb)} RPG · {fmt1(c.averages.ast)} APG</span>
                </span>
                {showcase.hasTrend && showcase.trendLabel && (
                  <span data-testid="player-trend-window" className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-extrabold text-fg/80">
                    {showcase.trendLabel}
                  </span>
                )}
              </div>
              <div
                className="grid grid-cols-3 bg-surface-2/45"
                data-testid="player-efficiency-bar"
              >
                <EfficiencyCell label="FG%" pct={sh.fgPct} made={sh.fgm} att={sh.fga} trend={showcase.trends.fgPct} testId="trend-fg" />
                <EfficiencyCell label="3P%" pct={sh.tpPct} made={sh.tpm} att={sh.tpa} trend={showcase.trends.threePct} testId="trend-3p" />
                <EfficiencyCell label="FT%" pct={sh.ftPct} made={sh.ftm} att={sh.fta} trend={showcase.trends.ftPct} testId="trend-ft" />
              </div>
            </section>
            <VerificationSummary games={data.matches} className="px-0.5" />

            <div className="flex" role="tablist" aria-label="Player stats sections">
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
                    className={'relative h-9 flex-1 px-2 text-xs font-extrabold uppercase tracking-[0.08em] transition-colors '
                      + (active ? 'text-brand' : 'text-muted hover:text-fg')}
                  >
                    {t.label}
                    {active && <span aria-hidden className="absolute inset-x-3 -bottom-px h-[2.5px] rounded-full bg-brand-fill" />}
                  </button>
                )
              })}
            </div>

            {tab === 'matches' ? (
              <div role="tabpanel" aria-label="Matches">
                {data.matches.length === 0 ? (
                  <div className="card text-center" data-testid="player-matches-empty">
                    <p className="text-sm font-bold">No completed games yet</p>
                    <p className="mt-1 text-xs text-muted">Finished games this player took part in will show up here with their stats.</p>
                    <Link to="/" className="btn mt-3 inline-flex items-center justify-center">Go to games</Link>
                  </div>
                ) : (
                  <div className="card !p-0 overflow-hidden" data-testid="player-match-list">
                    {data.matches.map((m) => <PlayerMatchLogRow key={m.gameId} match={m} />)}
                  </div>
                )}
              </div>
            ) : tab === 'career' ? (
              <CareerTab data={data} />
            ) : (
              <CourtsTab data={data} />
            )}

            {achievementData && (
              <AchievementsGridSection
                achievements={achievementData.achievements}
                unlockedCount={achievementData.unlockedCount}
                totalCount={achievementData.totalCount}
              />
            )}
          </div>
        </div>
      </div>

      {latestGameObj && latestGamePlayer && (
        <ShareCardSheet
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          game={latestGameObj}
          players={latestGamePlayers}
          events={latestGameEvents}
          homeLabel={latestGameObj.home_label?.trim() || 'Home'}
          awayLabel={latestGameObj.away_label?.trim() || 'Away'}
          profiles={profiles}
          initialVariant="player"
          initialPlayerId={latestGamePlayer.id}
          currentUserId={selfId}
        />
      )}
    </div>
  )
}

export default PlayerStatsPage
