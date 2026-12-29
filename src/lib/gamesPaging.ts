import { db } from '../db/dexie'
import type { Game } from './types'
import { compareDesc, isAfterCursor, LIST_PAGE_SIZE, readDescPage, type Page, type PageCursor } from './listPaging'

/**
 * Home games list order: live games first (newest played_at first), then every other game
 * newest played_at first, with id descending as the tie-breaker.
 */
export interface GamesCursor {
  phase: 'live' | 'rest'
  at: PageCursor | null
}

const playedAt = (g: Game) => g.played_at ?? ''

export async function loadHomeGamesPage(
  cursor: GamesCursor | null,
  size = LIST_PAGE_SIZE,
): Promise<Page<Game, GamesCursor>> {
  const items: Game[] = []
  let phase: 'live' | 'rest' = cursor?.phase ?? 'live'
  let liveDone = false

  if (phase === 'live') {
    // Live games are a small subset read through the status index.
    const live = (await db.games.where('status').equals('live').toArray())
      .filter((g) => !cursor?.at || isAfterCursor(g, playedAt, cursor.at))
      .sort((a, b) => compareDesc(playedAt, a, b))
    items.push(...live.slice(0, size + 1))
    if (items.length > size) {
      const page = items.slice(0, size)
      const tail = page[page.length - 1]
      return { items: page, cursor: { phase: 'live', at: { key: playedAt(tail), id: tail.id } }, done: false }
    }
    liveDone = true
    phase = 'rest'
  }

  const restCursor = !liveDone && cursor?.phase === 'rest' ? cursor.at : null
  if (items.length >= size) {
    // Exactly `size` live games: another page exists only if a non-live game follows.
    const peek = await readDescPage<Game>({
      table: db.games as unknown as Parameters<typeof readDescPage<Game>>[0]['table'],
      index: 'played_at', keyOf: playedAt, cursor: null, size: 1,
      include: (g) => g.status !== 'live',
    })
    const tail = items[items.length - 1]
    return {
      items,
      cursor: { phase: 'live', at: { key: playedAt(tail), id: tail.id } },
      done: peek.items.length === 0,
    }
  }
  const rest = await readDescPage<Game>({
    table: db.games as unknown as Parameters<typeof readDescPage<Game>>[0]["table"],
    index: 'played_at',
    keyOf: playedAt,
    cursor: restCursor,
    size: size - items.length,
    include: (g) => g.status !== 'live',
  })
  items.push(...rest.items)
  const tail = rest.items[rest.items.length - 1]
  const next: GamesCursor = tail
    ? { phase: 'rest', at: { key: playedAt(tail), id: tail.id } }
    : { phase: 'rest', at: restCursor }
  return { items, cursor: next, done: rest.done }
}
