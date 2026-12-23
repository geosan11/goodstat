import type { GamePlayer, Side } from './types'

/** Starters per side before extras go to the bench. */
export const STARTERS_PER_SIDE = 5
export const MAX_NAME_LENGTH = 40

/**
 * Parses typed player names: comma-separated, one per line, or semicolon-separated.
 * Trims, drops empties, and de-duplicates case-insensitively (keeps first spelling).
 */
export function parsePlayerNames(text: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of text.split(/[,\n;]+/)) {
    const name = raw.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME_LENGTH)
    if (!name) continue
    const key = name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(name)
  }
  return out
}

export interface RosterEntry {
  guest_name: string
  side: Side
  on_court: boolean
}

/** First STARTERS_PER_SIDE names per side start on court; the rest go to the bench. */
export function buildRoster(homeText: string, awayText: string, starters = STARTERS_PER_SIDE): RosterEntry[] {
  const side = (text: string, s: Side): RosterEntry[] =>
    parsePlayerNames(text).map((guest_name, i) => ({ guest_name, side: s, on_court: i < starters }))
  return [...side(homeText, 'home'), ...side(awayText, 'away')]
}

export function isOnCourt(p: Pick<GamePlayer, 'on_court'>): boolean {
  return p.on_court !== false
}

export function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}
