import { useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/dexie'
import { SheetModal } from './SheetModal'
import { PlayerAvatar } from './PlayerAvatar'
import {
  addHighlightComment,
  deleteHighlightComment,
  HIGHLIGHT_COMMENT_MAX,
  validateHighlightComment,
} from '../lib/highlights'
import type { Highlight, Profile } from '../lib/types'

function formatRelative(iso: string): string {
  const diffSec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (diffSec < 60) return 'just now'
  if (diffSec < 3600) return Math.floor(diffSec / 60) + 'm'
  if (diffSec < 86400) return Math.floor(diffSec / 3600) + 'h'
  return Math.floor(diffSec / 86400) + 'd'
}

export function HighlightCommentsSheet({
  highlight,
  currentUserId,
  profilesById,
  onClose,
}: {
  highlight: Highlight | null
  currentUserId: string | null
  profilesById: Map<string, Profile>
  onClose: () => void
}) {
  const [body, setBody] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const comments = useLiveQuery(
    async () => {
      if (!highlight) return []
      const rows = await db.highlight_comments.where('highlight_id').equals(highlight.id).toArray()
      return rows.sort((a, b) => a.created_at.localeCompare(b.created_at))
    },
    [highlight?.id],
    [],
  )

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!highlight) return
    if (!currentUserId) {
      setErr('Sign in to comment.')
      return
    }
    const invalid = validateHighlightComment(body)
    if (invalid) {
      setErr(invalid)
      return
    }
    setErr(null)
    setSubmitting(true)
    try {
      const res = await addHighlightComment(highlight.id, currentUserId, body)
      if (res.error) setErr(res.error)
      else setBody('')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDelete(commentId: string) {
    if (!currentUserId) return
    setErr(null)
    const res = await deleteHighlightComment(commentId, currentUserId)
    if (res.error) setErr(res.error)
  }

  return (
    <SheetModal
      open={Boolean(highlight)}
      onClose={() => { setErr(null); onClose() }}
      ariaLabel="Highlight comments"
      testId="highlight-comments-sheet"
      panelClassName="flex max-h-[82vh] w-full max-w-md flex-col rounded-t-3xl bg-bg shadow-2xl sm:rounded-3xl"
    >
      <div className="flex items-center justify-between px-4 pb-2 pt-4">
        <h2 className="type-section">Comments ({comments.length})</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close comments"
          className="flex h-11 w-11 items-center justify-center rounded-full text-muted hover:bg-surface-2 hover:text-fg"
        >
          ✕
        </button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-2" data-testid="highlight-comments-list">
        {comments.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted">No comments yet. Be the first to react.</p>
        ) : (
          comments.map((c) => {
            const p = profilesById.get(c.user_id)
            const name = p?.display_name?.trim() || (p?.handle ? '@' + p.handle : 'Hooper')
            const isOwn = Boolean(currentUserId && c.user_id === currentUserId)
            return (
              <div key={c.id} className="flex items-start gap-2.5" data-testid="highlight-comment-row">
                <PlayerAvatar name={name} avatarUrl={p?.avatar_url} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="truncate text-xs font-bold text-fg">
                      {name} <span className="font-normal text-muted">· {formatRelative(c.created_at)}</span>
                    </p>
                    {isOwn && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(c.id)}
                        data-testid={'delete-comment-' + c.id}
                        aria-label="Delete comment"
                        className="min-h-11 shrink-0 px-2 text-[11px] font-semibold text-muted hover:text-danger"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-snug text-fg">{c.body}</p>
                </div>
              </div>
            )
          })
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-2 px-4 pb-5 pt-2" noValidate>
        {err && <p role="alert" data-testid="comment-error" className="text-xs font-semibold text-danger">{err}</p>}
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <input
              type="text"
              className="input min-h-11 w-full text-sm"
              placeholder="Add a comment…"
              aria-label="Write a comment"
              value={body}
              onChange={(e) => { setBody(e.target.value); if (err) setErr(null) }}
              data-testid="highlight-comment-input"
            />
            {body.length > 0 && (
              <p className={'mt-1 text-right text-[10px] tabular-nums ' + (body.length > HIGHLIGHT_COMMENT_MAX ? 'font-bold text-danger' : 'text-muted')}>
                {body.length}/{HIGHLIGHT_COMMENT_MAX}
              </p>
            )}
          </div>
          <button
            type="submit"
            disabled={submitting}
            data-testid="highlight-comment-submit"
            className="btn-brand min-h-11 shrink-0 px-4 text-xs font-bold"
          >
            {submitting ? 'Posting…' : 'Post'}
          </button>
        </div>
      </form>
    </SheetModal>
  )
}
