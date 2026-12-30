/**
 * goodStat Marketplace: basketball gear & gym equipment only.
 * Pure helpers (categories, labels, price/phone formatting, filtering) shared by the
 * marketplace page, detail sheet, post modal and tests.
 */

export type MarketplaceGroup = 'basketball' | 'gym'
export type MarketplaceCondition = 'new' | 'like_new' | 'good' | 'fair'
export type MarketplaceStatus = 'active' | 'sold'
export type MarketplaceSyncStatus = 'pending' | 'synced'

/** Merch / food storefront browse category (optional on legacy listings). */
export type MarketplaceCatalogCategory = 'food' | 'merch'
export type MarketplaceFulfillmentMode = 'instant_pickup' | 'preorder'
export interface MarketplaceVariant {
  id: string
  label: string
  size?: string | null
  colorway?: string | null
  stock: number
}
export const MAX_MARKETPLACE_ORDER_QTY = 20
export const MARKETPLACE_BROWSE_CATEGORIES: { value: 'all' | MarketplaceCatalogCategory; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'food', label: 'Food & Drinks' },
  { value: 'merch', label: 'Merch' },
]
export const MARKETPLACE_VARIANT_SIZES = ['S', 'M', 'L', 'XL', 'XXL'] as const
export const DEFAULT_VARIANT_STOCK = 5

export interface LocalMarketplaceOrderItem {
  listing_id: string
  listing_title: string
  variant_id: string | null
  variant_label: string | null
  qty: number
  unit_price_ngn: number
  fulfillment_mode?: MarketplaceFulfillmentMode
}

export interface LocalMarketplaceOrder {
  id: string
  reference: string
  listing_id: string
  listing_title: string
  variant_id: string | null
  variant_label: string | null
  qty: number
  unit_price_ngn: number
  total_kobo: number
  fulfillment_mode: MarketplaceFulfillmentMode
  status: 'pending' | 'paid' | 'picked_up' | 'cancelled' | 'refunded'
  pickup_code: string
  created_at: string
  /** Multi-item order lines (food/drinks + merch variants). Legacy orders fall back to the top-level fields. */
  items?: LocalMarketplaceOrderItem[]
  event_id?: string | null
  pickup_note?: string | null
}

export interface MarketplaceListing {
  id: string
  seller_user_id: string
  seller_name: string | null
  seller_avatar_url: string | null
  title: string
  description: string | null
  price_ngn: number
  category: string
  group: MarketplaceGroup
  condition: MarketplaceCondition
  location: string
  whatsapp_phone: string | null
  /** Up to 4 compressed JPEG data URLs (or image URLs). */
  photos: string[]
  status: MarketplaceStatus
  /** Stock available: 1 for a single item, or bulk (e.g. 20, 100, 200). Legacy rows without it count as 1. */
  quantity?: number
  /** Optional merch/food browse category (migration 0030). */
  catalog_category?: MarketplaceCatalogCategory | null
  /** Optional fulfillment mode: instant pickup (default) or pre-order. */
  fulfillment_mode?: MarketplaceFulfillmentMode | null
  /** Optional size/colorway variants with per-variant stock counts. */
  variants?: MarketplaceVariant[] | null
  created_at: string
  updated_at: string
  deleted_at: string | null
  sync_status: MarketplaceSyncStatus
}

export const MARKETPLACE_GROUPS: { value: 'all' | MarketplaceGroup; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'basketball', label: 'Basketball' },
  { value: 'gym', label: 'Gym' },
]

export const BASKETBALL_CATEGORIES = [
  'Shoes & Sneakers',
  'Basketballs',
  'Jerseys & Apparel',
  'Hoops & Nets',
  'Bags & Accessories',
] as const

export const GYM_CATEGORIES = [
  'Weights & Dumbbells',
  'Benches & Racks',
  'Bands & Conditioning',
  'Recovery & Mobility',
] as const

export const MARKETPLACE_CATEGORIES: Record<MarketplaceGroup, readonly string[]> = {
  basketball: BASKETBALL_CATEGORIES,
  gym: GYM_CATEGORIES,
}

export const ALL_MARKETPLACE_CATEGORIES: readonly string[] = [...BASKETBALL_CATEGORIES, ...GYM_CATEGORIES]

export const CONDITIONS: { value: MarketplaceCondition; label: string }[] = [
  { value: 'new', label: 'New' },
  { value: 'like_new', label: 'Like New' },
  { value: 'good', label: 'Good' },
  { value: 'fair', label: 'Fair' },
]

