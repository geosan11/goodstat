import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getLocalUserId } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { BackButton } from '../components/BackButton'
import { ListLoadMore } from '../components/ListLoadMore'
import { HighlightCard } from '../components/HighlightCard'
import { HighlightCommentsSheet } from '../components/HighlightCommentsSheet'
import { AddHighlightModal } from '../components/AddHighlightModal'
import { LIST_PAGE_SIZE, usePagedList, type PageCursor } from '../lib/listPaging'
import {
  fetchHighlightsPageRemote,
  fetchSingleHighlightRemote,
  loadHighlightsPageLocal,
} from '../lib/highlights'
import type { Game, Highlight, Profile } from '../lib/types'

export function HighlightsPage() {
  const { highlightId } = useParams<{ highlightId?: string }>()
  const [searchParams, setSearchParams] = useSearchParams()
  const { user } = useAuth()
  const [uid, setUid] = useState<string | null>(null)
  const [addOpen, setAddOpen] = useState(() => searchParams.get('add') === '1')
  const [activeCommentTarget, setActiveCommentTarget] = useState<Highlight | null>(null)
  const [remoteNotice, setRemoteNotice] = useState<string | null>(null)
  const [remoteMissing, setRemoteMissing] = useState(false)
  const [initialSynced, setInitialSynced] = useState(false)

  useEffect(() => {
    let alive = true
    void getLocalUserId(user?.id ?? null).then((id) => { if (alive) setUid(id) })
    return () => { alive = false }
  }, [user?.id])

  useEffect(() => {
    if (searchParams.get('add') === '1') {
      setAddOpen(true)
      const next = new URLSearchParams(searchParams)
      next.delete('add')
      setSearchParams(next, { replace: true })
    }
  }, [searchParams, setSearchParams])

  // Background remote refresh into Dexie cache (isolated from general sync; never blocks or throws).
  useEffect(() => {
    let alive = true
    setRemoteNotice(null)
    setRemoteMissing(false)
    const run = highlightId
      ? fetchSingleHighlightRemote(highlightId)
      : fetchHighlightsPageRemote(null, LIST_PAGE_SIZE)
    void run.then((res) => {
      if (!alive) return
      setInitialSynced(true)
      if (!res.ok) {
        if (res.missingRemote) {
          setRemoteMissing(true)
          setRemoteNotice(res.error ?? null)
        } else if (res.error && res.error !== 'Offline preview mode.' && res.error !== 'Supabase not configured.') {
          setRemoteNotice(res.error)
        }
      }
    })
    return () => { alive = false }
  }, [highlightId])

  const loadPage = useCallback(async (cursor: PageCursor | null) => {
    if (cursor) {
      // Pull next remote batch into Dexie before reading the local page when online.
      await fetchHighlightsPageRemote(cursor, LIST_PAGE_SIZE)
    }
    return loadHighlightsPageLocal(cursor, LIST_PAGE_SIZE)
  }, [])

  const paged = usePagedList<Highlight>(loadPage, 'highlights-feed')

  const singleHighlight = useLiveQuery(
    () => (highlightId ? db.highlights.get(highlightId) : undefined),
    [highlightId],
  )

  const visibleHighlights = useMemo(
    () => (highlightId ? (singleHighlight ? [singleHighlight] : []) : paged.items),
    [highlightId, singleHighlight, paged.items],
  )

  const authorIdsKey = visibleHighlights.map((h) => h.user_id).sort().join('|')
  const gameIdsKey = visibleHighlights.map((h) => h.game_id).filter(Boolean).sort().join('|')

  const authors = useLiveQuery(
    async () => {
      const ids = authorIdsKey ? [...new Set(authorIdsKey.split('|'))] : []
      if (ids.length === 0) return []
      const rows = await db.profiles.bulkGet(ids)
      return rows.filter((p): p is NonNullable<typeof p> => Boolean(p))
    },
    [authorIdsKey],
    [],
  )

  const linkedGames = useLiveQuery(
    async () => {
      const ids = gameIdsKey ? [...new Set(gameIdsKey.split('|'))] : []
      if (ids.length === 0) return []
      const rows = await db.games.bulkGet(ids)
      return rows.filter((g): g is NonNullable<typeof g> => Boolean(g))
    },
    [gameIdsKey],
    [],
  )

  const profilesById = useMemo(
    () => new Map<string, Profile>(authors.map((p) => [p.id, p])),
    [authors],
  )
  const gamesById = useMemo(
    () => new Map<string, Game>(linkedGames.map((g) => [g.id, g])),
    [linkedGames],
  )

  const currentUserId = user?.id ?? uid

  return (
    <section className="space-y-3.5 pb-28" data-testid="highlights-page">
      <div className="flex items-center justify-between gap-2">
        <BackButton to={highlightId ? '/highlights' : '/'} label={highlightId ? 'All Highlights' : 'Back'} />
        <button
          type="button"
          onClick={() => setAddOpen(true)}
          data-testid="add-highlight-btn"
          className="btn-brand min-h-11 px-4 text-xs font-bold"
        >
          + Add Highlight
        </button>
      </div>

      <div>
        <h1 className="page-title">{highlightId ? 'Highlight' : 'Highlights'}</h1>
        <p className="mt-0.5 text-xs text-muted">15-second game clips from the court.</p>
      </div>

      {remoteNotice && (
        <div
          role="status"
          data-testid={remoteMissing ? 'highlights-unavailable-notice' : 'highlights-notice'}
          className="card text-xs text-muted"
        >
          {remoteNotice}
        </div>
      )}

      {highlightId ? (
        singleHighlight ? (
          <HighlightCard
            highlight={singleHighlight}
            author={profilesById.get(singleHighlight.user_id)}
            linkedGame={singleHighlight.game_id ? gamesById.get(singleHighlight.game_id) : null}
            currentUserId={currentUserId}
            onOpenComments={setActiveCommentTarget}
          />
        ) : initialSynced ? (
          <div className="card space-y-2 py-8 text-center" data-testid="highlight-not-found">
            <p className="text-sm font-bold text-fg">Highlight not found</p>
            <p className="text-xs text-muted">It may have been removed or is not available yet.</p>
            <Link to="/highlights" className="btn-ghost mt-2 inline-flex min-h-11 items-center px-4 text-xs font-bold">
              Browse Highlights
            </Link>
          </div>
        ) : null
      ) : paged.loading ? null : visibleHighlights.length === 0 ? (
        <div className="card space-y-2 py-8 text-center" data-testid="highlights-empty">
          <p className="text-sm font-bold text-fg">No highlights yet</p>
          <p className="text-xs text-muted">Drop a 15-second clip from your latest run.</p>
        </div>
      ) : (
        <>
          <div className="space-y-3.5" data-testid="highlights-list">
            {visibleHighlights.map((h) => (
              <HighlightCard
                key={h.id}
                highlight={h}
                author={profilesById.get(h.user_id)}
                linkedGame={h.game_id ? gamesById.get(h.game_id) : null}
                currentUserId={currentUserId}
                onOpenComments={setActiveCommentTarget}
              />
            ))}
          </div>
          <ListLoadMore
            sentinelRef={paged.sentinelRef}
            loadingMore={paged.loadingMore}
            done={paged.done}
            testId="highlights-load-more"
          />
        </>
      )}

      <AddHighlightModal
        open={addOpen}
        userId={currentUserId}
        onClose={() => setAddOpen(false)}
      />

      <HighlightCommentsSheet
        highlight={activeCommentTarget}
        currentUserId={currentUserId}
        profilesById={profilesById}
        onClose={() => setActiveCommentTarget(null)}
      />
    </section>
  )
}
