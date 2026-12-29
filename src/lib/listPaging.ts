import { useCallback, useEffect, useRef, useState } from 'react'
import { liveQuery, type Collection } from 'dexie'

/** Instagram-style batch size for list screens. */
export const LIST_PAGE_SIZE = 10

/** Cursor = last item's ordering key plus its id as a tie-breaker. */
export interface PageCursor {
  key: string
  id: string
}

export interface Page<T, C = PageCursor> {
  items: T[]
  cursor: C | null
  done: boolean
}

/** Newest first: ordering key descending, then id descending. */
export function compareDesc<T extends { id: string }>(keyOf: (t: T) => string, a: T, b: T): number {
  const ka = keyOf(a)
  const kb = keyOf(b)
  if (ka !== kb) return ka < kb ? 1 : -1
  return a.id === b.id ? 0 : a.id < b.id ? 1 : -1
}

export function isAfterCursor<T extends { id: string }>(row: T, keyOf: (t: T) => string, cursor: PageCursor): boolean {
  const k = keyOf(row)
  if (k !== cursor.key) return k < cursor.key
  return row.id < cursor.id
}

/**
 * Read the next `size` rows after `cursor` from an indexed Dexie table, newest first.
 * Range-limits the ordering index to keys at or below the cursor, never loads the full table,
 * and keeps scanning past rows rejected by `include` so filters apply inside the paged set.
 */
export async function readDescPage<T extends { id: string }>(opts: {
  table: { orderBy(index: string): Collection<T, string>; where(index: string): { belowOrEqual(key: string): Collection<T, string> } }
  index: string
  keyOf: (t: T) => string
  cursor: PageCursor | null
  size?: number
  include?: (t: T) => boolean
}): Promise<Page<T>> {
  const size = opts.size ?? LIST_PAGE_SIZE
  const base: Collection<T, string> = opts.cursor
    ? opts.table.where(opts.index).belowOrEqual(opts.cursor.key)
    : opts.table.orderBy(opts.index)
  const items: T[] = []
  let last: PageCursor | null = opts.cursor
  // Collect one extra match to know whether another page exists, and stop scanning there.
  await base.reverse().until(() => items.length > size).each((row) => {
    if (opts.cursor && !isAfterCursor(row, opts.keyOf, opts.cursor)) return
    if (opts.include && !opts.include(row)) return
    items.push(row)
  })
  const page = items.slice(0, size)
  const tail = page[page.length - 1]
  if (tail) last = { key: opts.keyOf(tail), id: tail.id }
  return { items: page, cursor: last, done: items.length <= size }
}

export interface PagedList<T> {
  items: T[]
  /** True until the first local page has been read. */
  loading: boolean
  loadingMore: boolean
  done: boolean
  loadMore: () => void
  sentinelRef: (node: Element | null) => void
}

/**
 * Batch-load a list `pageSize` rows at a time. Every loaded page is re-read through Dexie liveQuery,
 * so inserts, edits and deletes (including synced rows) refresh the visible list without a reload.
 * `resetKey` identifies the active filter set; changing it goes back to the first page.
 */
export function usePagedList<T extends { id: string }, C = PageCursor>(
  loadPage: (cursor: C | null) => Promise<Page<T, C>>,
  resetKey: string,
  pageSize = LIST_PAGE_SIZE,
): PagedList<T> {
  const [pages, setPages] = useState(1)
  const [state, setState] = useState<{ items: T[]; done: boolean; pages: number; key: string } | null>(null)
  const busy = useRef(false)
  const loadRef = useRef(loadPage)
  loadRef.current = loadPage

  useEffect(() => { setPages(1) }, [resetKey])

  useEffect(() => {
    const sub = liveQuery(async () => {
      const items: T[] = []
      let cursor: C | null = null
      let done = false
      for (let p = 0; p < pages; p++) {
        const page = await loadRef.current(cursor)
        items.push(...page.items)
        cursor = page.cursor
        if (page.done || page.items.length < pageSize) { done = true; break }
      }
      return { items, done }
    }).subscribe({
      next: (v) => { setState({ ...v, pages, key: resetKey }); busy.current = false },
      error: () => { busy.current = false },
    })
    return () => sub.unsubscribe()
  }, [pages, resetKey, pageSize])

  const current = state && state.key === resetKey ? state : null
  const done = current?.done ?? false
  const loadingMore = Boolean(current && current.pages < pages)

  const loadMore = useCallback(() => {
    if (busy.current || done || !current) return
    busy.current = true
    setPages((n) => n + 1)
  }, [done, current])

  const observer = useRef<IntersectionObserver | null>(null)
  const loadMoreRef = useRef(loadMore)
  loadMoreRef.current = loadMore
  const sentinelRef = useCallback((node: Element | null) => {
    observer.current?.disconnect()
    observer.current = null
    if (!node || typeof IntersectionObserver === 'undefined') return
    observer.current = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) loadMoreRef.current()
    }, { rootMargin: '300px 0px' })
    observer.current.observe(node)
  }, [])
  useEffect(() => () => observer.current?.disconnect(), [])

  return {
    items: current?.items ?? [],
    loading: !current,
    loadingMore,
    done,
    loadMore,
    sentinelRef,
  }
}

