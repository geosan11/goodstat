// Global non-blocking celebration popup notification queue (rank-ups + achievement unlocks).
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

export type CelebrationItem = RankUpCelebration | AchievementCelebration

export type CelebrationInput =
  | Omit<RankUpCelebration, 'id' | 'dedupeKey'> & { dedupeKey?: string }
  | Omit<AchievementCelebration, 'id' | 'dedupeKey'> & { dedupeKey?: string }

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

export function enqueueCelebration(input: CelebrationInput): CelebrationItem | null {
  const dedupeKey =
    input.dedupeKey ??
    (input.kind === 'achievement'
      ? 'ach:' + input.achievementId
      : 'rank:' + input.boardLabel + ':' + input.fromRank + '->' + input.toRank)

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
