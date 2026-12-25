import { useMemo, useState } from 'react'
import { FollowButton } from './FollowButton'
import { courtTargetId } from '../lib/followsAndAlerts'
import { LAGOS_COURTS, lagosCourtAreas, searchLagosCourts } from '../data/lagosCourts'

/**
 * Pre-seeded Lagos Courts Directory: every verified Lagos basketball court, searchable
 * and followable straight away, before any game has been logged there.
 */
export function CourtsDirectory() {
  const [query, setQuery] = useState('')
  const [area, setArea] = useState<string>('all')
  const areas = useMemo(() => lagosCourtAreas(), [])
  const courts = useMemo(() => {
    const base = area === 'all' ? LAGOS_COURTS : LAGOS_COURTS.filter((c) => c.area === area)
    return searchLagosCourts(query, base)
  }, [query, area])

  return (
    <section className="card space-y-3" data-testid="courts-directory" aria-labelledby="courts-directory-title">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="courts-directory-title" className="section-title min-w-0">Lagos Courts Directory</h2>
        <span className="shrink-0 text-[11px] font-bold text-muted">{LAGOS_COURTS.length} courts</span>
      </div>
      <p className="text-xs text-muted">Find your court and follow it to get an alert when a competition starts there.</p>
      <input
        type="search"
        className="input min-h-11 w-full text-sm"
        placeholder="Search courts by name, area or LGA"
        aria-label="Search Lagos courts"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        data-testid="courts-directory-search"
      />
      <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]" role="group" aria-label="Filter courts by area">
        {['all', ...areas].map((a) => (
          <button
            key={a}
            type="button"
            aria-pressed={area === a}
            onClick={() => setArea(a)}
            className={'min-h-9 shrink-0 rounded-full border px-3 py-1.5 text-[11px] font-bold transition-colors '
              + (area === a ? 'border-[#6E0D25] bg-brand-soft text-brand' : 'border-line bg-surface text-muted hover:text-fg')}
          >
            {a === 'all' ? 'All areas' : a}
          </button>
        ))}
      </div>
      {courts.length === 0 ? (
        <p className="py-3 text-center text-sm text-muted" data-testid="courts-directory-empty">No Lagos court matches your search.</p>
      ) : (
        <ul className="divide-y divide-line" data-testid="courts-directory-list">
          {courts.map((c) => (
            <li key={c.slug} className="flex items-center justify-between gap-2 py-2" data-testid="courts-directory-row" data-slug={c.slug}>
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-sm font-bold leading-snug">{c.name}</p>
                <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-muted">
                  <span className="truncate">{c.area} · {c.lga}</span>
                  <span className={'shrink-0 rounded-full px-1.5 py-px text-[10px] font-bold ' + (c.indoor ? 'bg-[#6E0D25] text-white' : 'border border-line')}>
                    {c.indoor ? 'Indoor' : 'Outdoor'}
                  </span>
                </p>
              </div>
              <FollowButton compact targetType="court" targetId={courtTargetId(c.name)} label={c.name} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
