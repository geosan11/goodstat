import { useState } from 'react'
import { Link } from 'react-router-dom'
import { PlayerAvatar } from './PlayerAvatar'
import { formatImprovement, type MostImprovedRow } from '../lib/mostImproved'

const PREVIEW = 5

/** Compact "Most improved" form card. Hidden when nobody qualifies. */
export function MostImprovedSection({ rows }: { rows: MostImprovedRow[] }) {
  const [expanded, setExpanded] = useState(false)
  if (rows.length === 0) return null
  const shown = expanded ? rows : rows.slice(0, PREVIEW)
  return (
    <section className="card !p-0 overflow-hidden" data-testid="most-improved" aria-label="Most improved">
      <div className="flex items-start justify-between gap-2 px-4 pt-3.5 pb-2">
        <div className="min-w-0">
          <h2 className="section-title">Most improved</h2>
          <p className="type-meta" data-testid="most-improved-label">Form indicator · Not an official ranking</p>
        </div>
        <span className="shrink-0 text-[11px] font-bold tabular-nums text-muted">{rows.length}</span>
      </div>
      <ol className="px-2 pb-2">
        {shown.map((r, i) => (
          <li key={r.key} data-testid="most-improved-row">
            <Link to={'/players/' + encodeURIComponent(r.key)} className="flex min-h-11 items-center gap-2.5 rounded-xl px-2 py-1.5 hover:bg-surface-2/60">
              <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-surface-2 px-1 text-xs font-black tabular-nums text-fg">{i + 1}</span>
              <PlayerAvatar name={r.name} avatarUrl={r.avatarUrl} size="sm" className="!h-8 !w-8" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold text-fg">{r.name}</span>
                <span className="block truncate text-[11px] text-muted">
                  Last {r.recentGames} vs earlier {r.earlierGames} {r.earlierGames === 1 ? 'game' : 'games'}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block text-sm font-black tabular-nums text-emerald-700 dark:text-emerald-300">+{r.delta.toFixed(1)} PPG</span>
                <span className="block text-[10px] font-semibold tabular-nums text-muted">{r.recentPpg.toFixed(1)} vs {r.earlierPpg.toFixed(1)} earlier</span>
              </span>
              <span className="sr-only">{formatImprovement(r)}</span>
            </Link>
          </li>
        ))}
      </ol>
      {rows.length > PREVIEW && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          data-testid="most-improved-toggle"
          className="flex h-9 w-full items-center justify-center text-xs font-bold text-brand"
        >
          {expanded ? 'Show top ' + PREVIEW : 'View all ' + rows.length}
        </button>
      )}
    </section>
  )
}
