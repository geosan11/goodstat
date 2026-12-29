/**
 * Highlights (15s max video clips) — validation, Supabase Storage upload,
 * remote queries with Dexie local caching, optimistic likes & comments, and share.
 *
 * Isolated from the general sync queue so a missing remote table/bucket (e.g. before
 * migration 0022 is applied) never breaks game, event, or profile sync.
 */
import { db, highlightLikeKey, newId, nowIso } from '../db/dexie'
import { LIST_PAGE_SIZE, readDescPage, type Page, type PageCursor } from './listPaging'
import { readVideoDuration, formatFeedVideoDuration, roundVideoDuration } from './feedVideo'
import { getSupabase, isSupabaseConfigured } from './supabase'
import type { Highlight, HighlightComment, HighlightLike, HighlightShare } from './types'

export const HIGHLIGHTS_BUCKET = 'highlights'
export const HIGHLIGHT_MAX_SECONDS = 15
export const HIGHLIGHT_MAX_BYTES = 12 * 1024 * 1024 // 12 MB (12,582,912 bytes)
export const HIGHLIGHT_CAPTION_MAX = 300
export const HIGHLIGHT_COMMENT_MIN = 1
export const HIGHLIGHT_COMMENT_MAX = 500
export const HIGHLIGHT_ALLOWED_MIMES: readonly string[] = ['video/mp4', 'video/quicktime', 'video/webm']
export const HIGHLIGHT_ACCEPT = 'video/mp4,video/quicktime,video/webm,video/*'

export const HIGHLIGHT_UNAVAILABLE_MSG =
  'Highlights cloud storage is not enabled yet. Once the highlights migration is applied, clips will appear here.'

export function formatHighlightDuration(sec: number): string {
  return formatFeedVideoDuration(sec)
}

export function isVideoFile(file: { type?: string; name?: string }): boolean {
  const mime = (file.type ?? '').toLowerCase()
  if (mime.startsWith('video/')) return true
  if (!mime && file.name && /\.(mp4|mov|webm|m4v)$/i.test(file.name)) return true
  return false
}

export function validateHighlightFile(file: { type?: string; size: number; name?: string }): string | null {
  if (!isVideoFile(file)) {
    return 'Select a video file (MP4, MOV, or WebM).'
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return 'That video file is empty.'
  }
  if (file.size > HIGHLIGHT_MAX_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1)
    return 'Highlights must be 12 MB or smaller (yours is ' + mb + ' MB).'
  }
  return null
}

export function validateHighlightDuration(duration: number): string | null {
  if (!Number.isFinite(duration) || duration <= 0) {
    return 'Could not read this video’s length. Try another clip.'
  }
  if (duration > HIGHLIGHT_MAX_SECONDS) {
    const shown = Math.round(duration * 10) / 10
    return 'Highlights must be 15 seconds or shorter (yours is ' + shown + 's). Trim it and try again.'
  }
  return null
}

export function validateHighlightComment(body: string): string | null {
  const trimmed = body.trim()
  if (trimmed.length < HIGHLIGHT_COMMENT_MIN) return 'Write a comment first.'
  if (body.length > HIGHLIGHT_COMMENT_MAX) {
    return 'Comments must be ' + HIGHLIGHT_COMMENT_MAX + ' characters or fewer.'
  }
  return null
}

export async function readHighlightDuration(file: Blob): Promise<number> {
  return readVideoDuration(file)
}

export function extensionForVideo(file: { type?: string; name?: string }): string {
  const mime = (file.type ?? '').toLowerCase()
  if (mime === 'video/quicktime') return 'mov'
  if (mime === 'video/webm') return 'webm'
  if (mime === 'video/mp4') return 'mp4'
  const match = file.name?.match(/\.(mp4|mov|webm)$/i)
  return match ? match[1]!.toLowerCase() : 'mp4'
}