export const MAX_LISTING_PHOTOS = 4
export const PHOTO_MAX_EDGE = 900
export const PHOTO_JPEG_QUALITY = 0.78
export const LISTING_TITLE_MAX = 80
export const LISTING_DESCRIPTION_MAX = 1200
export const LISTING_LOCATION_MAX = 80

export function groupForCategory(category: string): MarketplaceGroup | null {
  if ((BASKETBALL_CATEGORIES as readonly string[]).includes(category)) return 'basketball'
  if ((GYM_CATEGORIES as readonly string[]).includes(category)) return 'gym'
  return null
}

export function groupLabel(group: MarketplaceGroup): string {
  return group === 'gym' ? 'Gym' : 'Basketball'
}

export function conditionLabel(c: MarketplaceCondition | string): string {
  return CONDITIONS.find((x) => x.value === c)?.label ?? 'Good'
}

export function isCondition(v: unknown): v is MarketplaceCondition {
  return v === 'new' || v === 'like_new' || v === 'good' || v === 'fair'
}

export function isGroup(v: unknown): v is MarketplaceGroup {
  return v === 'basketball' || v === 'gym'
}

/** ₦45,000 (whole naira, thousands separators). */
export function formatPriceNgn(price: number): string {
  const n = Number.isFinite(price) ? Math.max(0, Math.round(price)) : 0
  return '₦' + n.toLocaleString('en-US')
}

/** Parses a typed price like "45,000" or "₦45000" into a number (NaN when empty/invalid). */
export function parsePriceInput(raw: string): number {
  const cleaned = raw.replace(/[^\d.]/g, '')
  if (!cleaned) return NaN
  return Number(cleaned)
}

/**
 * Normalises a phone number to international digits (no +).
 * Strips spaces, dashes, parentheses and dots; "+234..." and "00234..." lose their prefix;
 * an 11-digit Nigerian local number starting with 0 (0803..., 081..., 090..., 070...)
 * becomes 234 + the remaining 10 digits.
 */
export function normalizePhone(phone: string | null | undefined): string {
  let s = (phone ?? '').trim().replace(/[\s\-().]/g, '')
  if (s.startsWith('+')) s = s.slice(1)
  else if (s.startsWith('00')) s = s.slice(2)
  s = s.replace(/\D/g, '')
  if (/^0\d{10}$/.test(s)) s = '234' + s.slice(1)
  return s
}

/** True when the number has enough digits to be dialled / messaged. */
export function isUsablePhone(phone: string | null | undefined): boolean {
  const n = normalizePhone(phone)
  return n.length >= 7 && n.length <= 15
}

/** Stock for a listing; legacy listings saved before quantity existed count as 1. */
export function listingQuantity(l: { quantity?: number | null }): number {
  const q = l.quantity
  if (q === undefined || q === null || !Number.isFinite(Number(q))) return 1
  return Math.max(0, Math.floor(Number(q)))
}

export function isMarketplaceCatalogCategory(v: unknown): v is MarketplaceCatalogCategory {
  return v === 'food' || v === 'merch'
}

export function isFulfillmentMode(v: unknown): v is MarketplaceFulfillmentMode {
  return v === 'instant_pickup' || v === 'preorder'
}

/** Normalise stored variants into unique { id, label, stock } rows. */
export function normalizeMarketplaceVariants(raw: unknown): MarketplaceVariant[] {
  if (!Array.isArray(raw)) return []
  const out: MarketplaceVariant[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    const id = typeof rec.id === 'string' ? rec.id.trim() : ''
    if (!id || seen.has(id)) continue
    const size = typeof rec.size === 'string' && rec.size.trim() ? rec.size.trim() : null
    const colorway = typeof rec.colorway === 'string' && rec.colorway.trim() ? rec.colorway.trim() : null
    const label = (typeof rec.label === 'string' && rec.label.trim())
      || [size ? 'Size ' + size : null, colorway].filter(Boolean).join(' · ')
      || id
    const stockNum = Number(rec.stock)
    const stock = Number.isFinite(stockNum) ? Math.max(0, Math.floor(stockNum)) : 0
    seen.add(id)
    out.push({ id, label, size, colorway, stock })
  }
  return out
}

export function listingVariants(l: { variants?: MarketplaceVariant[] | null }): MarketplaceVariant[] {
  return normalizeMarketplaceVariants(l.variants)
}

/** Total stock across variants (or legacy quantity when there are no variants). */
export function listingTotalStock(l: { quantity?: number | null; variants?: MarketplaceVariant[] | null }): number {
  const variants = listingVariants(l)
  if (variants.length > 0) return variants.reduce((sum, v) => sum + v.stock, 0)
  return listingQuantity(l)
}

