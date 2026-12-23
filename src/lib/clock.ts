import type { Game, PeriodMode } from './types'
import { periodCount, normalizePeriodFormat } from './periods'

/**
 * Period clock (both period modes).
 *
 * Every period records how long it actually took (period_elapsed_seconds), in
 * points mode and in time mode. The running segment is never ticked into the
 * database: the row stores the accumulated seconds per period plus, while the
 * clock runs, the anchor time it started running from. Live values are derived
 * from Date.now(), so reloads, background tabs and offline play stay accurate
 * and no per-second writes hit Dexie or the sync queue.
 */

export const DEFAULT_PERIOD_MODE: PeriodMode = 'points'
export const DEFAULT_PERIOD_MINUTES = 10
export const PERIOD_MINUTE_PRESETS: readonly number[] = [8, 10, 12, 15]
export const MIN_PERIOD_MINUTES = 1
export const MAX_PERIOD_MINUTES = 60
/** Overtime periods allowed beyond regulation (keeps period_number within the DB check). */
export const MAX_PERIOD_NUMBER = 12

export function normalizePeriodMode(value: unknown): PeriodMode {
  return value === 'time' ? 'time' : 'points'
}

export function normalizePeriodDuration(value: unknown): number {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_PERIOD_MINUTES * 60
  return Math.min(MAX_PERIOD_MINUTES * 60, Math.max(MIN_PERIOD_MINUTES * 60, n))
}

export interface ClockFields {
  status?: Game['status']
  period_format?: Game['period_format']
  period_mode?: PeriodMode | string | null
  period_duration_seconds?: number | null
  period_elapsed_seconds?: unknown
  clock_period?: number | null
  clock_running?: boolean | null
  clock_anchor_at?: string | null
}

export interface ClockState {
  mode: PeriodMode
  /** Configured length of one period (time mode). */
  duration: number
  regulation: number
  /** Settled seconds per period (index 0 = period 1), excluding the running segment. */
  elapsed: number[]
  /** Period the running/paused clock is attributing time to. */
  period: number
  running: boolean
  anchorMs: number | null
}

/** Fields written back to the game row. */
export interface ClockPatch {
  period_elapsed_seconds: number[]
  clock_period: number
  clock_running: boolean
  clock_anchor_at: string | null
}

export function readClock(g: ClockFields): ClockState {
  const mode = normalizePeriodMode(g.period_mode)
  const regulation = periodCount(normalizePeriodFormat(g.period_format))
  const raw = Array.isArray(g.period_elapsed_seconds) ? g.period_elapsed_seconds : []
  const elapsed = raw.map((v) => {
    const n = Number(v)
    return Number.isFinite(n) && n > 0 ? n : 0
  })
  const p = Math.round(Number(g.clock_period ?? 1))
  const period = Number.isFinite(p) ? Math.min(MAX_PERIOD_NUMBER, Math.max(1, p)) : 1
  while (elapsed.length < Math.max(regulation, period)) elapsed.push(0)
  const anchor = g.clock_anchor_at ? Date.parse(g.clock_anchor_at) : NaN
  const running = Boolean(g.clock_running) && Number.isFinite(anchor) && g.status !== 'completed' && g.status !== 'scheduled'
  return { mode, duration: normalizePeriodDuration(g.period_duration_seconds), regulation, elapsed, period, running, anchorMs: running ? anchor : null }
}

export function toPatch(c: ClockState): ClockPatch {
  return {
    period_elapsed_seconds: c.elapsed.map((s) => Math.round(s * 10) / 10),
    clock_period: c.period,
    clock_running: c.running,
    clock_anchor_at: c.running && c.anchorMs !== null ? new Date(c.anchorMs).toISOString() : null,
  }
}

const clone = (c: ClockState): ClockState => ({ ...c, elapsed: [...c.elapsed] })

function ensure(c: ClockState, period: number) {
  while (c.elapsed.length < period) c.elapsed.push(0)
}

