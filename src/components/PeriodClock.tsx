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
  onNext,
  onPrevious,
}: {
  clock: ClockState
  nowMs: number
  status: Game['status']
  format: PeriodFormat
  canControl: boolean
  onNext: () => void
  onPrevious: () => void
}) {
  const s = settle(clock, nowMs)
  const label = clockPeriodLabel(format, s.period)
  const live = status === 'live'
  const elapsedNow = periodElapsed(clock, s.period, nowMs)
  const btn = 'min-h-11 rounded-xl border border-line bg-surface px-3 text-xs font-black disabled:opacity-40'
  // Red + larger only while the clock is actively counting; muted when not started / final, amber when paused.
  const running = live && clock.running
  const paused = live && !clock.running

  if (clock.mode === 'points') {
    return (
      <div className="flex flex-wrap items-center gap-2.5" data-testid="period-clock" data-mode="points" data-running={running ? 'true' : 'false'}>
        <span
          className={'inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 tabular-nums '
            + (running ? 'clock-running text-lg font-bold' : paused ? 'border-warn/40 bg-warn/10 text-base font-bold text-warn' : 'border-line bg-surface text-sm font-semibold text-muted')}
          data-testid="period-elapsed"
        >
          {running
            ? <span aria-hidden className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-current" />
            : <span aria-hidden>⏱</span>}
          <span className="text-[11px] font-bold uppercase tracking-[0.08em] opacity-80">{label}</span>
          <span>{formatElapsed(elapsedNow)}</span>
        </span>
        <span className={'text-[11px] font-semibold ' + (running ? 'clock-running-text' : paused ? 'text-warn' : 'text-muted')} data-testid="clock-state">
          {status === 'completed' ? 'Stopped · game ended' : status === 'scheduled' ? 'Not started · tap Start to begin' : clock.running ? 'Running' : 'Paused'}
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
    <div className={'space-y-2 rounded-xl border p-3 ' + (running && !expired ? 'clock-running-box' : 'border-line')} data-testid="period-clock" data-mode="time" data-running={running ? 'true' : 'false'}>
      <div className="flex items-center justify-between gap-2">
        <div>
          <span className="block text-[10px] font-black uppercase text-muted">
            {label}{isOvertime ? ' · overtime' : ''} · {Math.round(clock.duration / 60)} min {format === 'halves' ? 'halves' : 'quarters'} · clock only
          </span>
          <span className={'mt-1 flex items-center gap-2 text-4xl font-extrabold leading-none tracking-tight tabular-nums '
              + (expired ? 'text-warn' : running ? 'clock-running-text' : paused && started ? 'text-warn' : 'text-muted')} data-testid="period-countdown" aria-live="off">
            {running && !expired && <span aria-hidden className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-current" />}
            {formatCountdown(remaining)}
          </span>
        </div>
        <div className="text-right text-[10px] font-bold text-muted">
          <span className={'block ' + (running && !expired ? 'clock-running-text font-bold' : '')} data-testid="clock-state">
            {!live ? (status === 'completed' ? 'Stopped · game ended' : 'Not started · tap Start to begin')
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
        <div className="grid grid-cols-2 gap-1.5">
          <button type="button" className={btn} onClick={onPrevious} disabled={s.period <= 1}>‹ Prev period</button>
          <button type="button" className={btn} onClick={onNext}>
            {s.period >= clock.regulation ? (isOvertime ? 'Next OT ›' : 'Start OT ›') : 'Next period ›'}
          </button>
        </div>
      )}
    </div>
  )
}