export function isSoldOut(l: { quantity?: number | null; status: MarketplaceStatus; variants?: MarketplaceVariant[] | null }): boolean {
  if (l.status === 'sold') return true
  return listingTotalStock(l) === 0
}

/** Detail sheet stock label. */
export function stockLabel(l: { quantity?: number | null; status: MarketplaceStatus; variants?: MarketplaceVariant[] | null }): string {
  if (isSoldOut(l)) return 'Sold out'
  const variants = listingVariants(l)
  if (variants.length > 0) {
    const total = variants.reduce((sum, v) => sum + v.stock, 0)
    return total + ' in stock · ' + variants.length + ' variant' + (variants.length === 1 ? '' : 's')
  }
  const q = listingQuantity(l)
  return q > 1 ? 'Bulk · ' + q.toLocaleString('en-US') + ' available' : '1 available'
}

/** Browse category for the Food & Drinks / Merch pills; legacy listings are inferred from title/category. */
export function catalogCategoryOf(l: Pick<MarketplaceListing, 'catalog_category' | 'category' | 'title'>): MarketplaceCatalogCategory | null {
  if (isMarketplaceCatalogCategory(l.catalog_category)) return l.catalog_category
  const hay = (l.title + ' ' + l.category).toLowerCase()
  if (/\b(food|drink|drinks|snack|snacks|juice|water|shawarma|suya|puff|chapman|zobo|small chops|rice|chicken)\b/.test(hay)) return 'food'
  if (/\b(merch|tee|t-shirt|tshirt|shirt|jersey|apparel|hoodie|cap|shorts|socks|tank)\b/.test(hay)) return 'merch'
  return null
}

/** Status badge shown on merch cards per selected variant / fulfillment mode. */
export function variantStockBadgeLabel(stock: number, fulfillmentMode?: MarketplaceFulfillmentMode | null): 'Sold out' | 'Pre-order' | 'In stock' {
  if (stock <= 0) return 'Sold out'
  return fulfillmentMode === 'preorder' ? 'Pre-order' : 'In stock'
}

/** Pickup QR line, e.g. "1× goodStat Launch Tee — Size L". */
export function pickupLine(qty: number, title: string, variantLabel?: string | null): string {
  const cleanTitle = title.trim()
  const cleanVariant = variantLabel?.trim()
  return qty + '× ' + cleanTitle + (cleanVariant ? ' — ' + cleanVariant : '')
}

/** Normalises server/local order item arrays; legacy single-line orders map to one line. */
export function localOrderItems(order: {
  items?: LocalMarketplaceOrderItem[] | null
  listing_id?: string
  listing_title: string
  variant_id?: string | null
  variant_label?: string | null
  qty: number
  unit_price_ngn: number
  fulfillment_mode?: MarketplaceFulfillmentMode | null
}): LocalMarketplaceOrderItem[] {
  if (Array.isArray(order.items) && order.items.length > 0) return order.items
  return [{
    listing_id: order.listing_id ?? '',
    listing_title: order.listing_title,
    variant_id: order.variant_id ?? null,
    variant_label: order.variant_label ?? null,
    qty: order.qty,
    unit_price_ngn: order.unit_price_ngn,
    fulfillment_mode: order.fulfillment_mode ?? 'instant_pickup',
  }]
}

/** All pickup QR lines for an order, each with exact variant/size. */
export function pickupLinesForOrder(order: {
  items?: LocalMarketplaceOrderItem[] | null
  listing_id?: string
  listing_title: string
  variant_id?: string | null
  variant_label?: string | null
  qty: number
  unit_price_ngn: number
  fulfillment_mode?: MarketplaceFulfillmentMode | null
}): string[] {
  return localOrderItems(order).map((line) => pickupLine(line.qty, line.listing_title, line.variant_label))
}

/** Pickup code scanned by the vendor: GSM|<order_id>|<reference>. */
export function buildPickupCode(orderId: string, reference: string): string {
  return 'GSM|' + orderId + '|' + reference
}

export const BULK_QUANTITY_CHIPS = [1, 10, 20, 50, 100, 200] as const
export const MAX_LISTING_QUANTITY = 100000

export function whatsAppMessage(title: string, price: number, quantity?: number | null): string {
  const q = listingQuantity({ quantity })
  if (q > 1) return 'Hi, is the ' + title.trim() + ' (' + formatPriceNgn(price) + ', qty: ' + q + ') on goodStat Marketplace still available?'
  return 'Hi, is ' + title.trim() + ' (' + formatPriceNgn(price) + ') on goodStat Marketplace still available?'
}

