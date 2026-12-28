import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ratingTier, type PlayerMatchLogEntry } from '../lib/playerProfileStats'
import { GameVerificationLabel } from './GameVerification'
import { VERIFICATION_LABELS, gameVerification } from '../lib/gameVerification'

function ratingPillClass(rating: number | null): string {
  switch (ratingTier(rating)) {
    case 'elite': return 'badge-red-sm'
    case 'great': return 'bg-emerald-600 text-white'
    case 'good': return 'bg-amber-500 text-amber-950'
    case 'low': return 'bg-surface-2 text-fg'
    default: return 'bg-surface-2 text-muted'
  }
}

function resultBadgeClass(result: 'W' | 'L' | 'T'): string {
  if (result === 'W') return 'bg-emerald-600 text-white'
  if (result === 'L') return 'bg-[#991b1b] text-white'
  return 'bg-slate-500 text-white'
}

const RESULT_WORD = { W: 'Win', L: 'Loss', T: 'Tie' } as const

/** One completed game in a player's match log: points, result, and rating on row; tap for full stats. */
export function PlayerMatchLogRow({ match }: { match: PlayerMatchLogEntry }) {
  const [expanded, setExpanded] = useState(false)
  const s = match.stats
  const label = `${match.dateLabel} ${match.playerSideLabel} vs ${match.opponentSideLabel}, ${match.playerSideScore}-${match.opponentSideScore}, ${RESULT_WORD[match.result]}`

  return (
    <div className="list-row" data-testid="player-match-row" data-result={match.result}>
      <button
        type="button"
        aria-label={label + ', ' + VERIFICATION_LABELS[gameVerification(match)]}
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="flex min-h-14 w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-surface-2/60 focus-visible:bg-surface-2/60"
      >
        {/* Left: date + matchup */}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-fg">
            {match.playerSideLabel} <span className="font-normal text-muted">vs</span> {match.opponentSideLabel}
          </p>
          <p className="type-meta mt-0.5 tabular-nums">
            {match.dateLabel} · {match.playerSideScore}–{match.opponentSideScore}
            {match.elapsedLabel ? ' · ' + match.elapsedLabel : ''}
          </p>
          <GameVerificationLabel game={match} className="mt-1" />
        </div>

        {/* Right: Points, Result, Rating */}
        <div className="flex shrink-0 items-center gap-2" data-testid="player-match-stats">
          <span className="text-right tabular-nums">
            <span className="text-sm font-black text-fg">{s.pts}</span>
            <span className="ml-0.5 text-[11px] font-bold text-muted">PTS</span>
          </span>
          <span
            className={'inline-flex h-6 w-6 items-center justify-center rounded-md text-xs font-black ' + resultBadgeClass(match.result)}
            data-testid="player-match-result"
          >
            {match.result}
          </span>
          <span
            className={'inline-flex min-w-[2.4rem] items-center justify-center rounded-md px-1.5 py-0.5 text-xs font-black tabular-nums ' + ratingPillClass(match.rating)}
            data-testid="player-match-rating"
            title={match.rating === null ? 'No stats logged for this player in this game' : 'Game rating (from efficiency)'}
          >
            {match.rating === null ? '–' : match.rating.toFixed(1)}
          </span>
        </div>
      </button>

      {expanded && (
        <div className="bg-surface-2/40 px-3.5 py-2.5 text-xs" data-testid="player-match-expanded">
          <dl className="grid grid-cols-4 gap-2 text-center tabular-nums">
            <div>
              <dt className="text-[10px] font-bold uppercase text-muted">FG</dt>
              <dd className="font-extrabold text-fg">{match.shooting.fgm}/{match.shooting.fga}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-bold uppercase text-muted">3PT</dt>
              <dd className="font-extrabold text-fg">{match.shooting.tpm}/{match.shooting.tpa}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-bold uppercase text-muted">FT</dt>
              <dd className="font-extrabold text-fg">{match.shooting.ftm}/{match.shooting.fta}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-bold uppercase text-muted">REB</dt>
              <dd className="font-extrabold text-fg">{s.reb}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-bold uppercase text-muted">AST</dt>
              <dd className="font-extrabold text-fg">{s.ast}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-bold uppercase text-muted">STL</dt>
              <dd className="font-extrabold text-fg">{s.stl}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-bold uppercase text-muted">BLK</dt>
              <dd className="font-extrabold text-fg">{s.blk}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-bold uppercase text-muted">TOV</dt>
              <dd className="font-extrabold text-fg">{s.tov}</dd>
            </div>
          </dl>
          <div className="mt-2.5 flex justify-end">
            <Link
              to={`/games/${encodeURIComponent(match.gameId)}`}
              className="btn-quiet min-h-9 px-1 text-xs"
            >
              Open game →
            </Link>
          </div>
        </div>
      )}
    </div>
  )
}