function isAfterAscCursor<T extends { id: string }>(row: T, keyOf: (t: T) => string, cursor: PageCursor): boolean {
  const k = keyOf(row)
  if (k !== cursor.key) return k > cursor.key
  return row.id > cursor.id
}

/**
 * Ascending counterpart of readDescPage: oldest / smallest ordering key first, id ascending as tie-breaker.
 */
export async function readAscPage<T extends { id: string }>(opts: {
  table: { orderBy(index: string): Collection<T, string>; where(index: string): { aboveOrEqual(key: string): Collection<T, string> } }
  index: string
  keyOf: (t: T) => string
  cursor: PageCursor | null
  size?: number
  include?: (t: T) => boolean
}): Promise<Page<T>> {
  const size = opts.size ?? LIST_PAGE_SIZE
  const base: Collection<T, string> = opts.cursor
    ? opts.table.where(opts.index).aboveOrEqual(opts.cursor.key)
    : opts.table.orderBy(opts.index)
  const items: T[] = []
  await base.until(() => items.length > size).each((row) => {
    if (opts.cursor && !isAfterAscCursor(row, opts.keyOf, opts.cursor)) return
    if (opts.include && !opts.include(row)) return
    items.push(row)
  })
  const page = items.slice(0, size)
  const tail = page[page.length - 1]
  return {
    items: page,
    cursor: tail ? { key: opts.keyOf(tail), id: tail.id } : opts.cursor,
    done: items.length <= size,
  }
}

/**
 * Batch rendering for a list that must be computed in full (e.g. rankings).
 * Shows the first `pageSize` rows, then `pageSize` more each time the sentinel nears the bottom.
 * The cursor is an index into the computed list. Changing `resetKey` (filters) goes back to the first page.
 */
export function useBatchedRows<T>(rows: readonly T[], resetKey: string, pageSize = LIST_PAGE_SIZE) {
  const [state, setState] = useState({ key: resetKey, count: pageSize })
  const busy = useRef(false)
  // A new filter set shows its first page immediately, before the stored count is reset.
  if (state.key !== resetKey) {
    setState({ key: resetKey, count: pageSize })
    busy.current = false
  }
  const count = state.key === resetKey ? state.count : pageSize
  useEffect(() => { busy.current = false }, [count, resetKey])

  const visibleCount = Math.min(count, rows.length)
  const done = count >= rows.length
  const doneRef = useRef(done)
  doneRef.current = done

  const loadMore = useCallback(() => {
    if (busy.current || doneRef.current) return
    busy.current = true
    setState((prev) => prev.key === resetKey ? { key: resetKey, count: prev.count + pageSize } : prev)
  }, [pageSize, resetKey])

  const ensureVisible = useCallback((needed: number) => {
    setState((prev) => {
      const current = prev.key === resetKey ? prev.count : pageSize
      const next = Math.ceil(needed / pageSize) * pageSize
      return next > current ? { key: resetKey, count: next } : prev
    })
  }, [pageSize, resetKey])

  const observer = useRef<IntersectionObserver | null>(null)
  const nodeRef = useRef<Element | null>(null)
  const loadMoreRef = useRef(loadMore)
  loadMoreRef.current = loadMore

  const observe = useCallback(() => {
    observer.current?.disconnect()
    observer.current = null
    const node = nodeRef.current
    if (!node || typeof IntersectionObserver === 'undefined') return
    observer.current = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) loadMoreRef.current()
    }, { rootMargin: '300px 0px' })
    observer.current.observe(node)
  }, [])

  const sentinelRef = useCallback((node: Element | null) => {
    nodeRef.current = node
    observe()
  }, [observe])
  useEffect(() => () => observer.current?.disconnect(), [])

  return { visibleCount, done, loadMore, ensureVisible, sentinelRef, cursor: visibleCount }
}