export function buildWhatsAppUrl(phone: string, title: string, price: number, quantity?: number | null): string {
  return 'https://wa.me/' + normalizePhone(phone) + '?text=' + encodeURIComponent(whatsAppMessage(title, price, quantity))
}

export function buildTelUrl(phone: string): string {
  const raw = (phone ?? '').trim()
  const digits = normalizePhone(raw)
  // Keep a leading + for already-international numbers; Nigerian local numbers become +234.
  return 'tel:+' + digits
}

export type MarketplaceSort = 'newest' | 'price_asc' | 'price_desc'

export interface MarketplaceFilter {
  group?: 'all' | MarketplaceGroup
  category?: string | null
  /** Browse pill filter: All / Food & Drinks / Merch. */
  browse?: 'all' | MarketplaceCatalogCategory
  search?: string
  sort?: MarketplaceSort
  hideSold?: boolean
}

/** Client-side filter/sort over locally stored listings (no network). */
export function filterListings<T extends MarketplaceListing>(listings: T[], f: MarketplaceFilter): T[] {
  const q = (f.search ?? '').trim().toLowerCase()
  const terms = q.split(/\s+/).filter(Boolean)
  const out = listings.filter((l) => {
    if (l.deleted_at) return false
    if (f.hideSold && isSoldOut(l)) return false
    if (f.group && f.group !== 'all' && l.group !== f.group) return false
    if (f.browse && f.browse !== 'all' && catalogCategoryOf(l) !== f.browse) return false
    if (f.category && l.category !== f.category) return false
    if (terms.length) {
      const hay = [l.title, l.description ?? '', l.location, l.category, groupLabel(l.group), l.seller_name ?? '', conditionLabel(l.condition)]
        .join(' ')
        .toLowerCase()
      if (!terms.every((t) => hay.includes(t))) return false
    }
    return true
  })
  const sort = f.sort ?? 'newest'
  return out.sort((a, b) => {
    if (sort === 'price_asc') return a.price_ngn - b.price_ngn || b.created_at.localeCompare(a.created_at)
    if (sort === 'price_desc') return b.price_ngn - a.price_ngn || b.created_at.localeCompare(a.created_at)
    return b.created_at.localeCompare(a.created_at)
  })
}

export function timeAgo(iso: string, now = Date.now()): string {
  const diff = now - Date.parse(iso)
  const m = Math.round(diff / 60000)
  if (!Number.isFinite(m) || m < 1) return 'Just now'
  if (m < 60) return m + 'm ago'
  const h = Math.round(m / 60)
  if (h < 24) return h + 'h ago'
  const d = Math.round(h / 24)
  if (d < 7) return d + 'd ago'
  return new Date(iso).toLocaleDateString()
}

/**
 * Compresses a picked image to a max 900px edge JPEG (~0.78 quality) data URL so
 * listings stay lightweight in local Dexie storage. Falls back to the original
 * file as a data URL when canvas decoding is unavailable.
 */
export async function compressListingPhoto(file: Blob, maxEdge = PHOTO_MAX_EDGE, quality = PHOTO_JPEG_QUALITY): Promise<string> {
  const readAsDataUrl = () => new Promise<string>((resolve, reject) => {
    const fr = new FileReader()
    fr.onload = () => resolve(String(fr.result))
    fr.onerror = () => reject(fr.error ?? new Error('Could not read photo'))
    fr.readAsDataURL(file)
  })
  try {
    const source = await loadImageSource(file)
    const w = source.width
    const h = source.height
    if (!w || !h) return await readAsDataUrl()
    const scale = Math.min(1, maxEdge / Math.max(w, h))
    const tw = Math.max(1, Math.round(w * scale))
    const th = Math.max(1, Math.round(h * scale))
    const canvas = document.createElement('canvas')
    canvas.width = tw
    canvas.height = th
    const ctx = canvas.getContext('2d')
    if (!ctx) return await readAsDataUrl()
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, tw, th)
    ctx.drawImage(source.image, 0, 0, tw, th)
    source.close?.()
    const url = canvas.toDataURL('image/jpeg', quality)
    return url.startsWith('data:image/jpeg') ? url : await readAsDataUrl()
  } catch {
    return await readAsDataUrl()
  }
}

async function loadImageSource(file: Blob): Promise<{ image: CanvasImageSource; width: number; height: number; close?: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file)
      return { image: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() }
    } catch { /* fall through to <img> */ }
  }
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('Could not decode photo'))
      el.src = url
    })
    return { image: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) }
  } catch (e) {
    URL.revokeObjectURL(url)
    throw e
  }
}