export function contentTypeForVideo(file: { type?: string; name?: string }): string {
  const mime = (file.type ?? '').toLowerCase()
  if (HIGHLIGHT_ALLOWED_MIMES.includes(mime)) return mime
  const ext = extensionForVideo(file)
  if (ext === 'mov') return 'video/quicktime'
  if (ext === 'webm') return 'video/webm'
  return 'video/mp4'
}

export function highlightStoragePath(userId: string, file: { type?: string; name?: string }, id = newId()): string {
  return userId + '/' + id + '.' + extensionForVideo(file)
}

export function getHighlightPublicUrl(videoPath: string, cachedUrl?: string | null): string | null {
  if (cachedUrl && (/^https?:\/\//i.test(cachedUrl) || cachedUrl.startsWith('blob:') || cachedUrl.startsWith('data:'))) {
    return cachedUrl
  }
  if (!videoPath) return null
  if (/^https?:\/\//i.test(videoPath) || videoPath.startsWith('blob:') || videoPath.startsWith('data:')) {
    return videoPath
  }
  const sb = isSupabaseConfigured ? getSupabase() : null
  if (!sb) return null
  return sb.storage.from(HIGHLIGHTS_BUCKET).getPublicUrl(videoPath).data.publicUrl || null
}

/** Detects missing-table / missing-bucket errors so the UI degrades cleanly before migration 0022 is applied. */
export function isMissingRemoteTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { code?: string; status?: number; statusCode?: string | number; message?: string; details?: string }
  const code = String(e.code ?? e.statusCode ?? '')
  if (code === '42P01' || code === 'PGRST205' || code === '404' || e.status === 404) return true
  const msg = ((e.message ?? '') + ' ' + (e.details ?? '')).toLowerCase()
  return (
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache') ||
    msg.includes('bucket not found')
  )
}

const createdAtKey = (h: Highlight) => h.created_at ?? ''

/** Read a page of highlights from local Dexie cache (newest first, id desc tie-break). */
export async function loadHighlightsPageLocal(
  cursor: PageCursor | null,
  size = LIST_PAGE_SIZE,
): Promise<Page<Highlight>> {
  return readDescPage<Highlight>({
    table: db.highlights as unknown as Parameters<typeof readDescPage<Highlight>>[0]['table'],
    index: 'created_at',
    keyOf: createdAtKey,
    cursor,
    size,
  })
}

export interface RemoteFetchResult {
  ok: boolean
  count: number
  missingRemote?: boolean
  error?: string
}

/**
 * Fetch a page of highlights (plus their likes and comments) from Supabase and cache them in Dexie.
 * Never throws; returns a structured status so callers can show a friendly empty/error notice.
 */
