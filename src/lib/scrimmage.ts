// Scrimmage formats: side size (1v1..5v5) and court layout (half / full court).
// Stored locally on games until migration 0021 is synced; legacy games read as 5v5 full court.
import type { Side } from './types'

export type SideSize = 1 | 2 | 3 | 4 | 5
export type CourtLayout = 'half' | 'full'

export const SIDE_SIZES: readonly SideSize[] = [1, 2, 3, 4, 5]
export const DEFAULT_SIDE_SIZE: SideSize = 5
export const DEFAULT_COURT_LAYOUT: CourtLayout = 'full'

export interface ScrimmageFormatSource {
  side_size?: number | null
  court_layout?: string | null
}

export function gameSideSize(game?: ScrimmageFormatSource | null): SideSize {
  const n = game?.side_size
  return n === 1 || n === 2 || n === 3 || n === 4 || n === 5 ? n : DEFAULT_SIDE_SIZE
}

/** Sensible default court layout for a side size, used until the user picks one explicitly. */
export function defaultCourtLayoutFor(size: SideSize): CourtLayout {
  return size === 5 ? 'full' : 'half'
}

export function gameCourtLayout(game?: ScrimmageFormatSource | null): CourtLayout {
  const c = game?.court_layout
  return c === 'half' || c === 'full' ? c : DEFAULT_COURT_LAYOUT
}

export function formatLabel(size: SideSize): string {
  return size + 'v' + size
}

export function courtLayoutLabel(layout: CourtLayout): string {
  return layout === 'half' ? 'Half-court' : 'Full-court'
}

/** Badge text, e.g. "3v3 · Half-court". */
export function scrimmageBadge(game?: ScrimmageFormatSource | null): string {
  return formatLabel(gameSideSize(game)) + ' · ' + courtLayoutLabel(gameCourtLayout(game))
}

/** True for legacy/default games (5v5 full court), where no badge is needed. */
export function isDefaultScrimmage(game?: ScrimmageFormatSource | null): boolean {
  return gameSideSize(game) === 5 && gameCourtLayout(game) === 'full'
}

/**
 * Starter validation for the chosen side size.
 * 5v5 keeps the existing behaviour (no minimum). Smaller formats need at least
 * side-size players on each side so every on-court spot can be filled.
 */
export function validateSideRoster(
  players: readonly { side: Side }[],
  size: SideSize,
): string | null {
  if (size >= 5) return null
  // No players yet: allowed, players can be added on court in Quick-Log (same as 5v5).
  if (players.length === 0) return null
  const home = players.filter((p) => p.side === 'home').length
  const away = players.filter((p) => p.side === 'away').length
  if (home >= size && away >= size) return null
  const label = formatLabel(size)
  return label + ' needs at least ' + size + (size === 1 ? ' player' : ' players') + ' on each side (now ' + home + ' vs ' + away + ').'
}

export const LOCAL_ONLY_SCRIMMAGE_KEYS = ['side_size', 'court_layout'] as const

/** Keep this device's scrimmage format when the cloud row does not carry the columns yet. */
export function preserveLocalScrimmage<T extends object>(incoming: T, local: object | null | undefined): T {
  if (!local) return incoming
  const out = { ...incoming } as Record<string, unknown>
  const prev = local as Record<string, unknown>
  for (const key of LOCAL_ONLY_SCRIMMAGE_KEYS) {
    if (out[key] == null && prev[key] !== undefined) out[key] = prev[key]
  }
  return out as T
}
