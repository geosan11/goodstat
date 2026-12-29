import { beforeEach, describe, expect, it, vi } from 'vitest'
import migrationSql from '../../supabase/migrations/0023_highlights.sql?raw'

const mockState = {
  sb: null as Record<string, unknown> | null,
}

vi.mock('./supabase', () => ({
  get isSupabaseConfigured() { return Boolean(mockState.sb) },
  getSupabase: () => mockState.sb,
}))

import { db } from '../db/dexie'
import {
  fetchHighlightsPageRemote,
  HIGHLIGHT_MAX_BYTES,
  HIGHLIGHT_UNAVAILABLE_MSG,
  isMissingRemoteTableError,
  recordHighlightShare,
  shareHighlight,
  uploadAndCreateHighlight,
  validateHighlightComment,
  validateHighlightDuration,
  validateHighlightFile,
} from './highlights'

beforeEach(async () => {
  await db.delete()
  await db.open()
  mockState.sb = null
})

describe('0023_highlights.sql migration', () => {
  it('defines highlights, highlight_likes, highlight_comments, RLS, and storage bucket constraints', () => {
    const sql = migrationSql
    expect(sql).toContain('create table if not exists public.highlights')
    expect(sql).toContain('duration_seconds > 0 and duration_seconds <= 15')
    expect(sql).toContain('create table if not exists public.highlight_likes')
    expect(sql).toContain('unique (highlight_id, user_id)')
    expect(sql).toContain('create table if not exists public.highlight_comments')
    expect(sql).toContain('char_length(trim(body)) >= 1 and char_length(body) <= 500')
    expect(sql).toContain('alter table public.highlights enable row level security')
    expect(sql).toContain('alter table public.highlight_likes enable row level security')
    expect(sql).toContain('alter table public.highlight_comments enable row level security')
    expect(sql).toContain('create table if not exists public.highlight_shares')
    expect(sql).toContain('highlight_shares_highlight_id_idx')
    expect(sql).toContain('alter table public.highlight_shares enable row level security')
    expect(sql).toContain("'highlights'")
    expect(sql).toContain('12582912')
    expect(sql).toContain('(storage.foldername(name))[1] = auth.uid()::text')
  })
})

describe('highlight client-side validation', () => {
  it('rejects non-video files, empty files, and files over 12 MB, and accepts valid videos', () => {
    expect(validateHighlightFile({ type: 'image/png', size: 1024, name: 'pic.png' })).toMatch(/video/i)
    expect(validateHighlightFile({ type: 'video/mp4', size: 0, name: 'empty.mp4' })).toMatch(/empty/i)
    expect(validateHighlightFile({ type: 'video/mp4', size: HIGHLIGHT_MAX_BYTES + 1, name: 'big.mp4' })).toMatch(/12 MB/i)
    expect(validateHighlightFile({ type: 'video/mp4', size: 4 * 1024 * 1024, name: 'clip.mp4' })).toBeNull()
    expect(validateHighlightFile({ type: 'video/quicktime', size: HIGHLIGHT_MAX_BYTES, name: 'clip.mov' })).toBeNull()
  })

  it('rejects clips longer than 15 seconds or invalid durations, and accepts <= 15s', () => {
    expect(validateHighlightDuration(0)).toMatch(/length/i)
    expect(validateHighlightDuration(Number.NaN)).toMatch(/length/i)
    expect(validateHighlightDuration(15.1)).toMatch(/15 seconds/i)
    expect(validateHighlightDuration(15)).toBeNull()
    expect(validateHighlightDuration(8.4)).toBeNull()
  })

  it('validates comment length between 1 and 500 chars', () => {
    expect(validateHighlightComment('   ')).toMatch(/comment/i)
    expect(validateHighlightComment('a'.repeat(501))).toMatch(/500/)
    expect(validateHighlightComment('Clean step-back!')).toBeNull()
    expect(validateHighlightComment('a'.repeat(500))).toBeNull()
  })
})

