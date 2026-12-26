import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/dexie'
import { computeFeedPulse } from '../lib/feedPulse'
import { formatPct } from '../lib/stats'

/** Compact horizontal Court Pulse strip at the top of /feed — 100% real local Dexie data. */
export function FeedCourtPulse() {
  const games = useLiveQuery(() => db.games.toArray(), [], [])
  const gamePlayers = useLiveQuery(() => db.game_players.toArray(), [], [])
  const gameEvents = useLiveQuery(() => db.game_events.toArray(), [], [])
  const posts = useLiveQuery(() => db.feed_posts.toArray(), [], [])
  const profiles = useLiveQuery(() => db.profiles.toArray(), [], [])

  const pulse = useMemo(
    () => computeFeedPulse({ games, gamePlayers, gameEvents, posts, profiles }),
    [games, gamePlayers, gameEvents, posts, profiles],
  )

  const hot = pulse.hotCourts[0] ?? null

  return (
    <section aria-label="Court Pulse" data-testid="feed-court-pulse" className="space-y-1.5">
      <div className="flex items-center justify-between px-0.5">
        <h2 className="overline">Court Pulse</h2>
        <span className="text-[10px] font-bold text-muted">Last 7 days</span>
      </div>
      <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-0.5">
        {/* Runs this week */}
        <Link
          to="/"
          data-testid="pulse-runs-card"
          className="flex min-w-[138px] shrink-0 flex-col justify-between rounded-2xl border border-line bg-surface px-3 py-2.5 shadow-sm transition-colors hover:bg-surface-2"
        >
          <span className="text-[10px] font-bold uppercase tracking-wider text-muted">Runs this week</span>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-lg font-black leading-none tabular-nums text-fg">{pulse.runsLast7Days}</span>
            <span className="text-[11px] font-extrabold text-brand">
              {pulse.runsLast7Days === 0 ? 'Log a run →' : 'Games →'}
            </span>
          </div>
        </Link>

        {/* Hot Court (only when real local data exists) */}
        {hot && (
          <Link
            to="/standings"
            data-testid="pulse-hot-court"
            className="flex min-w-[162px] max-w-[196px] shrink-0 flex-col justify-between rounded-2xl border border-line bg-surface px-3 py-2.5 shadow-sm transition-colors hover:bg-surface-2"
          >
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted">Hot Court</span>
            <p className="mt-1 truncate text-xs font-black text-fg">{hot.courtName}</p>
            <p className="mt-0.5 text-[10px] font-semibold text-brand">
              {hot.runsCount > 0 ? `${hot.runsCount} ${hot.runsCount === 1 ? 'run' : 'runs'}` : `${hot.postsCount} ${hot.postsCount === 1 ? 'post' : 'posts'}`}
            </p>
          </Link>
        )}

        {/* Top Performer / Weekly Mover (tappable to their 2-screen Player Card) */}
        {pulse.topMover && (
          <Link
            to={'/players/' + encodeURIComponent(pulse.topMover.playerKey)}
            data-testid="pulse-top-mover"
            className="flex min-w-[168px] max-w-[204px] shrink-0 flex-col justify-between rounded-2xl border border-brand/30 bg-brand-soft/40 px-3 py-2.5 shadow-sm transition-colors hover:bg-brand-soft/60"
          >
            <span className="text-[10px] font-bold uppercase tracking-wider text-brand">Top Performer</span>
            <p className="mt-1 truncate text-xs font-black text-fg">{pulse.topMover.name}</p>
            <p className="mt-0.5 text-[10px] font-bold tabular-nums text-muted">
              {pulse.topMover.ppg.toFixed(1)} PPG{pulse.topMover.fgPct !== null ? ` · ${formatPct(pulse.topMover.fgPct)} FG` : ''}
            </p>
          </Link>
        )}
      </div>
    </section>
  )
}
