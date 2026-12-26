import { useMemo, useState } from 'react'
import {
  ACHIEVEMENT_CATEGORY_LABELS,
  ACHIEVEMENT_TIER_LABELS,
  ACHIEVEMENT_TIER_ORDER,
  tierStyle,
  type AchievementCategory,
  type EvaluatedAchievement,
} from '../lib/achievements'
import { AchievementIcon } from './AchievementIcon'

function formatShortDate(iso: string | null): string | null {
  if (!iso) return null
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** Compact trophy strip for the Player Profile Overview pane (4 featured badges + View all). */
export function AchievementsSummaryCard({
  achievements,
  unlockedCount,
  totalCount,
  onViewAll,
}: {
  achievements: EvaluatedAchievement[]
  unlockedCount: number
  totalCount: number
  onViewAll: () => void
}) {
  const pct = totalCount === 0 ? 0 : Math.round((unlockedCount / totalCount) * 100)

  const unlockedSorted = achievements
    .filter((a) => a.unlocked)
    .sort((a, b) => ACHIEVEMENT_TIER_ORDER[b.tier] - ACHIEVEMENT_TIER_ORDER[a.tier])
  const featured = unlockedSorted.length > 0
    ? unlockedSorted.slice(0, 4)
    : [...achievements].sort((a, b) => b.percent - a.percent).slice(0, 4)

  return (
    <section className="card space-y-2.5" data-testid="profile-achievements-summary" aria-label="Achievements summary">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="type-section text-fg">Achievements</h2>
          <p className="type-meta mt-0.5 tabular-nums">
            {unlockedCount} of {totalCount} unlocked ({pct}%)
          </p>
        </div>
        <button
          type="button"
          onClick={onViewAll}
          data-testid="achievements-view-all-btn"
          className="btn-quiet min-h-11 shrink-0 px-2"
        >
          View all →
        </button>
      </div>

      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden>
        <div
          className="h-full rounded-full bg-[#e63d3a] transition-all duration-300"
          style={{ width: pct + '%' }}
        />
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {featured.map((a) => {
          const st = tierStyle(a.tier, a.unlocked)
          return (
            <button
              key={a.id}
              type="button"
              onClick={onViewAll}
              className={'flex min-h-12 min-w-0 items-center gap-2 rounded-xl border bg-surface px-2.5 py-2 text-left transition-colors hover:bg-surface-2 ' + st.border}
            >
              <span className={'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ' + st.iconBg}>
                <AchievementIcon name={a.icon} className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-extrabold leading-tight text-fg">{a.title}</span>
                <span className="mt-0.5 block truncate text-[11px] font-semibold text-muted tabular-nums">
                  {a.unlocked ? ACHIEVEMENT_TIER_LABELS[a.tier] : a.current + '/' + a.target + ' ' + a.unit}
                </span>
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

type StatusFilter = 'all' | 'unlocked' | 'locked'

const CATEGORY_ORDER: AchievementCategory[] = [
  'milestones',
  'scoring',
  'defense',
  'playmaking',
  'efficiency',
  'courts',
  'leaderboard',
]

/** Full filterable Achievements grid: Hero = Next badge to unlock, compact 2-column tiles, details on tap. */
export function AchievementsGridSection({
  achievements,
  unlockedCount,
  totalCount,
}: {
  achievements: EvaluatedAchievement[]
  unlockedCount: number
  totalCount: number
}) {
  const [category, setCategory] = useState<'all' | AchievementCategory>('all')
  const [status, setStatus] = useState<StatusFilter>('all')
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const nextToUnlock = useMemo(() => {
    const locked = achievements.filter((a) => !a.unlocked)
    if (locked.length === 0) return null
    return [...locked].sort(
      (a, b) => b.percent - a.percent || ACHIEVEMENT_TIER_ORDER[a.tier] - ACHIEVEMENT_TIER_ORDER[b.tier],
    )[0] ?? null
  }, [achievements])

  const filtered = useMemo(() => {
    return achievements
      .filter((a) => (category === 'all' ? true : a.category === category))
      .filter((a) => (status === 'all' ? true : status === 'unlocked' ? a.unlocked : !a.unlocked))
      .sort((a, b) => Number(b.unlocked) - Number(a.unlocked) || ACHIEVEMENT_TIER_ORDER[b.tier] - ACHIEVEMENT_TIER_ORDER[a.tier] || b.percent - a.percent)
  }, [achievements, category, status])

  const pct = totalCount === 0 ? 0 : Math.round((unlockedCount / totalCount) * 100)

  return (
    <section id="achievements" className="space-y-4" data-testid="profile-achievements-grid" aria-labelledby="achievements-heading">
      {/* Hero: Next badge to unlock */}
      {nextToUnlock && (
        <div className="card-hero space-y-3" data-testid="achievements-next-hero">
          <div className="flex items-start gap-3">
            <span className={'flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ' + tierStyle(nextToUnlock.tier, false).iconBg}>
              <AchievementIcon name={nextToUnlock.icon} className="h-6 w-6" />
            </span>
            <div className="min-w-0 flex-1">
              <span className="overline block text-brand">Next badge to unlock</span>
              <p className="type-section mt-0.5 truncate text-fg">{nextToUnlock.title}</p>
              <p className="type-meta mt-0.5">{nextToUnlock.description}</p>
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-bold tabular-nums">
              <span className="text-fg">{nextToUnlock.current} / {nextToUnlock.target} {nextToUnlock.unit}</span>
              <span className="text-brand">{nextToUnlock.percent}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden>
              <div className="h-full rounded-full bg-[#e63d3a] transition-all duration-300" style={{ width: nextToUnlock.percent + '%' }} />
            </div>
          </div>
        </div>
      )}

      <div className="card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="achievements-heading" className="type-section">Achievements</h2>
            <p className="type-meta mt-0.5 tabular-nums">
              {unlockedCount} / {totalCount} completed · {pct}%
            </p>
          </div>
          <div className="inline-flex rounded-full bg-surface-2 p-0.5" role="group" aria-label="Achievement status filter">
            {(['all', 'unlocked', 'locked'] as const).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={status === s}
                onClick={() => setStatus(s)}
                className={'h-8 rounded-full px-3 text-xs font-bold capitalize transition-colors '
                  + (status === s ? 'chip-filter-active bg-[var(--chip-active-bg)] text-brand' : 'text-muted hover:text-fg')}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar" role="group" aria-label="Achievement category filter">
          <button
            type="button"
            aria-pressed={category === 'all'}
            onClick={() => setCategory('all')}
            className={'chip-filter shrink-0 ' + (category === 'all' ? 'chip-filter-active' : '')}
          >
            All
          </button>
          {CATEGORY_ORDER.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={category === c}
              onClick={() => setCategory(c)}
              className={'chip-filter shrink-0 ' + (category === c ? 'chip-filter-active' : '')}
            >
              {ACHIEVEMENT_CATEGORY_LABELS[c]}
            </button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted" data-testid="achievements-empty">
            No achievements match this filter yet.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-2" data-testid="achievements-list">
            {filtered.map((a) => {
              const st = tierStyle(a.tier, a.unlocked)
              const dateLabel = formatShortDate(a.unlockedAt)
              const expanded = expandedId === a.id
              return (
                <article
                  key={a.id}
                  data-testid="achievement-card"
                  data-achievement-id={a.id}
                  data-unlocked={a.unlocked ? 'true' : 'false'}
                  className={'rounded-xl border bg-surface transition-colors ' + st.border + (a.unlocked ? '' : ' opacity-85')}
                >
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => setExpandedId(expanded ? null : a.id)}
                    className="flex min-h-14 w-full flex-col gap-2 p-2.5 text-left"
                  >
                    <div className="flex w-full items-start gap-2">
                      <span className={'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ' + st.iconBg}>
                        <AchievementIcon name={a.icon} className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <h3 className="min-w-0 truncate text-xs font-extrabold leading-tight text-fg">{a.title}</h3>
                        <span className={'mt-1 inline-flex rounded-full px-1.5 py-px text-[9px] font-extrabold uppercase tracking-[0.06em] ' + st.pillBg}>
                          {ACHIEVEMENT_TIER_LABELS[a.tier]}
                        </span>
                      </div>
                    </div>

                    <div className="w-full space-y-1">
                      <div className="flex items-center justify-between gap-1 text-[10px] font-bold tabular-nums">
                        <span className={a.unlocked ? 'text-ok' : 'text-muted'}>
                          {a.unlocked ? 'Unlocked' : a.current + '/' + a.target}
                        </span>
                        <span className="text-muted">{a.percent}%</span>
                      </div>
                      <div className="h-1 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden>
                        <div className={'h-full rounded-full transition-all duration-300 ' + st.bar} style={{ width: a.percent + '%' }} />
                      </div>
                    </div>
                  </button>

                  {expanded && (
                    <div className="border-t border-line px-2.5 py-2 text-[11px] leading-snug text-muted" data-testid="achievement-details">
                      <p>{a.description}</p>
                      {a.unlocked && dateLabel && (
                        <p className="mt-1 font-bold text-ok">Unlocked {dateLabel}</p>
                      )}
                      {!a.unlocked && (
                        <p className="mt-1 font-semibold tabular-nums text-fg">
                          {a.current} / {a.target} {a.unit}
                        </p>
                      )}
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}