describe('uploadAndCreateHighlight', () => {
  it('uploads to Storage bucket under <uid>/<uuid>.ext, inserts the row, and caches locally', async () => {
    const upload = vi.fn().mockResolvedValue({ data: { path: 'u1/clip.mp4' }, error: null })
    const remove = vi.fn().mockResolvedValue({ data: [], error: null })
    const getPublicUrl = vi.fn((p: string) => ({ data: { publicUrl: 'https://cdn.example/highlights/' + p } }))
    const maybeSingle = vi.fn().mockImplementation(async () => ({
      data: insertSpy.mock.calls[0]![0],
      error: null,
    }))
    const insertSpy = vi.fn((_payload: unknown) => ({ select: () => ({ maybeSingle }) }))

    mockState.sb = {
      auth: { getSession: vi.fn().mockResolvedValue({ data: { session: { user: { id: 'user-123' } } } }) },
      storage: { from: vi.fn(() => ({ upload, remove, getPublicUrl })) },
      from: vi.fn(() => ({ insert: insertSpy })),
    }

    const stages: string[] = []
    const file = new File([new Uint8Array(1024)], 'dunk.mp4', { type: 'video/mp4' })
    const saved = await uploadAndCreateHighlight({
      file,
      durationSeconds: 11.2,
      caption: 'And-one at Rowe Park',
      onStage: (s) => stages.push(s),
    })

    expect(stages).toEqual(['validating', 'uploading', 'saving'])
    expect(upload).toHaveBeenCalledTimes(1)
    const [uploadedPath] = upload.mock.calls[0]!
    expect(uploadedPath).toMatch(/^user-123\/.+\.mp4$/)
    expect(insertSpy).toHaveBeenCalledTimes(1)
    expect(remove).not.toHaveBeenCalled()
    expect(saved.caption).toBe('And-one at Rowe Park')
    expect(saved.duration_seconds).toBe(11.2)
    expect(await db.highlights.get(saved.id)).toBeTruthy()
  })

  it('removes the uploaded storage file if the database insert fails', async () => {
    const upload = vi.fn().mockResolvedValue({ data: { path: 'u1/clip.mp4' }, error: null })
    const remove = vi.fn().mockResolvedValue({ data: [], error: null })
    const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: { code: '42501', message: 'RLS denied' } })
    const insertSpy = vi.fn(() => ({ select: () => ({ maybeSingle }) }))

    mockState.sb = {
      auth: { getSession: vi.fn().mockResolvedValue({ data: { session: { user: { id: 'user-123' } } } }) },
      storage: { from: vi.fn(() => ({ upload, remove, getPublicUrl: vi.fn() })) },
      from: vi.fn(() => ({ insert: insertSpy })),
    }

    const file = new File([new Uint8Array(1024)], 'dunk.mp4', { type: 'video/mp4' })
    await expect(uploadAndCreateHighlight({ file, durationSeconds: 9 })).rejects.toThrow(/RLS denied/)
    expect(remove).toHaveBeenCalledTimes(1)
    const [removedPaths] = remove.mock.calls[0]!
    expect(removedPaths[0]).toMatch(/^user-123\/.+\.mp4$/)
    expect(await db.highlights.count()).toBe(0)
  })
})

describe('missing remote table graceful handling', () => {
  it('recognizes 42P01 / PGRST205 / 404 and returns a friendly result without throwing', async () => {
    expect(isMissingRemoteTableError({ code: '42P01', message: 'relation "public.highlights" does not exist' })).toBe(true)
    expect(isMissingRemoteTableError({ code: 'PGRST205', message: 'Could not find the table in schema cache' })).toBe(true)

    const limit = vi.fn().mockResolvedValue({ data: null, error: { code: '42P01', message: 'relation "public.highlights" does not exist' } })
    const order2 = vi.fn(() => ({ limit }))
    const order1 = vi.fn(() => ({ order: order2 }))
    const select = vi.fn(() => ({ order: order1 }))
    mockState.sb = { from: vi.fn(() => ({ select })) }

    const res = await fetchHighlightsPageRemote(null, 10)
    expect(res.ok).toBe(false)
    expect(res.missingRemote).toBe(true)
    expect(res.error).toBe(HIGHLIGHT_UNAVAILABLE_MSG)
  })
})

describe('shareHighlight', () => {
  it('records shares optimistically and rolls back cleanly if remote insert fails', async () => {
    const insert = vi.fn().mockResolvedValue({ error: { code: '42P01', message: 'relation "public.highlight_shares" does not exist' } })
    mockState.sb = { from: vi.fn(() => ({ insert })) }

    const res = await recordHighlightShare('h-1', 'user-1')
    expect(res.ok).toBe(false)
    expect(res.error).toBe(HIGHLIGHT_UNAVAILABLE_MSG)
    expect(await db.highlight_shares.count()).toBe(0)

    insert.mockResolvedValueOnce({ error: null })
    const okRes = await recordHighlightShare('h-1', 'user-1')
    expect(okRes.ok).toBe(true)
    expect(await db.highlight_shares.count()).toBe(1)
  })

  it('uses navigator.share when available and falls back to clipboard when absent', async () => {
    const shareMock = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'share', { value: shareMock, configurable: true })

    const r1 = await shareHighlight({ id: 'h-42', caption: 'Buzzer beater' }, 'George')
    expect(r1.outcome).toBe('shared')
    expect(shareMock).toHaveBeenCalledWith(expect.objectContaining({ url: expect.stringContaining('/highlights/h-42') }))

    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true })
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    const r2 = await shareHighlight({ id: 'h-99', caption: null })
    expect(r2.outcome).toBe('copied')
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('/highlights/h-99'))
  })
})
