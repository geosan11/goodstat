// Global non-blocking celebration popup notification queue (rank-ups + achievement unlocks).
// Follows UI rule: show one pop-up at a time; combine several unlocks into one summary.
import type { AchievementIconName, AchievementTier } from './achievements'

export interface RankUpCelebration {
  id: string
  dedupeKey: string
  kind: 'rank_up'
  title: string
  subtitle: string
  boardLabel: string
  fromRank: number
  toRank: number
  delta: number
  isFirst: boolean
  actionTo?: string
  actionLabel?: string
}

export interface AchievementCelebration {
  id: string
  dedupeKey: string
  kind: 'achievement'
  achievementId: string
  tier: AchievementTier
  icon: AchievementIconName
  title: string
  description: string
  actionTo?: string
  actionLabel?: string
}

export interface SummaryCelebration {
  id: string
  dedupeKey: string
  kind: 'summary'
  title: string
  subtitle: string
  highlights: string[]
  rankUpCount: number
  achievementCount: number
  totalCount: number
  actionTo?: string
  actionLabel?: string
}

export type CelebrationItem = RankUpCelebration | AchievementCelebration | SummaryCelebration

export type CelebrationInput =
  | (Omit<RankUpCelebration, 'id' | 'dedupeKey'> & { dedupeKey?: string })
  | (Omit<AchievementCelebration, 'id' | 'dedupeKey'> & { dedupeKey?: string })
  | (Omit<SummaryCelebration, 'id' | 'dedupeKey'> & { dedupeKey?: string })

export interface CelebrationState {
  current: CelebrationItem | null
  queue: CelebrationItem[]
}

type Listener = (state: CelebrationState) => void

let seq = 0
let items: CelebrationItem[] = []
const listeners = new Set<Listener>()

function snapshot(): CelebrationState {
  return {
    current: items[0] ?? null,
    queue: items.slice(1),
  }
}

function notify() {
  const s = snapshot()
  for (const fn of listeners) fn(s)
}

function computeDedupeKey(input: CelebrationInput): string {
  if (input.dedupeKey) return input.dedupeKey
  if (input.kind === 'achievement') return 'ach:' + input.achievementId
  if (input.kind === 'rank_up') return 'rank:' + input.boardLabel + ':' + input.fromRank + '->' + input.toRank
  return 'summary:' + input.highlights.join('|')
}

export function enqueueCelebration(input: CelebrationInput): CelebrationItem | null {
  const dedupeKey = computeDedupeKey(input)

  if (items.some((x) => x.dedupeKey === dedupeKey)) {
    return null
  }

  seq += 1
  const item = {
    ...input,
    id: 'cel-' + seq,
    dedupeKey,
  } as CelebrationItem

  items = [...items, item]
  notify()
  return item
}

/**
 * Enqueue a batch of simultaneous unlocks (rank-ups and/or achievements).
 * If 1 item is passed, enqueues it directly.
 * If 2+ unique items are passed, combines them into ONE summary popup so the user is never spammed.
 */
export function enqueueCelebrationBatch(inputs: CelebrationInput[]): CelebrationItem | null {
  const unique: CelebrationInput[] = []
  const seenKeys = new Set<string>(items.map((x) => x.dedupeKey))
  for (const inp of inputs) {
    const key = computeDedupeKey(inp)
    if (seenKeys.has(key)) continue
    seenKeys.add(key)
    unique.push({ ...inp, dedupeKey: key })
  }
  if (unique.length === 0) return null
  if (unique.length === 1) return enqueueCelebration(unique[0]!)

  const rankUps = unique.filter((u): u is Omit<RankUpCelebration, 'id' | 'dedupeKey'> & { dedupeKey?: string } => u.kind === 'rank_up')
  const achievements = unique.filter((u): u is Omit<AchievementCelebration, 'id' | 'dedupeKey'> & { dedupeKey?: string } => u.kind === 'achievement')

  const highlights: string[] = []
  for (const r of rankUps) {
    highlights.push(`${r.boardLabel}: #${r.fromRank} → #${r.toRank} (▲ +${r.delta})`)
  }
  for (const a of achievements) {
    highlights.push(a.title)
  }

  let title = `${unique.length} new milestones unlocked!`
  if (rankUps.length > 0 && achievements.length === 0) {
    title = `Moved up on ${rankUps.length} leaderboards!`
  } else if (achievements.length > 0 && rankUps.length === 0) {
    title = `${achievements.length} achievements unlocked!`
  }

  const parts: string[] = []
  if (rankUps.length > 0) parts.push(`${rankUps.length} rank-${rankUps.length === 1 ? 'up' : 'ups'}`)
  if (achievements.length > 0) parts.push(`${achievements.length} ${achievements.length === 1 ? 'badge' : 'badges'}`)

  const actionTo = achievements.length > 0 ? '/players?pane=stats#achievements' : '/standings'
  const actionLabel = achievements.length > 0 ? 'View Badges' : 'View Standings'

  return enqueueCelebration({
    kind: 'summary',
    dedupeKey: 'summary:' + unique.map((u) => computeDedupeKey(u)).sort().join(','),
    title,
    subtitle: parts.join(' · '),
    highlights: highlights.slice(0, 4),
    rankUpCount: rankUps.length,
    achievementCount: achievements.length,
    totalCount: unique.length,
    actionTo,
    actionLabel,
  })
}

export function dismissCelebration(id?: string): void {
  if (items.length === 0) return
  if (!id) {
    items = items.slice(1)
  } else {
    items = items.filter((x) => x.id !== id)
  }
  notify()
}

export function clearCelebrations(): void {
  if (items.length === 0) return
  items = []
  notify()
}

export function getCelebrationState(): CelebrationState {
  return snapshot()
}

export function subscribeCelebrations(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