/** Folds the running segment into the settled seconds (anchor moves to now). */
export function settle(c: ClockState, nowMs: number): ClockState {
  const n = clone(c)
  if (n.running && n.anchorMs !== null) {
    const delta = Math.max(0, (nowMs - n.anchorMs) / 1000)
    if (n.mode === 'time') {
      // Split the segment across period boundaries; stop at the end of regulation / OT.
      let remaining = delta
      let cursor = n.anchorMs
      for (;;) {
        ensure(n, n.period)
        const left = Math.max(0, n.duration - n.elapsed[n.period - 1])
        if (remaining < left) {
          n.elapsed[n.period - 1] += remaining
          n.anchorMs = nowMs
          break
        }
        n.elapsed[n.period - 1] = n.duration
        remaining -= left
        cursor += left * 1000
        const lastOfStint = n.period >= n.regulation
        if (lastOfStint || n.period >= MAX_PERIOD_NUMBER) {
          n.running = false
          n.anchorMs = null
          break
        }
        n.period += 1
        ensure(n, n.period)
        if (remaining <= 0) {
          n.anchorMs = cursor
          break
        }
      }
    } else {
      ensure(n, n.period)
      n.elapsed[n.period - 1] += delta
      n.anchorMs = nowMs
    }
  }
  return n
}

/** Seconds recorded for a period so far, including the live running segment. */
export function periodElapsed(c: ClockState, period: number, nowMs: number): number {
  return settle(c, nowMs).elapsed[period - 1] ?? 0
}

/** All recorded period durations (live), length >= regulation. */
export function allPeriodElapsed(c: ClockState, nowMs: number): number[] {
  return settle(c, nowMs).elapsed
}

/** Period the clock is currently on (time mode advances by the clock). */
export function clockPeriod(c: ClockState, nowMs: number): number {
  return settle(c, nowMs).period
}

/** Time mode: seconds left in the current period. */
export function remainingSeconds(c: ClockState, nowMs: number): number {
  const s = settle(c, nowMs)
  return Math.max(0, s.duration - (s.elapsed[s.period - 1] ?? 0))
}

/** Time mode: the current period's clock has run out (regulation / OT ended, or period over). */
export function periodExpired(c: ClockState, nowMs: number): boolean {
  return c.mode === 'time' && remainingSeconds(c, nowMs) <= 0
}

export function startClock(c: ClockState, nowMs: number): ClockState {
  const n = settle(c, nowMs)
  if (n.running) return n
  if (n.mode === 'time' && (n.elapsed[n.period - 1] ?? 0) >= n.duration) return n // expired: use Next period / OT
  n.running = true
  n.anchorMs = nowMs
  return n
}

export function pauseClock(c: ClockState, nowMs: number): ClockState {
  const n = settle(c, nowMs)
  n.running = false
  n.anchorMs = null
  return n
}

/** Moves the clock to another period, keeping it running if it was running. */
export function moveClockToPeriod(c: ClockState, period: number, nowMs: number): ClockState {
  const n = settle(c, nowMs)
  const target = Math.min(MAX_PERIOD_NUMBER, Math.max(1, period))
  if (target === n.period) return n
  n.period = target
  ensure(n, target)
  if (n.running) n.anchorMs = nowMs
  return n
}

/**
 * Manual Next period (time mode). From an unfinished period the clock keeps its
 * state; leaving an expired final period starts overtime paused at full time.
 */
export function nextTimePeriod(c: ClockState, nowMs: number): ClockState {
  const s = settle(c, nowMs)
  if (s.period >= MAX_PERIOD_NUMBER) return s
  const wasExpired = (s.elapsed[s.period - 1] ?? 0) >= s.duration
  const n = moveClockToPeriod(s, s.period + 1, nowMs)
  if (wasExpired && s.period >= s.regulation) {
    n.running = false
    n.anchorMs = null
  }
  return n
}

export function previousTimePeriod(c: ClockState, nowMs: number): ClockState {
  const s = settle(c, nowMs)
  if (s.period <= 1) return s
  return moveClockToPeriod(s, s.period - 1, nowMs)
}

/** Human elapsed time, e.g. "14m 22s", "0m 45s", "1h 02m 03s". */
export function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds + 1e-6))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  if (h > 0) return h + 'h ' + String(m).padStart(2, '0') + 'm ' + String(r).padStart(2, '0') + 's'
  return m + 'm ' + String(r).padStart(2, '0') + 's'
}

/** Countdown display, e.g. "10:00", "9:59". */
export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds - 1e-6))
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
}

/** Period label incl. overtime: Q1..Q4, OT1..; H1, H2, OT1.. */
export function clockPeriodLabel(format: Game['period_format'], period: number): string {
  const f = normalizePeriodFormat(format)
  const reg = periodCount(f)
  if (period <= reg) return (f === 'halves' ? 'H' : 'Q') + period
  return 'OT' + (period - reg)
}