export async function fetchHighlightsPageRemote(
  cursor: PageCursor | null = null,
  size = LIST_PAGE_SIZE,
): Promise<RemoteFetchResult> {
  if (!isSupabaseConfigured) return { ok: false, count: 0, error: 'Offline preview mode.' }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, count: 0, error: 'You are offline. Showing cached highlights.' }
  }
  const sb = getSupabase()
  if (!sb) return { ok: false, count: 0, error: 'Supabase not configured.' }

  try {
    let q = sb
      .from('highlights')
      .select('id, user_id, video_path, caption, game_id, duration_seconds, created_at')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(size)

    if (cursor) {
      q = q.or('created_at.lt.' + cursor.key + ',and(created_at.eq.' + cursor.key + ',id.lt.' + cursor.id + ')')
    }

    const { data, error } = await q
    if (error) {
      if (isMissingRemoteTableError(error)) {
        return { ok: false, count: 0, missingRemote: true, error: HIGHLIGHT_UNAVAILABLE_MSG }
      }
      return { ok: false, count: 0, error: error.message || 'Could not load highlights.' }
    }

    const rows = (data ?? []) as Highlight[]
    const cached: Highlight[] = rows.map((r) => ({
      ...r,
      duration_seconds: Number(r.duration_seconds) || 0,
      video_url: getHighlightPublicUrl(r.video_path),
    }))

    if (cached.length > 0) {
      await db.highlights.bulkPut(cached)
      const ids = cached.map((h) => h.id)
      const [likesRes, commentsRes, sharesRes] = await Promise.all([
        sb.from('highlight_likes').select('highlight_id, user_id, created_at').in('highlight_id', ids),
        sb.from('highlight_comments').select('id, highlight_id, user_id, body, created_at').in('highlight_id', ids).order('created_at', { ascending: true }),
        sb.from('highlight_shares').select('id, highlight_id, user_id, created_at').in('highlight_id', ids),
      ])
      if (!likesRes.error && Array.isArray(likesRes.data)) {
        await db.transaction('rw', db.highlight_likes, async () => {
          await db.highlight_likes.where('highlight_id').anyOf(ids).delete()
          const likes = (likesRes.data as HighlightLike[]).map((l) => ({
            ...l,
            key: highlightLikeKey(l.highlight_id, l.user_id),
          }))
          if (likes.length > 0) await db.highlight_likes.bulkPut(likes)
        })
      }
      if (!commentsRes.error && Array.isArray(commentsRes.data)) {
        await db.transaction('rw', db.highlight_comments, async () => {
          await db.highlight_comments.where('highlight_id').anyOf(ids).delete()
          const comments = commentsRes.data as HighlightComment[]
          if (comments.length > 0) await db.highlight_comments.bulkPut(comments)
        })
      }
      if (!sharesRes.error && Array.isArray(sharesRes.data)) {
        await db.transaction('rw', db.highlight_shares, async () => {
          await db.highlight_shares.where('highlight_id').anyOf(ids).delete()
          const shares = sharesRes.data as HighlightShare[]
          if (shares.length > 0) await db.highlight_shares.bulkPut(shares)
        })
      }
    }

    return { ok: true, count: cached.length }
  } catch (err) {
    if (isMissingRemoteTableError(err)) {
      return { ok: false, count: 0, missingRemote: true, error: HIGHLIGHT_UNAVAILABLE_MSG }
    }
    return { ok: false, count: 0, error: err instanceof Error ? err.message : 'Could not load highlights.' }
  }
}

export async function fetchSingleHighlightRemote(id: string): Promise<RemoteFetchResult> {
  if (!isSupabaseConfigured || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return { ok: false, count: 0 }
  }
  const sb = getSupabase()
  if (!sb) return { ok: false, count: 0 }
  try {
    const { data, error } = await sb
      .from('highlights')
      .select('id, user_id, video_path, caption, game_id, duration_seconds, created_at')
      .eq('id', id)
      .maybeSingle()
    if (error) {
      if (isMissingRemoteTableError(error)) {
        return { ok: false, count: 0, missingRemote: true, error: HIGHLIGHT_UNAVAILABLE_MSG }
      }
      return { ok: false, count: 0, error: error.message }
    }
    if (!data) return { ok: true, count: 0 }
    const row = data as Highlight
    await db.highlights.put({
      ...row,
      duration_seconds: Number(row.duration_seconds) || 0,
      video_url: getHighlightPublicUrl(row.video_path),
    })
    const [likesRes, commentsRes, sharesRes] = await Promise.all([
      sb.from('highlight_likes').select('highlight_id, user_id, created_at').eq('highlight_id', id),
      sb.from('highlight_comments').select('id, highlight_id, user_id, body, created_at').eq('highlight_id', id).order('created_at', { ascending: true }),
      sb.from('highlight_shares').select('id, highlight_id, user_id, created_at').eq('highlight_id', id),
    ])
    if (!likesRes.error && Array.isArray(likesRes.data)) {
      await db.transaction('rw', db.highlight_likes, async () => {
        await db.highlight_likes.where('highlight_id').equals(id).delete()
        const likes = (likesRes.data as HighlightLike[]).map((l) => ({ ...l, key: highlightLikeKey(l.highlight_id, l.user_id) }))
        if (likes.length > 0) await db.highlight_likes.bulkPut(likes)
      })
    }
    if (!commentsRes.error && Array.isArray(commentsRes.data)) {
      await db.transaction('rw', db.highlight_comments, async () => {
        await db.highlight_comments.where('highlight_id').equals(id).delete()
        const comments = commentsRes.data as HighlightComment[]
        if (comments.length > 0) await db.highlight_comments.bulkPut(comments)
      })
    }
    if (!sharesRes.error && Array.isArray(sharesRes.data)) {
      await db.transaction('rw', db.highlight_shares, async () => {
        await db.highlight_shares.where('highlight_id').equals(id).delete()
        const shares = sharesRes.data as HighlightShare[]
        if (shares.length > 0) await db.highlight_shares.bulkPut(shares)
      })
    }
    return { ok: true, count: 1 }
  } catch (err) {
    if (isMissingRemoteTableError(err)) {
      return { ok: false, count: 0, missingRemote: true, error: HIGHLIGHT_UNAVAILABLE_MSG }
    }
    return { ok: false, count: 0, error: err instanceof Error ? err.message : 'Could not load highlight.' }
  }
}

