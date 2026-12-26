import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/dexie'
import { computeFeedPulse } from '../lib/feedPulse'
import { formatPct } from '../lib/stats'

/** Compact single-row 7-day Court Pulse strip at the top of /feed — 100% real local Dexie data. */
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
  const hasAny = pulse.runsLast7Days > 0 || Boolean(hot) || Boolean(pulse.topMover)
  if (!hasAny) return null

  return (
    <section aria-label="Court Pulse" data-testid="feed-court-pulse" className="card !px-3.5 !py-2.5">
      <div className="no-scrollbar flex items-center gap-3 overflow-x-auto whitespace-nowrap text-xs">
        <Link
          to="/"
          data-testid="pulse-runs-card"
          className="inline-flex shrink-0 items-center gap-1.5 font-extrabold text-fg hover:text-brand"
        >
          <span className="h-2 w-2 rounded-full bg-brand-fill" aria-hidden />
          <span className="tabular-nums">{pulse.runsLast7Days}</span>
          <span className="font-semibold text-muted">{pulse.runsLast7Days === 1 ? 'run' : 'runs'} · 7d</span>
        </Link>

        {hot && (
          <>
            <span className="text-line" aria-hidden>·</span>
            <Link
              to="/standings"
              data-testid="pulse-hot-court"
              className="inline-flex shrink-0 items-center gap-1 font-bold text-fg hover:text-brand"
            >
              <span className="font-semibold text-muted">Hot:</span>
              <span className="max-w-[9rem] truncate">{hot.courtName}</span>
              <span className="text-muted tabular-nums">
                ({hot.runsCount > 0 ? hot.runsCount : hot.postsCount})
              </span>
            </Link>
          </>
        )}

        {pulse.topMover && (
          <>
            <span className="text-line" aria-hidden>·</span>
            <Link
              to={'/players/' + encodeURIComponent(pulse.topMover.playerKey)}
              data-testid="pulse-top-mover"
              className="inline-flex shrink-0 items-center gap-1 font-bold text-fg hover:text-brand"
            >
              <span className="font-semibold text-muted">Top:</span>
              <span className="max-w-[7rem] truncate">{pulse.topMover.name}</span>
              <span className="font-extrabold text-brand tabular-nums">
                {pulse.topMover.ppg.toFixed(1)} PPG{pulse.topMover.fgPct !== null ? ` · ${formatPct(pulse.topMover.fgPct)}` : ''}
              </span>
            </Link>
          </>
        )}
      </div>
    </section>
  )
}
