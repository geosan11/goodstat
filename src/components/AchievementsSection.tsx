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

/** Compact trophy strip for the Player Profile Overview pane. */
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
          <h2 className="text-xs font-extrabold uppercase tracking-[0.08em] text-fg">Achievements</h2>
          <p className="mt-0.5 text-[11px] text-muted tabular-nums">
            {unlockedCount} of {totalCount} unlocked ({pct}%)
          </p>
        </div>
        <button
          type="button"
          onClick={onViewAll}
          data-testid="achievements-view-all-btn"
          className="inline-flex min-h-8 shrink-0 items-center rounded-full border border-brand/30 bg-brand-soft px-2.5 text-[11px] font-extrabold text-brand transition-colors hover:opacity-90"
        >
          View all →
        </button>
      </div>

      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden>
        <div
          className="h-full rounded-full bg-[#6e0d25] transition-all duration-300 dark:bg-[#f06586]"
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
              className={'flex min-w-0 items-center gap-2 rounded-xl border bg-surface px-2.5 py-2 text-left transition-colors hover:bg-surface-2 ' + st.border}
            >
              <span className={'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ' + st.iconBg}>
                <AchievementIcon name={a.icon} className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[11px] font-extrabold leading-tight text-fg">{a.title}</span>
                <span className="mt-0.5 block truncate text-[10px] font-semibold text-muted tabular-nums">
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

/** Full filterable Achievements grid for the Player Profile Full Stats pane. */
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

  const filtered = useMemo(() => {
    return achievements
      .filter((a) => (category === 'all' ? true : a.category === category))
      .filter((a) => (status === 'all' ? true : status === 'unlocked' ? a.unlocked : !a.unlocked))
      .sort((a, b) => Number(b.unlocked) - Number(a.unlocked) || ACHIEVEMENT_TIER_ORDER[b.tier] - ACHIEVEMENT_TIER_ORDER[a.tier] || b.percent - a.percent)
  }, [achievements, category, status])

  const pct = totalCount === 0 ? 0 : Math.round((unlockedCount / totalCount) * 100)

  return (
    <section id="achievements" className="card space-y-3" data-testid="profile-achievements-grid" aria-labelledby="achievements-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="achievements-heading" className="section-title">Achievements</h2>
          <p className="mt-0.5 text-xs text-muted tabular-nums">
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
              className={'h-7 rounded-full px-2.5 text-[11px] font-bold capitalize transition-colors '
                + (status === s ? 'bg-[#6e0d25] text-white shadow-sm' : 'text-muted hover:text-fg')}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]" role="group" aria-label="Achievement category filter">
        <button
          type="button"
          aria-pressed={category === 'all'}
          onClick={() => setCategory('all')}
          className={'h-8 shrink-0 rounded-full border px-3 text-[11px] font-bold transition-colors '
            + (category === 'all' ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-surface text-muted hover:text-fg')}
        >
          All
        </button>
        {CATEGORY_ORDER.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={category === c}
            onClick={() => setCategory(c)}
            className={'h-8 shrink-0 rounded-full border px-3 text-[11px] font-bold transition-colors '
              + (category === c ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-surface text-muted hover:text-fg')}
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
        <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2" data-testid="achievements-list">
          {filtered.map((a) => {
            const st = tierStyle(a.tier, a.unlocked)
            const dateLabel = formatShortDate(a.unlockedAt)
            return (
              <article
                key={a.id}
                data-testid="achievement-card"
                data-achievement-id={a.id}
                data-unlocked={a.unlocked ? 'true' : 'false'}
                className={'flex flex-col justify-between gap-2 rounded-xl border bg-surface p-3 transition-colors ' + st.border + (a.unlocked ? '' : ' opacity-85')}
              >
                <div className="flex items-start gap-2.5">
                  <span className={'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ' + st.iconBg}>
                    <AchievementIcon name={a.icon} className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="min-w-0 truncate text-xs font-extrabold leading-tight text-fg">{a.title}</h3>
                    <span className={'mt-1 inline-flex rounded-full px-1.5 py-px text-[9px] font-extrabold uppercase tracking-[0.06em] ' + st.pillBg}>
                      {ACHIEVEMENT_TIER_LABELS[a.tier]}
                    </span>
                  </div>
                </div>

                <p className="text-[11px] leading-snug text-muted">{a.description}</p>

                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1 text-[10px] font-bold tabular-nums">
                    <span className={a.unlocked ? 'text-ok' : 'text-muted'}>
                      {a.unlocked ? (dateLabel ? 'Unlocked ' + dateLabel : 'Unlocked') : a.current + ' / ' + a.target + ' ' + a.unit}
                    </span>
                    <span className="text-muted">{a.percent}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden>
                    <div className={'h-full rounded-full transition-all duration-300 ' + st.bar} style={{ width: a.percent + '%' }} />
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