export type UploadStage = 'validating' | 'uploading' | 'saving'

export interface UploadHighlightInput {
  file: File
  durationSeconds: number
  caption?: string | null
  gameId?: string | null
  userId?: string | null
  onStage?: (stage: UploadStage) => void
}

/**
 * Validate, upload to Supabase Storage bucket "highlights" under <uid>/<uuid>.<ext>,
 * and insert the highlights row. Removes the uploaded file if the DB insert fails.
 */
export async function uploadAndCreateHighlight(input: UploadHighlightInput): Promise<Highlight> {
  input.onStage?.('validating')
  const fileErr = validateHighlightFile(input.file)
  if (fileErr) throw new Error(fileErr)
  const durErr = validateHighlightDuration(input.durationSeconds)
  if (durErr) throw new Error(durErr)

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('You need an internet connection to upload a highlight.')
  }
  const sb = isSupabaseConfigured ? getSupabase() : null
  if (!sb) throw new Error('Cloud storage is not configured on this build.')

  const { data: sessionData } = await sb.auth.getSession()
  const ownerId = sessionData.session?.user?.id ?? input.userId ?? null
  if (!ownerId) throw new Error('Sign in to upload a highlight.')

  const id = newId()
  const path = highlightStoragePath(ownerId, input.file, id)
  const contentType = contentTypeForVideo(input.file)

  input.onStage?.('uploading')
  const up = await sb.storage.from(HIGHLIGHTS_BUCKET).upload(path, input.file, {
    contentType,
    upsert: false,
  })
  if (up.error) {
    if (isMissingRemoteTableError(up.error)) throw new Error(HIGHLIGHT_UNAVAILABLE_MSG)
    throw new Error(up.error.message || 'Could not upload video clip.')
  }

  input.onStage?.('saving')
  const trimmedCaption = input.caption?.trim().slice(0, HIGHLIGHT_CAPTION_MAX) || null
  const roundedDuration = Math.min(HIGHLIGHT_MAX_SECONDS, Math.max(0.1, roundVideoDuration(input.durationSeconds)))
  const createdAt = nowIso()

  const insertPayload = {
    id,
    user_id: ownerId,
    video_path: path,
    caption: trimmedCaption,
    game_id: input.gameId || null,
    duration_seconds: roundedDuration,
    created_at: createdAt,
  }

  const ins = await sb.from('highlights').insert(insertPayload).select().maybeSingle()
  if (ins.error) {
    // Clean up the orphan storage object best-effort so failed inserts never leak storage.
    try {
      await sb.storage.from(HIGHLIGHTS_BUCKET).remove([path])
    } catch { /* ignore cleanup failure */ }
    if (isMissingRemoteTableError(ins.error)) throw new Error(HIGHLIGHT_UNAVAILABLE_MSG)
    throw new Error(ins.error.message || 'Could not save highlight.')
  }

  const saved: Highlight = {
    ...((ins.data as Highlight | null) ?? insertPayload),
    duration_seconds: Number((ins.data as Highlight | null)?.duration_seconds ?? roundedDuration),
    video_url: getHighlightPublicUrl(path),
  }
  await db.highlights.put(saved)
  return saved
}

