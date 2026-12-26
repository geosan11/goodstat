import { Link } from 'react-router-dom'
import { ratingTier, type PlayerMatchLogEntry } from '../lib/playerProfileStats'

/** Rating pill colours (fixed high-contrast fills that read well on both light and dark surfaces;
 *  the app switches theme via data-theme, which Tailwind's dark: variant does not follow):
 * accent red 8.0+, emerald 7.0-7.9, amber 6.0-6.9, neutral below 6.0. */
function ratingPillClass(rating: number | null): string {
  switch (ratingTier(rating)) {
    case 'elite': return 'bg-[#e63d3a] text-white'
    case 'great': return 'bg-emerald-600 text-white'
    case 'good': return 'bg-amber-500 text-amber-950'
    case 'low': return 'bg-surface-2 text-fg border border-line'
    default: return 'bg-surface-2 text-muted border border-line'
  }
}

function resultBadgeClass(result: 'W' | 'L' | 'T'): string {
  if (result === 'W') return 'bg-emerald-600 text-white'
  if (result === 'L') return 'bg-[#991b1b] text-white'
  return 'bg-slate-500 text-white'
}

const RESULT_WORD = { W: 'Win', L: 'Loss', T: 'Tie' } as const

function StatCell({ value, label }: { value: number | string; label: string }) {
  return (
    <span className="inline-flex items-baseline gap-0.5 whitespace-nowrap px-0.5 tabular-nums min-[390px]:px-1">
      <span className="text-[10px] font-black text-fg min-[390px]:text-[11px]">{value}</span>
      <span className="text-[10px] font-bold tracking-wide text-muted">{label}</span>
    </span>
  )
}

/** One completed game in a player's match log (Flashscore-style, goodStat theme). */
export function PlayerMatchLogRow({ match }: { match: PlayerMatchLogEntry }) {
  const s = match.stats
  const label = `${match.dateLabel} ${match.playerSideLabel} vs ${match.opponentSideLabel}, ${match.playerSideScore}-${match.opponentSideScore}, ${RESULT_WORD[match.result]}`
  return (
    <Link
      to={`/games/${encodeURIComponent(match.gameId)}`}
      aria-label={label}
      data-testid="player-match-row"
      data-result={match.result}
      className="flex items-center gap-2.5 px-3 py-2 transition-colors hover:bg-surface-2 focus-visible:bg-surface-2"
    >
      {/* Left: date + stacked matchup */}
      <div className="flex w-[5.5rem] shrink-0 flex-col items-start gap-0.5 leading-tight sm:w-[9rem] sm:flex-row sm:items-center sm:gap-2">
        <span className="shrink-0 text-[10px] font-semibold tabular-nums text-muted sm:w-[2.4rem]">{match.dateLabel}</span>
        <span className="flex w-full min-w-0 flex-col leading-tight sm:w-auto sm:flex-1">
          <span className="truncate text-xs font-semibold text-fg">{match.playerSideLabel}</span>
          <span className="truncate text-[11px] font-medium text-muted">{match.opponentSideLabel}</span>
        </span>
      </div>

      {/* Center: stat capsule + rating */}
      <div className="flex min-w-0 flex-1 flex-col items-center gap-0.5">
        <div
          className="inline-flex max-w-full min-w-0 items-center overflow-hidden divide-x divide-line rounded-full border border-line bg-surface-2/60 px-0.5 py-0.5 min-[390px]:px-1"
          data-testid="player-match-stats"
        >
          <StatCell value={s.pts} label="PTS" />
          <StatCell value={s.reb} label="REB" />
          <StatCell value={s.ast} label="AST" />
          <StatCell value={match.shooting.fgPct !== null ? match.shooting.fgPct.toFixed(0) + '%' : '–'} label="FG" />
        </div>
        <span className="inline-flex items-center gap-1.5">
          {match.elapsedLabel && (
            <span className="text-[10px] font-semibold tabular-nums text-muted" data-testid="player-match-elapsed">{match.elapsedLabel}</span>
          )}
          <span
            className={'inline-flex min-w-[2.2rem] items-center justify-center rounded-md px-1.5 py-[1px] text-[10px] font-black tabular-nums ' + ratingPillClass(match.rating)}
            data-testid="player-match-rating"
            title={match.rating === null ? 'No stats logged for this player in this game' : 'Game rating (from efficiency)'}
          >
            {match.rating === null ? '–' : match.rating.toFixed(1)}
          </span>
        </span>
      </div>

      {/* Right: stacked score + result badge */}
      <div className="flex shrink-0 items-center gap-1.5">
        <span className="flex flex-col items-end leading-tight tabular-nums">
          <span className="text-xs font-black text-fg">{match.playerSideScore}</span>
          <span className="text-[11px] font-medium text-muted">{match.opponentSideScore}</span>
        </span>
        <span
          className={'inline-flex h-5 w-5 items-center justify-center rounded text-[10px] font-black ' + resultBadgeClass(match.result)}
          data-testid="player-match-result"
        >
          {match.result}
        </span>
      </div>
    </Link>
  )
}
