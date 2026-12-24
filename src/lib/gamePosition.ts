/**
 * Game-day position (1–5) a player is playing that day.
 * Stored in the existing game_players.jersey_number field, so Dexie/Postgres sync needs no migration.
 *   1 = PG, 2 = SG, 3 = SF, 4 = PF, 5 = C
 */
export const GAME_POSITIONS: { value: number; short: string; label: string }[] = [
  { value: 1, short: 'PG', label: '1 · PG' },
  { value: 2, short: 'SG', label: '2 · SG' },
  { value: 3, short: 'SF', label: '3 · SF' },
  { value: 4, short: 'PF', label: '4 · PF' },
  { value: 5, short: 'C', label: '5 · C' },
]

/** Returns the position 1–5 if the stored value is a valid game-day position, else null. */
export function gamePosition(n: number | null | undefined): number | null {
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 5 ? n : null
}

/** Compact display label, e.g. "P5". Null when no position is set. */
export function positionPill(n: number | null | undefined): string | null {
  const p = gamePosition(n)
  return p === null ? null : 'P' + p
}
