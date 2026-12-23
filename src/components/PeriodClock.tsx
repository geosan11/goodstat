import {
  clockPeriodLabel, formatCountdown, formatElapsed, periodElapsed, remainingSeconds, settle,
  type ClockState,
} from '../lib/clock'
import type { Game, PeriodFormat } from '../lib/types'

/**
 * Court-side period clock.
 * Points mode: live elapsed time of the current period (periods roll over by score).
 * Time mode: countdown from the configured period length, with Start/Pause/Resume and
 * manual Previous / Next period (Next after regulation = overtime). Never score-driven.
 */
export function PeriodClock({
  clock,
  nowMs,
  status,
  format,
  canControl,
  onStart,
  onPause,
  onNext,
  onPrevious,
}: {
  clock: ClockState
  nowMs: number
  status: Game['status']
  format: PeriodFormat
  canControl: boolean
  onStart: () => void
  onPause: () => void
  onNext: () => void
  onPrevious: () => void
}) {
  const s = settle(clock, nowMs)
  const label = clockPeriodLabel(format, s.period)
  const live = status === 'live'
  const elapsedNow = periodElapsed(clock, s.period, nowMs)
  const btn = 'min-h-11 rounded-xl border border-line bg-surface px-3 text-xs font-black disabled:opacity-40'

  if (clock.mode === 'points') {
    return (
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-black" data-testid="period-clock" data-mode="points">
        <span className="rounded-full bg-surface px-2.5 py-1 tabular-nums" data-testid="period-elapsed">
          ⏱ {label} elapsed {formatElapsed(elapsedNow)}
        </span>
        <span className="text-[10px] font-bold text-muted" data-testid="clock-state">
          {status === 'completed' ? 'Stopped · game ended' : status === 'scheduled' ? 'Starts at Start Game' : clock.running ? 'Running' : 'Paused'}
        </span>
      </div>
    )
  }

  const remaining = remainingSeconds(clock, nowMs)
  const expired = remaining <= 0
  const regulationOver = expired && s.period >= clock.regulation
  const started = elapsedNow > 0
  const isOvertime = s.period > clock.regulation
  return (
    <div className="space-y-1.5 rounded-xl border border-line p-2" data-testid="period-clock" data-mode="time">
      <div className="flex items-center justify-between gap-2">
        <div>
          <span className="block text-[10px] font-black uppercase text-muted">
            {label}{isOvertime ? ' · overtime' : ''} · {Math.round(clock.duration / 60)} min {format === 'halves' ? 'halves' : 'quarters'} · clock only
          </span>
          <span className={'block text-3xl font-black tabular-nums ' + (expired ? 'text-warn' : '')} data-testid="period-countdown" aria-live="off">
            {formatCountdown(remaining)}
          </span>
        </div>
        <div className="text-right text-[10px] font-bold text-muted">
          <span className="block" data-testid="clock-state">
            {!live ? (status === 'completed' ? 'Stopped · game ended' : 'Starts at Start Game')
              : clock.running ? 'Running' : expired ? 'Clock at 0:00' : started ? 'Paused' : 'Ready'}
          </span>
          <span className="block tabular-nums" data-testid="period-elapsed">{label} played {formatElapsed(elapsedNow)}</span>
        </div>
      </div>
      {live && regulationOver && (
        <p role="status" data-testid="regulation-over" className="rounded-lg bg-warn/10 px-2 py-1 text-xs font-black text-warn">
          {isOvertime ? 'Overtime' : 'Regulation'} over · start overtime or tap End game
        </p>
      )}
      {live && expired && !regulationOver && (
        <p role="status" className="rounded-lg bg-surface px-2 py-1 text-xs font-black">Period over · next period ready</p>
      )}
      {live && canControl && (
        <div className="grid grid-cols-3 gap-1.5">
          {clock.running ? (
            <button type="button" className={btn} onClick={onPause}>Pause clock</button>
          ) : (
            <button type="button" className={btn} onClick={onStart} disabled={expired}>
              {started && !expired ? 'Resume clock' : 'Start clock'}
            </button>
          )}
          <button type="button" className={btn} onClick={onPrevious} disabled={s.period <= 1}>‹ Prev period</button>
          <button type="button" className={btn} onClick={onNext}>
            {s.period >= clock.regulation ? (isOvertime ? 'Next OT ›' : 'Start OT ›') : 'Next period ›'}
          </button>
        </div>
      )}
    </div>
  )
}

