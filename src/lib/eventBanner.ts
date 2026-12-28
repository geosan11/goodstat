/**
 * Optional event banner / flyer images.
 *
 * Validates JPG/PNG/WebP up to 5MB, then uploads to the public Supabase Storage
 * bucket "event-banners" (migration 0018) when signed in and online. When offline,
 * Supabase is not configured, or the upload fails (e.g. bucket not created yet),
 * it falls back to a compressed local data URL so offline-first creation still works.
 */
import { getSupabase, isSupabaseConfigured } from './supabase'

export const EVENT_BANNER_BUCKET = 'event-banners'
export const EVENT_BANNER_MAX_BYTES = 5 * 1024 * 1024
export const EVENT_BANNER_TYPES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp']
export const EVENT_BANNER_ACCEPT = 'image/jpeg,image/png,image/webp'
export const EVENT_BANNER_HINT = 'JPG, PNG or WebP, up to 5MB.'

const LOCAL_MAX_PX = 1280
const LOCAL_MAX_BYTES = 400 * 1024

/** Returns a user-friendly error message, or null when the file is acceptable. */
export function validateEventBannerFile(file: { type: string; size: number }): string | null {
  if (!EVENT_BANNER_TYPES.includes(file.type)) return 'Use a JPG, PNG or WebP image.'
  if (file.size > EVENT_BANNER_MAX_BYTES) return 'Banner image must be 5MB or smaller.'
  return null
}

function dataUrlBytes(dataUrl: string): number {
  const i = dataUrl.indexOf(',')
  const b64 = i >= 0 ? dataUrl.slice(i + 1) : dataUrl
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding)
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('Could not read that image.'))
    reader.readAsDataURL(file)
  })
}

async function loadImage(file: Blob): Promise<{ img: CanvasImageSource; w: number; h: number; done: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file)
      return { img: bmp, w: bmp.width, h: bmp.height, done: () => bmp.close() }
    } catch { /* fall through to <img> */ }
  }
  const url = URL.createObjectURL(file)
  const img = new Image()
  img.src = url
  await img.decode()
  return { img, w: img.naturalWidth, h: img.naturalHeight, done: () => URL.revokeObjectURL(url) }
}

/** Compress to a local data URL (keeps aspect ratio, max 1280px on the long side). */
export async function compressEventBanner(file: Blob): Promise<string> {
  try {
    const { img, w, h, done } = await loadImage(file)
    try {
      let scale = Math.min(1, LOCAL_MAX_PX / Math.max(w, h))
      for (;;) {
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(w * scale))
        canvas.height = Math.max(1, Math.round(h * scale))
        const ctx = canvas.getContext('2d')
        if (!ctx) break
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        for (const q of [0.82, 0.7, 0.58, 0.46]) {
          let out = canvas.toDataURL('image/webp', q)
          if (!out.startsWith('data:image/webp')) out = canvas.toDataURL('image/jpeg', q)
          if (dataUrlBytes(out) <= LOCAL_MAX_BYTES) return out
        }
        if (Math.max(canvas.width, canvas.height) <= 480) return canvas.toDataURL('image/jpeg', 0.4)
        scale *= 0.75
      }
    } finally {
      done()
    }
  } catch { /* fall back to the original bytes below */ }
  return readAsDataUrl(file)
}

function extensionFor(type: string): string {
  return type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg'
}

export interface EventBannerResult {
  url: string
  source: 'storage' | 'local'
}

/**
 * Validate and store a banner. Returns a public Storage URL when the upload
 * succeeds, otherwise a compressed local data URL.
 */
export async function prepareEventBanner(file: File, opts: { userId?: string | null } = {}): Promise<EventBannerResult> {
  const invalid = validateEventBannerFile(file)
  if (invalid) throw new Error(invalid)

  const online = typeof navigator === 'undefined' || navigator.onLine !== false
  const sb = isSupabaseConfigured ? getSupabase() : null
  if (sb && online) {
    try {
      const { data } = await sb.auth.getSession()
      const owner = data.session?.user?.id ?? null
      if (owner) {
        const folder = opts.userId && opts.userId === owner ? opts.userId : owner
        const path = folder + '/' + crypto.randomUUID() + '.' + extensionFor(file.type)
        const up = await sb.storage.from(EVENT_BANNER_BUCKET).upload(path, file, { contentType: file.type, upsert: false })
        if (!up.error) {
          const publicUrl = sb.storage.from(EVENT_BANNER_BUCKET).getPublicUrl(path).data.publicUrl
          if (publicUrl) return { url: publicUrl, source: 'storage' }
        }
      }
    } catch { /* fall back to a local data URL */ }
  }
  return { url: await compressEventBanner(file), source: 'local' }
}