/** Optimistically toggle like in Dexie; persist to Supabase and roll back on failure. */
export async function toggleHighlightLike(
  highlightId: string,
  userId: string,
): Promise<{ liked: boolean; error?: string }> {
  const key = highlightLikeKey(highlightId, userId)
  const existing = await db.highlight_likes.get(key)
  const nextLiked = !existing
  const ts = nowIso()

  if (nextLiked) {
    await db.highlight_likes.put({ key, highlight_id: highlightId, user_id: userId, created_at: ts })
  } else {
    await db.highlight_likes.delete(key)
  }

  const sb = isSupabaseConfigured ? getSupabase() : null
  if (!sb) return { liked: nextLiked }

  try {
    const res = nextLiked
      ? await sb.from('highlight_likes').insert({ highlight_id: highlightId, user_id: userId })
      : await sb.from('highlight_likes').delete().eq('highlight_id', highlightId).eq('user_id', userId)
    if (res.error) {
      // Roll back optimistic change
      if (existing) await db.highlight_likes.put(existing)
      else await db.highlight_likes.delete(key)
      return {
        liked: Boolean(existing),
        error: isMissingRemoteTableError(res.error) ? HIGHLIGHT_UNAVAILABLE_MSG : (res.error.message || 'Could not update like.'),
      }
    }
    return { liked: nextLiked }
  } catch (err) {
    if (existing) await db.highlight_likes.put(existing)
    else await db.highlight_likes.delete(key)
    return { liked: Boolean(existing), error: err instanceof Error ? err.message : 'Could not update like.' }
  }
}

/** Optimistically add a comment (1–500 chars); persist to Supabase and roll back on failure. */
export async function addHighlightComment(
  highlightId: string,
  userId: string,
  rawBody: string,
): Promise<{ comment?: HighlightComment; error?: string }> {
  const invalid = validateHighlightComment(rawBody)
  if (invalid) return { error: invalid }

  const body = rawBody.trim()
  const comment: HighlightComment = {
    id: newId(),
    highlight_id: highlightId,
    user_id: userId,
    body,
    created_at: nowIso(),
  }
  await db.highlight_comments.put(comment)

  const sb = isSupabaseConfigured ? getSupabase() : null
  if (!sb) return { comment }

  try {
    const res = await sb
      .from('highlight_comments')
      .insert({ id: comment.id, highlight_id: highlightId, user_id: userId, body })
      .select()
      .maybeSingle()
    if (res.error) {
      await db.highlight_comments.delete(comment.id)
      return {
        error: isMissingRemoteTableError(res.error) ? HIGHLIGHT_UNAVAILABLE_MSG : (res.error.message || 'Could not post comment.'),
      }
    }
    const saved = (res.data as HighlightComment | null) ?? comment
    await db.highlight_comments.put(saved)
    return { comment: saved }
  } catch (err) {
    await db.highlight_comments.delete(comment.id)
    return { error: err instanceof Error ? err.message : 'Could not post comment.' }
  }
}

/** Optimistically delete the user's own comment; persist to Supabase and restore on failure. */
export async function deleteHighlightComment(
  commentId: string,
  userId: string,
): Promise<{ ok: boolean; error?: string }> {
  const existing = await db.highlight_comments.get(commentId)
  if (!existing || existing.user_id !== userId) return { ok: false, error: 'You can only delete your own comments.' }

  await db.highlight_comments.delete(commentId)
  const sb = isSupabaseConfigured ? getSupabase() : null
  if (!sb) return { ok: true }

  try {
    const res = await sb.from('highlight_comments').delete().eq('id', commentId).eq('user_id', userId)
    if (res.error) {
      await db.highlight_comments.put(existing)
      return {
        ok: false,
        error: isMissingRemoteTableError(res.error) ? HIGHLIGHT_UNAVAILABLE_MSG : (res.error.message || 'Could not delete comment.'),
      }
    }
    return { ok: true }
  } catch (err) {
    await db.highlight_comments.put(existing)
    return { ok: false, error: err instanceof Error ? err.message : 'Could not delete comment.' }
  }
}

