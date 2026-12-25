import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  formatFeedVideoDuration,
  validateFeedVideoDuration,
  validateFeedVideoSize,
  FEED_VIDEO_MAX_BYTES,
} from './feedVideo'
import { createFeedPostLocal, db, deleteFeedPostLocal, getFeedVideoBlob } from '../db/dexie'

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
})

afterEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
})

describe('15-second Feed video validation', () => {
  it('accepts clips up to 15.5 seconds and rejects longer, zero, or unreadable durations', () => {
    expect(validateFeedVideoDuration(0.4)).toBeNull()
    expect(validateFeedVideoDuration(15)).toBeNull()
    expect(validateFeedVideoDuration(15.5)).toBeNull()
    expect(validateFeedVideoDuration(15.6)).toMatch(/15 seconds or shorter/)
    expect(validateFeedVideoDuration(24)).toContain('yours is 24s')
    expect(validateFeedVideoDuration(0)).toMatch(/length/)
    expect(validateFeedVideoDuration(Number.NaN)).toMatch(/length/)
    expect(validateFeedVideoDuration(Number.POSITIVE_INFINITY)).toMatch(/length/)
  })

  it('rejects videos over 15 MB and empty files', () => {
    expect(validateFeedVideoSize(1024)).toBeNull()
    expect(validateFeedVideoSize(FEED_VIDEO_MAX_BYTES)).toBeNull()
    expect(validateFeedVideoSize(FEED_VIDEO_MAX_BYTES + 1)).toMatch(/15 MB or smaller/)
    expect(validateFeedVideoSize(0)).toMatch(/empty/)
  })

  it('formats durations as 0:07 and 0:15', () => {
    expect(formatFeedVideoDuration(7)).toBe('0:07')
    expect(formatFeedVideoDuration(12)).toBe('0:12')
    expect(formatFeedVideoDuration(15)).toBe('0:15')
    expect(formatFeedVideoDuration(15.4)).toBe('0:15')
  })
})

describe('offline Feed video posts in Dexie', () => {
  it('stores a video post and its local blob, then deletes and cleans up the blob', async () => {
    const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'video/mp4' })
    const post = await createFeedPostLocal({
      author_id: 'u1',
      author_name: 'Sanni',
      body: 'Game winner at Rowe Park',
      category: 'game_recap',
      video: {
        blob,
        mime: 'video/mp4',
        poster_data_url: 'data:image/jpeg;base64,/9j/4AAQ',
        duration_sec: 12,
      },
    })

    const stored = await db.feed_posts.get(post.id)
    expect(stored?.video_duration_sec).toBe(12)
    expect(stored?.video_poster_url).toContain('data:image/jpeg')
    expect(stored?.video_url).toBeNull()
    expect(stored?.body).toBe('Game winner at Rowe Park')

    const local = await getFeedVideoBlob(post.id)
    expect(local?.blob).toBeTruthy()
    expect(local?.uploaded).toBe(0)
    expect(local?.duration_sec).toBe(12)

    const queued = await db.sync_queue.where('table').equals('feed_posts').toArray()
    expect(queued).toHaveLength(1)
    expect(queued[0]!.payload.video_duration_sec).toBe(12)
    expect(queued[0]!.payload).not.toHaveProperty('blob')

    expect(await deleteFeedPostLocal(post.id, 'u1')).toBe(true)
    const after = await db.feed_posts.get(post.id)
    expect(after?.deleted_at).toBeTruthy()
    expect(await getFeedVideoBlob(post.id)).toBeUndefined()
  })

  it('allows a video-only post with no caption, and still rejects an empty text post', async () => {
    const blob = new Blob([new Uint8Array([9])], { type: 'video/webm' })
    const post = await createFeedPostLocal({
      author_id: 'u1',
      author_name: null,
      body: '   ',
      category: 'general',
      video: { blob, mime: 'video/webm', duration_sec: 8.2 },
    })
    expect(post.body).toBe('')
    expect(post.video_duration_sec).toBe(8.2)

    await expect(createFeedPostLocal({
      author_id: 'u1',
      author_name: null,
      body: '  ',
      category: 'general',
    })).rejects.toThrow(/empty/)
  })
})
