import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  configured: false,
  client: null as null | Record<string, unknown>,
}))

vi.mock('./supabase', () => ({
  get isSupabaseConfigured() { return mocks.configured },
  getSupabase: () => mocks.client,
}))

import {
  EVENT_BANNER_BUCKET, EVENT_BANNER_MAX_BYTES, compressEventBanner, prepareEventBanner, validateEventBannerFile,
} from './eventBanner'

function file(type: string, size = 1024, name = 'banner'): File {
  return new File([new Uint8Array(size)], name, { type })
}

function stubClient(opts: { sessionUser?: string | null; uploadError?: unknown; throwUpload?: boolean }) {
  const upload = vi.fn(async () => {
    if (opts.throwUpload) throw new TypeError('Failed to fetch')
    return { data: opts.uploadError ? null : { path: 'x' }, error: opts.uploadError ?? null }
  })
  const getPublicUrl = vi.fn((path: string) => ({ data: { publicUrl: 'https://cdn.example/' + EVENT_BANNER_BUCKET + '/' + path } }))
  const from = vi.fn(() => ({ upload, getPublicUrl }))
  mocks.configured = true
  mocks.client = {
    auth: { getSession: async () => ({ data: { session: opts.sessionUser ? { user: { id: opts.sessionUser } } : null } }) },
    storage: { from },
  }
  return { upload, from }
}

afterEach(() => {
  mocks.configured = false
  mocks.client = null
  vi.restoreAllMocks()
})

describe('validateEventBannerFile', () => {
  it.each(['image/jpeg', 'image/png', 'image/webp'])('accepts %s', (type) => {
    expect(validateEventBannerFile({ type, size: 2048 })).toBeNull()
  })

  it('accepts a file exactly at 5MB', () => {
    expect(validateEventBannerFile({ type: 'image/png', size: EVENT_BANNER_MAX_BYTES })).toBeNull()
  })

  it.each(['image/gif', 'image/svg+xml', 'application/pdf', ''])('rejects %s', (type) => {
    expect(validateEventBannerFile({ type, size: 2048 })).toBe('Use a JPG, PNG or WebP image.')
  })

  it('rejects files over 5MB', () => {
    expect(validateEventBannerFile({ type: 'image/jpeg', size: EVENT_BANNER_MAX_BYTES + 1 })).toBe('Banner image must be 5MB or smaller.')
  })
})

describe('prepareEventBanner', () => {
  it('throws the validation error before storing anything', async () => {
    await expect(prepareEventBanner(file('image/gif'))).rejects.toThrow('Use a JPG, PNG or WebP image.')
    await expect(prepareEventBanner(file('image/png', EVENT_BANNER_MAX_BYTES + 1))).rejects.toThrow('Banner image must be 5MB or smaller.')
  })

  it('falls back to a local data URL when Supabase is not configured', async () => {
    const result = await prepareEventBanner(file('image/jpeg'))
    expect(result.source).toBe('local')
    expect(result.url.startsWith('data:image/')).toBe(true)
  })

  it('uploads to the event-banners bucket and returns the public URL when signed in', async () => {
    const { upload, from } = stubClient({ sessionUser: 'user-1' })
    const result = await prepareEventBanner(file('image/webp'), { userId: 'user-1' })
    expect(from).toHaveBeenCalledWith('event-banners')
    expect(upload).toHaveBeenCalledTimes(1)
    const path = (upload.mock.calls[0] as unknown[])[0] as string
    expect(path.startsWith('user-1/')).toBe(true)
    expect(path.endsWith('.webp')).toBe(true)
    expect(result).toEqual({ url: 'https://cdn.example/event-banners/' + path, source: 'storage' })
  })

  it('falls back locally when the bucket is missing or upload is rejected', async () => {
    stubClient({ sessionUser: 'user-1', uploadError: { message: 'Bucket not found' } })
    const result = await prepareEventBanner(file('image/png'))
    expect(result.source).toBe('local')
    expect(result.url.startsWith('data:image/')).toBe(true)
  })

  it('falls back locally when the upload throws (offline / network error)', async () => {
    stubClient({ sessionUser: 'user-1', throwUpload: true })
    const result = await prepareEventBanner(file('image/png'))
    expect(result.source).toBe('local')
  })

  it('falls back locally when there is no signed-in session', async () => {
    const { upload } = stubClient({ sessionUser: null })
    const result = await prepareEventBanner(file('image/jpeg'))
    expect(upload).not.toHaveBeenCalled()
    expect(result.source).toBe('local')
  })

  it('compressEventBanner returns a data URL even without canvas support', async () => {
    const url = await compressEventBanner(file('image/png'))
    expect(url.startsWith('data:')).toBe(true)
  })
})