export async function deleteHighlight(highlight: Highlight, userId: string): Promise<{ ok: boolean; error?: string }> {
  if (highlight.user_id !== userId) return { ok: false, error: 'You can only delete your own highlights.' }
  const sb = isSupabaseConfigured ? getSupabase() : null
  if (sb) {
    const res = await sb.from('highlights').delete().eq('id', highlight.id).eq('user_id', userId)
    if (res.error) {
      return {
        ok: false,
        error: isMissingRemoteTableError(res.error) ? HIGHLIGHT_UNAVAILABLE_MSG : (res.error.message || 'Could not delete highlight.'),
      }
    }
    try {
      await sb.storage.from(HIGHLIGHTS_BUCKET).remove([highlight.video_path])
    } catch { /* ignore storage removal failure */ }
  }
  await db.transaction('rw', db.highlights, db.highlight_likes, db.highlight_comments, db.highlight_shares, async () => {
    await db.highlights.delete(highlight.id)
    await db.highlight_likes.where('highlight_id').equals(highlight.id).delete()
    await db.highlight_comments.where('highlight_id').equals(highlight.id).delete()
    await db.highlight_shares.where('highlight_id').equals(highlight.id).delete()
  })
  return { ok: true }
}

export function highlightShareUrl(highlightId: string, origin?: string): string {
  const base = origin ?? (typeof window !== 'undefined' ? window.location.origin : 'https://goodstat.app')
  return base.replace(/\/$/, '') + '/highlights/' + encodeURIComponent(highlightId)
}

export type ShareOutcome = 'shared' | 'copied' | 'cancelled' | 'failed'

/**
 * Share a highlight via native Web Share API, falling back to copying the shareable link.
 */
export async function shareHighlight(
  highlight: Pick<Highlight, 'id' | 'caption'>,
  authorName?: string | null,
): Promise<{ outcome: ShareOutcome; url: string }> {
  // TODO(watermark): burn goodStat logo + @handle into exported clips; deferred because client-side video re-encode is heavy
  const url = highlightShareUrl(highlight.id)
  const title = authorName ? authorName + ' on goodStat' : 'goodStat Highlight'
  const text = highlight.caption?.trim() || 'Watch this 15s basketball highlight on goodStat'

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text, url })
      return { outcome: 'shared', url }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { outcome: 'cancelled', url }
      }
      // Fall through to clipboard copy if share is blocked/unsupported
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(url)
      return { outcome: 'copied', url }
    } catch {
      return { outcome: 'failed', url }
    }
  }
  return { outcome: 'failed', url }
}

/**
 * Optimistically record one share in Dexie; persist to Supabase highlight_shares
 * and roll back on failure. Missing remote tables fail gracefully.
 */
export async function recordHighlightShare(
  highlightId: string,
  userId: string,
): Promise<{ ok: boolean; error?: string }> {
  const row: HighlightShare = {
    id: newId(),
    highlight_id: highlightId,
    user_id: userId,
    created_at: nowIso(),
  }
  await db.highlight_shares.put(row)

  const sb = isSupabaseConfigured ? getSupabase() : null
  if (!sb) return { ok: true }

  try {
    const res = await sb
      .from('highlight_shares')
      .insert({ id: row.id, highlight_id: highlightId, user_id: userId })
    if (res.error) {
      await db.highlight_shares.delete(row.id)
      return {
        ok: false,
        error: isMissingRemoteTableError(res.error) ? HIGHLIGHT_UNAVAILABLE_MSG : (res.error.message || 'Could not record share.'),
      }
    }
    return { ok: true }
  } catch (err) {
    await db.highlight_shares.delete(row.id)
    return { ok: false, error: err instanceof Error ? err.message : 'Could not record share.' }
  }
}
