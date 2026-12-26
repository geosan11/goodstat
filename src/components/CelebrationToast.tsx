import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  dismissCelebration,
  getCelebrationState,
  subscribeCelebrations,
  type CelebrationState,
} from '../lib/celebrations'
import { ACHIEVEMENT_TIER_LABELS, tierStyle } from '../lib/achievements'
import { AchievementIcon } from './AchievementIcon'

const AUTO_DISMISS_MS = 5500

export function CelebrationToast() {
  const navigate = useNavigate()
  const [state, setState] = useState<CelebrationState>(() => getCelebrationState())
  const [paused, setPaused] = useState(false)

  useEffect(() => subscribeCelebrations(setState), [])

  const current = state.current

  useEffect(() => {
    if (!current || paused) return
    const id = window.setTimeout(() => {
      dismissCelebration(current.id)
    }, AUTO_DISMISS_MS)
    return () => window.clearTimeout(id)
  }, [current, paused])

  if (!current) return null

  const queuedCount = state.queue.length
  const handleAction = () => {
    const dest = current.actionTo
    dismissCelebration(current.id)
    if (dest) navigate(dest)
  }

  if (current.kind === 'summary') {
    const extra = Math.max(0, current.totalCount - current.highlights.length)
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="celebration-toast"
        data-kind="summary"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onFocus={() => setPaused(true)}
        onBlur={() => setPaused(false)}
        className="celebration-enter pointer-events-auto fixed inset-x-3 bottom-28 z-50 mx-auto max-w-md lg:inset-x-auto lg:top-20 lg:right-6 lg:bottom-auto lg:w-96"
      >
        <div className="overflow-hidden rounded-2xl border border-[#e63d3a]/40 bg-surface shadow-2xl">
          <div className="h-1 w-full bg-gradient-to-r from-[#e63d3a] via-emerald-500 to-[#e63d3a]" aria-hidden />
          <div className="flex items-start gap-3 p-3.5">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#c62a27] text-white shadow-sm">
              <AchievementIcon name="trophy" className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-extrabold uppercase tracking-[0.06em] text-brand">
                  Summary
                </span>
                <span className="badge-red-sm inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-extrabold tabular-nums">
                  +{current.totalCount}
                </span>
              </div>
              <p className="mt-0.5 text-sm font-black leading-snug text-fg">{current.title}</p>
              <p className="mt-0.5 text-xs text-muted">{current.subtitle}</p>
              <ul className="mt-1.5 space-y-0.5 text-xs font-semibold text-fg" data-testid="celebration-summary-list">
                {current.highlights.map((h) => (
                  <li key={h} className="truncate">• {h}</li>
                ))}
                {extra > 0 && <li className="text-muted">+{extra} more</li>}
              </ul>
              <div className="mt-2.5 flex items-center justify-between gap-2">
                {current.actionTo ? (
                  <button
                    type="button"
                    onClick={handleAction}
                    data-testid="celebration-action"
                    className="inline-flex min-h-9 items-center rounded-full bg-action px-3.5 text-xs font-bold text-action-fg transition-opacity hover:opacity-90"
                  >
                    {current.actionLabel ?? 'View'}
                  </button>
                ) : <span />}
                {queuedCount > 0 && (
                  <span className="text-[11px] font-bold text-muted" data-testid="celebration-queue-count">
                    +{queuedCount} more
                  </span>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => dismissCelebration(current.id)}
              aria-label="Dismiss notification"
              data-testid="celebration-dismiss"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg"
            >
              ✕
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (current.kind === 'rank_up') {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="celebration-toast"
        data-kind="rank_up"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onFocus={() => setPaused(true)}
        onBlur={() => setPaused(false)}
        className="celebration-enter pointer-events-auto fixed inset-x-3 bottom-24 z-50 mx-auto max-w-md lg:inset-x-auto lg:top-20 lg:right-6 lg:bottom-auto lg:w-96"
      >
        <div className="overflow-hidden rounded-2xl border border-[#e63d3a]/40 bg-surface shadow-2xl">
          <div className="h-1 w-full bg-gradient-to-r from-[#e63d3a] via-emerald-500 to-[#e63d3a]" aria-hidden />
          <div className="flex items-start gap-3 p-3.5">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#e63d3a] text-white shadow-sm">
              {current.isFirst ? (
                <AchievementIcon name="crown" className="h-5 w-5" />
              ) : (
                <span className="rank-arrow-bounce text-base font-black" aria-hidden>▲</span>
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-brand">
                  Leaderboard Ascension
                </span>
                <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-black tabular-nums text-emerald-700 dark:text-emerald-300">
                  ▲ +{current.delta}
                </span>
              </div>
              <p className="mt-0.5 text-sm font-black leading-snug text-fg">{current.title}</p>
              <p className="mt-0.5 text-xs text-muted">
                {current.subtitle} · <span className="font-bold tabular-nums text-fg">#{current.fromRank} → #{current.toRank}</span>
              </p>
              <div className="mt-2 flex items-center justify-between gap-2">
                {current.actionTo ? (
                  <button
                    type="button"
                    onClick={handleAction}
                    data-testid="celebration-action"
                    className="inline-flex h-7 items-center rounded-full bg-black px-3 text-[11px] font-bold text-white transition-opacity hover:opacity-90 dark:bg-white dark:text-black"
                  >
                    {current.actionLabel ?? 'View Standings'}
                  </button>
                ) : <span />}
                {queuedCount > 0 && (
                  <span className="text-[10px] font-bold text-muted" data-testid="celebration-queue-count">
                    +{queuedCount} more
                  </span>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => dismissCelebration(current.id)}
              aria-label="Dismiss notification"
              data-testid="celebration-dismiss"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg"
            >
              ✕
            </button>
          </div>
        </div>
      </div>
    )
  }

  const st = tierStyle(current.tier, true)

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="celebration-toast"
      data-kind="achievement"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="celebration-enter pointer-events-auto fixed inset-x-3 bottom-24 z-50 mx-auto max-w-md lg:inset-x-auto lg:top-20 lg:right-6 lg:bottom-auto lg:w-96"
    >
      <div className={'overflow-hidden rounded-2xl border bg-surface shadow-2xl ' + st.border}>
        <div className={'h-1 w-full ' + st.bar} aria-hidden />
        <div className="flex items-start gap-3 p-3.5">
          <span className={'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ' + st.iconBg}>
            <AchievementIcon name={current.icon} className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-brand">
                Achievement Unlocked
              </span>
              <span className={'inline-flex rounded-full px-1.5 py-px text-[9px] font-extrabold uppercase tracking-[0.06em] ' + st.pillBg}>
                {ACHIEVEMENT_TIER_LABELS[current.tier]}
              </span>
            </div>
            <p className="mt-0.5 text-sm font-black leading-snug text-fg">{current.title}</p>
            <p className="mt-0.5 text-xs text-muted">{current.description}</p>
            <div className="mt-2 flex items-center justify-between gap-2">
              {current.actionTo ? (
                <button
                  type="button"
                  onClick={handleAction}
                  data-testid="celebration-action"
                  className="inline-flex h-7 items-center rounded-full bg-black px-3 text-[11px] font-bold text-white transition-opacity hover:opacity-90 dark:bg-white dark:text-black"
                >
                  {current.actionLabel ?? 'View Badges'}
                </button>
              ) : <span />}
              {queuedCount > 0 && (
                <span className="text-[10px] font-bold text-muted" data-testid="celebration-queue-count">
                  +{queuedCount} more
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => dismissCelebration(current.id)}
            aria-label="Dismiss notification"
            data-testid="celebration-dismiss"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg"
          >
            ✕
          </button>
        </div>
      </div>
    </div>
  )
}
