import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

export type SubscriptionStatus = 'free' | 'active' | 'past_due' | 'canceled'
export type PlanOfferCode =
  | 'hooper_pro_monthly'
  | 'hooper_pro_quarterly'
  | 'hooper_pro_yearly'
  | 'organizer_event_pass'
  | 'organizer_pro_monthly'

export interface ServerPlanOffer {
  code: PlanOfferCode
  group: 'hooper_pro' | 'organizer'
  amountKobo: number
  billingMode: 'recurring' | 'one_time'
  durationDays: number | null
  envPlanKey?: 'PAYSTACK_PLAN_HOOPER_MONTHLY' | 'PAYSTACK_PLAN_ORGANIZER_MONTHLY'
}

export const PAYSTACK_PLAN_AMOUNT_KOBO = 150_000 // Default Hooper Pro Monthly: ₦1,500/month
export const PAYSTACK_CURRENCY = 'NGN'

/** Event ticket prices in kobo. Mirrors `src/lib/tickets.ts`; never trust client-supplied amounts. */
export type EventTicketPriceType = 'SPECTATOR_REG' | 'SPECTATOR_VIP' | 'SNACK_PACK'
export const EVENT_TICKET_PRICES_KOBO: Record<EventTicketPriceType, number> = {
  SPECTATOR_REG: 100_000,
  SPECTATOR_VIP: 250_000,
  SNACK_PACK: 200_000,
}
export const EVENT_SNACK_PACK_ADDON_KOBO = 200_000

export interface EventTicketPriceFields {
  ticket_price_reg_ngn?: number | null
  ticket_price_vip_ngn?: number | null
  ticket_price_snack_ngn?: number | null
}

/** Per-event ticket prices in kobo. Null when the event row is missing valid prices. */
export function eventTicketPricesKoboStrict(ev?: EventTicketPriceFields | null): Record<EventTicketPriceType, number> | null {
  // 0 is a valid (free) price; null means "not configured".
  const reg = typeof ev?.ticket_price_reg_ngn === 'number' && Number.isFinite(ev.ticket_price_reg_ngn) && ev.ticket_price_reg_ngn >= 0
    ? Math.round(ev.ticket_price_reg_ngn * 100) : null
  const vip = typeof ev?.ticket_price_vip_ngn === 'number' && Number.isFinite(ev.ticket_price_vip_ngn) && ev.ticket_price_vip_ngn >= 0
    ? Math.round(ev.ticket_price_vip_ngn * 100) : null
  const snack = typeof ev?.ticket_price_snack_ngn === 'number' && Number.isFinite(ev.ticket_price_snack_ngn) && ev.ticket_price_snack_ngn >= 0
    ? Math.round(ev.ticket_price_snack_ngn * 100) : null
  if (reg === null || vip === null || snack === null) return null
  return { SPECTATOR_REG: reg, SPECTATOR_VIP: vip, SNACK_PACK: snack }
}

export function isValidCheckoutEmail(value: unknown): boolean {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  return trimmed.length >= 5 && trimmed.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
}

export function isValidNigerianPhone(value: unknown): boolean {
  if (typeof value !== 'string') return false
  const digits = value.trim().replace(/[\s()-]/g, '')
  return /^(?:\+234|234|0)[789][01]\d{8}$/.test(digits)
}

/**
 * Server-side price for a spectator / fuel-pack ticket, in kobo.
 * Returns null for unsupported ticket types (e.g. TEAM passes are priced from the DB registration row).
 */
export function resolveEventTicketAmountKobo(
  ticketType: unknown,
  hasSnackPack: unknown,
  prices: Record<EventTicketPriceType, number>,
): number | null {
  if (ticketType !== 'SPECTATOR_REG' && ticketType !== 'SPECTATOR_VIP' && ticketType !== 'SNACK_PACK') return null
  let amount = prices[ticketType]
  if (ticketType !== 'SNACK_PACK' && hasSnackPack === true) amount += prices.SNACK_PACK
  return amount
}

export type PaystackCheckoutProduct = 'subscription' | 'event_ticket' | 'event_team_registration' | 'marketplace_order'

export const MAX_TICKETS_PER_TIER_PER_ORDER = 100

export interface TicketOrderItem {
  tier: EventTicketPriceType
  qty: number
}

export function isPurchasableTicketTier(value: unknown): value is EventTicketPriceType {
  return value === 'SPECTATOR_REG' || value === 'SPECTATOR_VIP' || value === 'SNACK_PACK'
}

export function normalizeTicketOrderItems(
  raw: unknown,
  maxPerTier: number = MAX_TICKETS_PER_TIER_PER_ORDER,
): { ok: true; items: TicketOrderItem[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: 'Add at least one ticket to your order.' }
  if (raw.length > 3) return { ok: false, error: 'Too many ticket types in one order.' }
  const limit = Number.isFinite(maxPerTier) ? Math.max(1, Math.min(100, Math.floor(maxPerTier))) : MAX_TICKETS_PER_TIER_PER_ORDER
  const seen = new Set<string>()
  const items: TicketOrderItem[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') return { ok: false, error: 'Invalid ticket item.' }
    const rec = entry as Record<string, unknown>
    if (!isPurchasableTicketTier(rec.tier)) return { ok: false, error: 'Unknown ticket tier.' }
    if (seen.has(rec.tier)) return { ok: false, error: 'Duplicate ticket tier in order.' }
    if (typeof rec.qty !== 'number' || !Number.isInteger(rec.qty) || rec.qty < 1 || rec.qty > limit) {
      return { ok: false, error: 'Each ticket tier must be between 1 and ' + limit + '.' }
    }
    seen.add(rec.tier)
    items.push({ tier: rec.tier, qty: rec.qty })
  }
  return { ok: true, items }
}

export function computeTicketOrderTotalKobo(
  items: readonly TicketOrderItem[],
  prices: Record<EventTicketPriceType, number>,
): number {
  return items.reduce((sum, item) => sum + prices[item.tier] * item.qty, 0)
}

export function expandTicketOrderUnits(items: readonly TicketOrderItem[]): EventTicketPriceType[] {
  const units: EventTicketPriceType[] = []
  for (const item of items) {
    for (let i = 0; i < item.qty; i++) units.push(item.tier)
  }
  return units
}

/** Deterministic UUID per unit of a paid order so webhook/verify retries never duplicate passes. */
export function deterministicTicketId(reference: string, index: number): string {
  const h = createHash('sha256').update('goodstat-ticket:' + reference + ':' + index).digest('hex')
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20, 32)].join('-')
}

/**
 * Shared ticket-issuance helper used by both the webhook store and checkout
 * lookups. Paid path (insert_only: false, default) keeps existing upsert
 * semantics so existing webhook idempotency tests keep passing. Free path
 * sets insert_only: true — 23505 means "already exists", verify ownership,
 * return existing id. Never overwrites an issued pass (would regenerate
 * HMAC/payload, invalidate a shown QR, and reset redemption flags).
 */
export async function issueVerifiedEventTicketWithSupabase(
  sb: SupabaseClient<any, any, any, any, any>,
  input: EventTicketWebhookMeta & {
    paystack_reference: string | null
    ticket_id?: string
    order_id?: string | null
    payment_reference?: string | null
    issuance_source_override?: 'paystack_verified' | 'free_verified'
    payment_method_override?: 'paystack' | 'free'
    insert_only?: boolean
  },
): Promise<{ ticket_id: string } | null> {
  const ticketId = input.ticket_id ?? randomUUID()
  const hmacSecret = randomBytes(16).toString('hex')
  const message = 'GS|' + input.event_id + '|' + ticketId + '|' + input.ticket_type
  const payloadHmac = createHmac('sha256', hmacSecret).update(message).digest('hex')
  const payload = message + '|' + payloadHmac
  const amount = Math.max(0, Math.round(input.amount_ngn || 0))
  const isFree = input.issuance_source_override === 'free_verified' || (input.issuance_source_override === undefined && amount === 0)
  const source = input.issuance_source_override ?? (isFree ? 'free_verified' : 'paystack_verified')
  const method = input.payment_method_override ?? (isFree ? 'free' : 'paystack')
  const paymentRef = input.payment_reference ?? input.paystack_reference
  const row = {
    id: ticketId,
    event_id: input.event_id,
    user_id: input.user_id ?? null,
    registration_id: input.registration_id ?? null,
    attendee_name: input.attendee_name,
    attendee_email: input.attendee_email ?? null,
    ticket_type: input.ticket_type,
    has_snack_pack: Boolean(input.has_snack_pack || input.ticket_type === 'SNACK_PACK'),
    amount_ngn: amount,
    payment_status: 'paid',
    payment_method: method,
    payment_reference: paymentRef,
    paystack_reference: input.paystack_reference,
    order_id: input.order_id ?? null,
    issuance_source: source,
    issued_by: null,
    issued_at: new Date().toISOString(),
    audit_note: isFree ? 'free order' : 'paystack charge.success',
    hmac_secret: hmacSecret,
    payload_hmac: payloadHmac,
    payload,
    gate_checked_in: false,
    snack_redeemed: false,
    gate_redemption_synced: false,
    snack_redemption_synced: false,
    gate_conflict: false,
    snack_conflict: false,
  }
  if (input.insert_only) {
    const { error } = await sb.from('tickets').insert(row)
    if (!error) return { ticket_id: ticketId }
    if ((error as { code?: string }).code !== '23505') return null
    const { data: existing, error: readErr } = await sb
      .from('tickets')
      .select('id, event_id, payment_reference, ticket_type')
      .eq('id', ticketId)
      .maybeSingle()
    if (readErr || !existing) return null
    const ex = existing as { id: string; event_id: string; payment_reference: string | null; ticket_type: string }
    if (ex.event_id !== input.event_id) return null
    if (ex.payment_reference !== paymentRef) return null
    if (ex.ticket_type !== input.ticket_type) return null
    return { ticket_id: ex.id }
  }
  if (input.ticket_id) {
    const { error: idErr } = await sb.from('tickets').upsert(row, { onConflict: 'id' }).select('id').maybeSingle()
    if (idErr) return null
    return { ticket_id: ticketId }
  }
  const { error } = await sb.from('tickets').upsert(row, { onConflict: 'paystack_reference' }).select('id').maybeSingle()
  if (error) {
    const ins = await sb.from('tickets').insert(row).select('id').maybeSingle()
    if (ins.error) return null
    return { ticket_id: String(ins.data?.id ?? ticketId) }
  }
  return { ticket_id: ticketId }
}

export const MAX_MARKETPLACE_ORDER_QTY = 20
const MAX_MARKETPLACE_ORDER_ITEMS_UNITS = 50

export type MarketplaceFulfillmentMode = 'instant_pickup' | 'preorder'

export interface MarketplaceVariantServer {
  id: string
  label: string
  stock: number
}

export interface MarketplaceListingLookup {
  id: string
  title: string
  price_ngn: number
  status: string | null
  quantity?: number | null
  variants?: unknown
  fulfillment_mode?: string | null
  seller_user_id?: string | null
  deleted_at?: string | null
  catalog_category?: string | null
}

export interface MarketplaceOrderItemInfo {
  listing_id: string
  listing_title: string
  variant_id: string | null
  variant_label: string | null
  qty: number
  unit_price_ngn: number
  amount_kobo: number
  fulfillment_mode: string
}

export interface MarketplaceOrderInfo {
  order_id: string
  reference: string
  listing_id: string
  listing_title: string
  variant_id: string | null
  variant_label: string | null
  qty: number
  unit_price_ngn: number
  total_kobo: number
  fulfillment_mode: string
  status: string
  items: MarketplaceOrderItemInfo[]
  event_id: string | null
  pickup_note: string | null
}

/** Normalises the listing `variants` jsonb into [{ id, label, stock }]. */
export function normalizeMarketplaceVariants(raw: unknown): MarketplaceVariantServer[] {
  if (!Array.isArray(raw)) return []
  const out: MarketplaceVariantServer[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    const id = typeof rec.id === 'string' ? rec.id.trim() : ''
    if (!id || seen.has(id)) continue
    const label = (typeof rec.label === 'string' && rec.label.trim())
      || [rec.size, rec.colorway].filter((v) => typeof v === 'string' && String(v).trim()).join(' / ')
      || id
    const stockNum = Number(rec.stock)
    const stock = Number.isFinite(stockNum) ? Math.max(0, Math.floor(stockNum)) : 0
    seen.add(id)
    out.push({ id, label: label.slice(0, 120), stock })
  }
  return out
}

export function normalizeMarketplaceOrderItems(raw: unknown): MarketplaceOrderItemInfo[] {
  if (!Array.isArray(raw)) return []
  const out: MarketplaceOrderItemInfo[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    const listingId = typeof rec.listing_id === 'string' ? rec.listing_id : ''
    if (!listingId) continue
    const qtyNum = Number(rec.qty ?? 1)
    const unitNum = Number(rec.unit_price_ngn ?? 0)
    const qty = Number.isFinite(qtyNum) && qtyNum > 0 ? Math.floor(qtyNum) : 1
    const unit = Number.isFinite(unitNum) && unitNum > 0 ? Math.round(unitNum) : 0
    const amount = Number(rec.amount_kobo)
    out.push({
      listing_id: listingId,
      listing_title: String(rec.listing_title ?? rec.title ?? ''),
      variant_id: typeof rec.variant_id === 'string' && rec.variant_id ? rec.variant_id : null,
      variant_label: typeof rec.variant_label === 'string' && rec.variant_label ? rec.variant_label : null,
      qty,
      unit_price_ngn: unit,
      amount_kobo: Number.isFinite(amount) && amount > 0 ? Math.round(amount) : unit * qty * 100,
      fulfillment_mode: rec.fulfillment_mode === 'preorder' ? 'preorder' : 'instant_pickup',
    })
  }
  return out
}

function marketplaceOrderInfoFromRpc(data: unknown): MarketplaceOrderInfo | undefined {
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null
  if (!row || typeof row.order_id !== 'string') return undefined
  const listingId = String(row.listing_id ?? '')
  const variantId = typeof row.variant_id === 'string' ? row.variant_id : null
  const variantLabel = typeof row.variant_label === 'string' ? row.variant_label : null
  const qty = Number(row.qty ?? 1)
  const unitPrice = Number(row.unit_price_ngn ?? 0)
  const fulfillmentMode = String(row.fulfillment_mode ?? 'instant_pickup')
  let items = normalizeMarketplaceOrderItems(row.items)
  if (items.length === 0 && listingId) {
    items = [{
      listing_id: listingId,
      listing_title: String(row.listing_title ?? ''),
      variant_id: variantId,
      variant_label: variantLabel,
      qty: Number.isFinite(qty) && qty > 0 ? qty : 1,
      unit_price_ngn: Number.isFinite(unitPrice) ? unitPrice : 0,
      amount_kobo: Number(row.total_kobo ?? 0),
      fulfillment_mode: fulfillmentMode === 'preorder' ? 'preorder' : 'instant_pickup',
    }]
  }
  return {
    order_id: row.order_id,
    reference: String(row.reference ?? ''),
    listing_id: listingId,
    listing_title: String(row.listing_title ?? ''),
    variant_id: variantId,
    variant_label: variantLabel,
    qty: Number.isFinite(qty) && qty > 0 ? qty : 1,
    unit_price_ngn: Number.isFinite(unitPrice) ? unitPrice : 0,
    total_kobo: Number(row.total_kobo ?? 0),
    fulfillment_mode: fulfillmentMode,
    status: String(row.status ?? 'pending'),
    items,
    event_id: typeof row.event_id === 'string' ? row.event_id : null,
    pickup_note: typeof row.pickup_note === 'string' ? row.pickup_note : null,
  }
}

function legacyTicketOrderItems(ticketType: string, hasSnackPack: boolean): TicketOrderItem[] | null {
  if (!isPurchasableTicketTier(ticketType)) return null
  const items: TicketOrderItem[] = [{ tier: ticketType, qty: 1 }]
  if (ticketType !== 'SNACK_PACK' && hasSnackPack) items.push({ tier: 'SNACK_PACK', qty: 1 })
  return items
}



export const PAYSTACK_REQUEST_TIMEOUT_MS = 8_000
export const SUPABASE_SERVICE_ROLE_ERROR =
  'SUPABASE_SERVICE_ROLE_KEY is not a service-role key (looks like an anon/publishable key). Copy the service_role secret from Supabase → Project Settings → API into Vercel environment variables.'

/** True when the key is a real service-role/secret key (never an anon/publishable key). */
export function isServiceRoleKey(key: unknown): boolean {
  if (typeof key !== 'string' || !key.trim()) return false
  const trimmed = key.trim()
  if (trimmed.startsWith('sb_secret_')) return true
  if (trimmed.startsWith('sb_publishable_')) return false
  const parts = trimmed.split('.')
  if (parts.length !== 3) return false
  try {
    const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')) as { role?: string }
    return payload?.role === 'service_role'
  } catch {
    return false
  }
}

/** AbortController-based timeout compatible with Node/Vercel runtimes. */
function withAbortTimeout(ms: number): { signal?: AbortSignal; cancel: () => void } {
  if (typeof AbortController === 'undefined') return { signal: undefined, cancel: () => {} }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  return { signal: controller.signal, cancel: () => clearTimeout(timer) }
}

const PERMANENT_TEAM_PAYMENT_ERRORS = [
  'division_full',
  'already_paid',
  'registration_refunded',
  'registration_not_found',
  'duplicate_payment_reference',
  'payment_confirmation_forbidden',
  'invalid_payment_reference',
  'authentication_required',
]

function isPermanentTeamPaymentError(message: string): boolean {
  return PERMANENT_TEAM_PAYMENT_ERRORS.some((code) => message.includes(code))
}

async function claimWebhookEventSafely(
  store: WebhookStore,
  entry: { event_key: string; reference: string | null; event: string; user_id: string | null },
): Promise<{ ok: true; claimed: boolean } | { ok: false }> {
  if (!store.claimWebhookEvent) return { ok: true, claimed: true }
  try {
    return { ok: true, claimed: await store.claimWebhookEvent(entry) }
  } catch {
    return { ok: false }
  }
}

async function releaseWebhookEventSafely(store: WebhookStore, eventKey: string): Promise<void> {
  try {
    await store.releaseWebhookEvent?.(eventKey)
  } catch {
    /* best-effort: a stale claim can still be recovered by reconciliation */
  }
}



export const PLAN_CATALOG: Record<PlanOfferCode, ServerPlanOffer> = {
  hooper_pro_monthly: {
    code: 'hooper_pro_monthly',
    group: 'hooper_pro',
    amountKobo: 150_000,
    billingMode: 'recurring',
    durationDays: 30,
    envPlanKey: 'PAYSTACK_PLAN_HOOPER_MONTHLY',
  },
  hooper_pro_quarterly: {
    code: 'hooper_pro_quarterly',
    group: 'hooper_pro',
    amountKobo: 400_000,
    billingMode: 'one_time',
    durationDays: 90,
  },
  hooper_pro_yearly: {
    code: 'hooper_pro_yearly',
    group: 'hooper_pro',
    amountKobo: 1_200_000,
    billingMode: 'one_time',
    durationDays: 365,
  },
  organizer_event_pass: {
    code: 'organizer_event_pass',
    group: 'organizer',
    amountKobo: 1_000_000,
    billingMode: 'one_time',
    durationDays: null,
  },
  organizer_pro_monthly: {
    code: 'organizer_pro_monthly',
    group: 'organizer',
    amountKobo: 1_500_000,
    billingMode: 'recurring',
    durationDays: 30,
    envPlanKey: 'PAYSTACK_PLAN_ORGANIZER_MONTHLY',
  },
}

export interface PaystackEnv {
  PAYSTACK_SECRET_KEY?: string
  PAYSTACK_PLAN_CODE?: string
  PAYSTACK_PLAN_HOOPER_MONTHLY?: string
  PAYSTACK_PLAN_ORGANIZER_MONTHLY?: string
  SUPABASE_URL?: string
  VITE_SUPABASE_URL?: string
  SUPABASE_SERVICE_ROLE_KEY?: string
  VITE_SUPABASE_ANON_KEY?: string
  APP_URL?: string
  VERCEL_URL?: string
  NODE_ENV?: string
}

/** Resolves a client-supplied plan_code strictly against the server-side catalog (defaults to hooper_pro_monthly for initialize). */
export function resolvePlanOffer(raw: unknown): ServerPlanOffer | null {
  if (raw === undefined || raw === null || raw === '') {
    return PLAN_CATALOG.hooper_pro_monthly
  }
  if (typeof raw !== 'string') return null
  const key = raw.trim() as PlanOfferCode
  return Object.prototype.hasOwnProperty.call(PLAN_CATALOG, key) ? PLAN_CATALOG[key] : null
}

/** Strictly resolves a webhook's plan offer from metadata.plan_code OR Paystack's data.plan.plan_code env mapping. Never silently defaults. */
export function resolveWebhookPlanOffer(
  metadataPlanCode: unknown,
  paystackPlanCode: unknown,
  env?: Pick<PaystackEnv, 'PAYSTACK_PLAN_HOOPER_MONTHLY' | 'PAYSTACK_PLAN_ORGANIZER_MONTHLY' | 'PAYSTACK_PLAN_CODE'>,
): ServerPlanOffer | null {
  if (typeof metadataPlanCode === 'string' && metadataPlanCode.trim()) {
    const key = metadataPlanCode.trim() as PlanOfferCode
    return Object.prototype.hasOwnProperty.call(PLAN_CATALOG, key) ? PLAN_CATALOG[key] : null
  }
  if (typeof paystackPlanCode === 'string' && paystackPlanCode.trim()) {
    const psCode = paystackPlanCode.trim()
    if (env?.PAYSTACK_PLAN_ORGANIZER_MONTHLY && psCode === env.PAYSTACK_PLAN_ORGANIZER_MONTHLY) {
      return PLAN_CATALOG.organizer_pro_monthly
    }
    if (
      (env?.PAYSTACK_PLAN_HOOPER_MONTHLY && psCode === env.PAYSTACK_PLAN_HOOPER_MONTHLY) ||
      (env?.PAYSTACK_PLAN_CODE && psCode === env.PAYSTACK_PLAN_CODE)
    ) {
      return PLAN_CATALOG.hooper_pro_monthly
    }
  }
  return null
}

export type PaystackPlanCodes = Pick<PaystackEnv, 'PAYSTACK_PLAN_HOOPER_MONTHLY' | 'PAYSTACK_PLAN_ORGANIZER_MONTHLY' | 'PAYSTACK_PLAN_CODE'>

const BILLING_SETTINGS_TIMEOUT_MS = 3_000

function nonEmptyPlanCode(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

/** Reads current plan codes on every call so database changes apply without a redeploy. */
export async function loadPaystackPlanCodes(env: PaystackEnv): Promise<PaystackPlanCodes> {
  const fallback: PaystackPlanCodes = {
    PAYSTACK_PLAN_HOOPER_MONTHLY: env.PAYSTACK_PLAN_HOOPER_MONTHLY || env.PAYSTACK_PLAN_CODE || undefined,
    PAYSTACK_PLAN_ORGANIZER_MONTHLY: env.PAYSTACK_PLAN_ORGANIZER_MONTHLY || undefined,
    PAYSTACK_PLAN_CODE: env.PAYSTACK_PLAN_CODE || undefined,
  }
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceRoleKey) return fallback
  const supabaseUrl = env.SUPABASE_URL ?? env.VITE_SUPABASE_URL

  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const warn = (reason: string) => {
    console.warn('[paystack] Could not read billing_settings; using environment plan codes (' + reason + ').')
    return fallback
  }
  try {
    if (!supabaseUrl) return warn('Supabase URL missing')
    const sb = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        resolve(null)
      }, BILLING_SETTINGS_TIMEOUT_MS)
    })
    const result = await Promise.race([
      sb.from('billing_settings')
        .select('hooper_monthly_plan_code, organizer_monthly_plan_code')
        .eq('id', 1)
        .abortSignal(controller.signal)
        .maybeSingle(),
      timeout,
    ])
    if (!result) {
      controller.abort()
      return warn('timeout')
    }
    if (result.error) return warn(result.error.code || 'database error')
    const dbHooper = nonEmptyPlanCode(result.data?.hooper_monthly_plan_code)
    const dbOrganizer = nonEmptyPlanCode(result.data?.organizer_monthly_plan_code)
    return {
      PAYSTACK_PLAN_HOOPER_MONTHLY: dbHooper ?? fallback.PAYSTACK_PLAN_HOOPER_MONTHLY,
      PAYSTACK_PLAN_ORGANIZER_MONTHLY: dbOrganizer ?? fallback.PAYSTACK_PLAN_ORGANIZER_MONTHLY,
      // Keep legacy recognition only when the database has not replaced the Hooper plan.
      PAYSTACK_PLAN_CODE: dbHooper ? undefined : fallback.PAYSTACK_PLAN_CODE,
    }
  } catch {
    return warn(controller.signal.aborted ? 'timeout' : 'database error')
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * Verifies the x-paystack-signature header using HMAC-SHA512 + timingSafeEqual.
 * Always pass the raw unparsed request body bytes/string.
 */
export function verifyPaystackSignature(
  rawBody: string | Buffer,
  signatureHeader: string | string[] | undefined,
  secretKey: string,
): boolean {
  if (!secretKey || !signatureHeader) return false
  const sig = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader
  if (!sig || !/^[0-9a-f]+$/i.test(sig)) return false

  const expectedHex = createHmac('sha512', secretKey).update(rawBody).digest('hex')
  const expectedBuf = Buffer.from(expectedHex, 'hex')
  const actualBuf = Buffer.from(sig, 'hex')
  if (expectedBuf.length !== actualBuf.length) return false
  return timingSafeEqual(expectedBuf, actualBuf)
}

/**
 * Maps Paystack subscription/charge webhook events to subscription status.
 * Returns null for events that do not change subscription state.
 */
export function mapPaystackEventToStatus(event: string): SubscriptionStatus | null {
  switch (event) {
    case 'charge.success':
    case 'subscription.create':
      return 'active'
    case 'subscription.disable':
    case 'subscription.not_renew':
      return 'canceled'
    case 'invoice.payment_failed':
      return 'past_due'
    default:
      return null
  }
}

export interface PaystackWebhookPayload {
  event?: string
  data?: {
    id?: string | number
    reference?: string
    amount?: number
    currency?: string
    paid_at?: string
    created_at?: string
    createdAt?: string
    subscription_code?: string
    customer?: {
      email?: string
      customer_code?: string
    }
    metadata?: {
      user_id?: string
      plan_code?: string
      [key: string]: unknown
    }
    plan?: {
      plan_code?: string
    }
  }
}

export interface ExtractedWebhookUpdate {
  event: string
  event_key: string
  reference: string | null
  group: 'hooper_pro' | 'organizer'
  plan_code: PlanOfferCode
  billing_mode: 'recurring' | 'one_time'
  duration_days: number | null
  subscription_status: SubscriptionStatus
  plan_tier: 'free' | 'pro'
  pro_expires_at: string | null
  organizer_status: SubscriptionStatus | null
  organizer_expires_at: string | null
  organizer_event_credits_delta: number
  user_id: string | null
  email: string | null
  paystack_customer_code: string | null
  paystack_subscription_code: string | null
  event_timestamp: string | null
}

function addDaysFromMs(baseMs: number, days: number): string {
  return new Date(baseMs + days * 86_400_000).toISOString()
}

/**
 * Extracts and validates a billing update from a Paystack webhook payload.
 * Strictly requires a recognized plan_code (via metadata.plan_code or data.plan.plan_code)
 * and strict NGN currency + finite amount >= offer.amountKobo on charge.success.
 */
export function extractWebhookUpdate(
  payload: PaystackWebhookPayload,
  env?: Pick<PaystackEnv, 'PAYSTACK_PLAN_HOOPER_MONTHLY' | 'PAYSTACK_PLAN_ORGANIZER_MONTHLY' | 'PAYSTACK_PLAN_CODE'>,
): ExtractedWebhookUpdate | null {
  const event = typeof payload?.event === 'string' ? payload.event : ''
  const status = mapPaystackEventToStatus(event)
  if (!status) return null

  const data = payload.data ?? {}

  const offer = resolveWebhookPlanOffer(data.metadata?.plan_code, data.plan?.plan_code, env)
  if (!offer) return null

  if (event === 'charge.success') {
    if (typeof data.currency !== 'string' || data.currency.trim().toUpperCase() !== PAYSTACK_CURRENCY) {
      return null
    }
    if (typeof data.amount !== 'number' || !Number.isFinite(data.amount) || data.amount < offer.amountKobo) {
      return null
    }
  } else if (typeof data.currency === 'string' && data.currency.trim().toUpperCase() !== PAYSTACK_CURRENCY) {
    return null
  }

  const userId = typeof data.metadata?.user_id === 'string' && data.metadata.user_id.trim() ? data.metadata.user_id.trim() : null
  const email = typeof data.customer?.email === 'string' && data.customer.email.trim() ? data.customer.email.trim().toLowerCase() : null
  const customerCode = typeof data.customer?.customer_code === 'string' && data.customer.customer_code.trim() ? data.customer.customer_code.trim() : null
  const subscriptionCode = typeof data.subscription_code === 'string' && data.subscription_code.trim() ? data.subscription_code.trim() : null
  const reference = typeof data.reference === 'string' && data.reference.trim() ? data.reference.trim() : null
  const rawTs = data.paid_at ?? data.created_at ?? data.createdAt
  const eventTimestamp = typeof rawTs === 'string' && !Number.isNaN(Date.parse(rawTs)) ? new Date(rawTs).toISOString() : null
  const anchorMs = eventTimestamp ? Date.parse(eventTimestamp) : Date.now()

  const idPart = reference ?? (data.id !== undefined ? String(data.id) : null) ?? subscriptionCode ?? userId ?? email ?? 'anon'
  const eventKey = reference
    ? `${event}:${reference}`
    : `${event}:${idPart}:${eventTimestamp ?? 'no_ts'}:${offer.code}`

  const isOrganizer = offer.group === 'organizer'
  const isEventPass = offer.code === 'organizer_event_pass'

  const proExpiresAt =
    !isOrganizer && status === 'active' && offer.billingMode === 'one_time' && offer.durationDays
      ? addDaysFromMs(anchorMs, offer.durationDays)
      : null

  const organizerExpiresAt =
    isOrganizer && !isEventPass && status === 'active' && offer.billingMode === 'one_time' && offer.durationDays
      ? addDaysFromMs(anchorMs, offer.durationDays)
      : null

  return {
    event,
    event_key: eventKey,
    reference,
    group: offer.group,
    plan_code: offer.code,
    billing_mode: offer.billingMode,
    duration_days: offer.durationDays,
    subscription_status: status,
    plan_tier: !isOrganizer && status === 'active' ? 'pro' : 'free',
    pro_expires_at: proExpiresAt,
    organizer_status: isOrganizer && !isEventPass ? status : null,
    organizer_expires_at: organizerExpiresAt,
    organizer_event_credits_delta: isEventPass && event === 'charge.success' ? 1 : 0,
    user_id: userId,
    email,
    paystack_customer_code: customerCode,
    paystack_subscription_code: subscriptionCode,
    event_timestamp: eventTimestamp,
  }
}

/**
 * Guard against out-of-order webhook deliveries: if the profile already has a
 * strictly newer subscription_updated_at timestamp than the incoming event, ignore it.
 */
export function shouldApplyWebhookUpdate(
  currentUpdatedAt: string | null | undefined,
  incomingEventTimestamp: string | null | undefined,
): boolean {
  if (!currentUpdatedAt || !incomingEventTimestamp) return true
  const curMs = Date.parse(currentUpdatedAt)
  const incMs = Date.parse(incomingEventTimestamp)
  if (Number.isNaN(curMs) || Number.isNaN(incMs)) return true
  return incMs >= curMs
}

function normalizeOrigin(raw: string | undefined): string | null {
  if (!raw || !raw.trim()) return null
  const val = raw.trim()
  const withScheme = /^https?:\/\//i.test(val) ? val : 'https://' + val
  try {
    return new URL(withScheme).origin
  } catch {
    return null
  }
}

/**
 * Validates callback_url against configured Vercel app origins (APP_URL and VERCEL_URL,
 * plus localhost in non-production) to prevent open redirects via Paystack checkout
 * initialization.
 */
export function sanitizeCallbackUrl(
  rawCallbackUrl: unknown,
  env?: PaystackEnv,
  fallbackPath = '/profile?billing=callback',
): string | undefined {
  const allowedOrigins = new Set<string>()
  for (const candidate of [env?.APP_URL, env?.VERCEL_URL]) {
    const origin = normalizeOrigin(candidate)
    if (origin) allowedOrigins.add(origin)
  }

  const isProd = env?.NODE_ENV === 'production'
  const fallbackOrigin = [...allowedOrigins][0]

  if (typeof rawCallbackUrl === 'string' && rawCallbackUrl.trim()) {
    try {
      const parsed = new URL(rawCallbackUrl.trim())
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'
        if (allowedOrigins.has(parsed.origin) || (!isProd && isLocal)) {
          return parsed.toString()
        }
      }
    } catch {
      // fall through to safe fallback
    }
  }

  if (!fallbackOrigin) return undefined
  return fallbackOrigin + (fallbackPath.startsWith('/') ? fallbackPath : '/' + fallbackPath)
}

export interface InitValidationResult {
  ok: true
  bearerToken: string
  offer: ServerPlanOffer
  paystackPlanCode?: string
  callbackUrl?: string
}
export interface InitValidationError {
  ok: false
  status: number
  code: string
  error: string
}

export function validateInitializeRequest(input: {
  method?: string
  authHeader?: string | string[]
  paystackSecretKey?: string
  paystackPlanCode?: string
  paystackPlanEnv?: Partial<Record<'PAYSTACK_PLAN_HOOPER_MONTHLY' | 'PAYSTACK_PLAN_ORGANIZER_MONTHLY' | 'PAYSTACK_PLAN_CODE', string>>
  supabaseUrl?: string
  supabaseKey?: string
  planCode?: unknown
  callbackUrl?: unknown
  env?: PaystackEnv
}): InitValidationResult | InitValidationError {
  if (input.method !== 'POST') {
    return { ok: false, status: 405, code: 'METHOD_NOT_ALLOWED', error: 'Use POST.' }
  }
  if (!input.paystackSecretKey) {
    return {
      ok: false,
      status: 503,
      code: 'PAYSTACK_NOT_CONFIGURED',
      error: 'Paystack is not configured yet. Set PAYSTACK_SECRET_KEY in Vercel environment variables.',
    }
  }
  if (!input.supabaseUrl || !input.supabaseKey) {
    return {
      ok: false,
      status: 503,
      code: 'SUPABASE_NOT_CONFIGURED',
      error: 'Supabase environment variables are not configured on the server. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel.',
    }
  }
  if (!isServiceRoleKey(input.supabaseKey)) {
    return {
      ok: false,
      status: 503,
      code: 'SUPABASE_SERVICE_ROLE_KEY_INVALID',
      error: SUPABASE_SERVICE_ROLE_ERROR,
    }
  }
  const offer = resolvePlanOffer(input.planCode)
  if (!offer) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PLAN_CODE',
      error: 'Unknown plan_code requested.',
    }
  }

  const rawAuth = Array.isArray(input.authHeader) ? input.authHeader[0] : input.authHeader
  const match = rawAuth?.match(/^Bearer\s+(.+)$/i)
  if (!match || !match[1].trim()) {
    return { ok: false, status: 401, code: 'UNAUTHORIZED', error: 'Missing Authorization Bearer token.' }
  }

  const callbackUrl = sanitizeCallbackUrl(input.callbackUrl, input.env)

  // Attach recurring Paystack plan code when configured; cleanly falls back to one-time charge otherwise.
  let resolvedPlanCode: string | undefined
  if (offer.billingMode === 'recurring' && offer.envPlanKey) {
    const envMap = input.paystackPlanEnv ?? {}
    resolvedPlanCode =
      envMap[offer.envPlanKey] ||
      (offer.code === 'hooper_pro_monthly' ? (envMap.PAYSTACK_PLAN_CODE || input.paystackPlanCode) : undefined) ||
      undefined
  }

  return {
    ok: true,
    bearerToken: match[1].trim(),
    offer,
    paystackPlanCode: resolvedPlanCode,
    callbackUrl,
  }
}

export interface HandlerHttpResult {
  status: number
  body: Record<string, unknown>
}

export interface VerifiedPaystackUser {
  id: string
  email: string
}

export interface EventTicketLookupEvent extends EventTicketPriceFields {
  id: string
  status: string | null
  event_date?: string | null
  deleted_at?: string | null
  archived_at?: string | null
  ticket_cap_reg?: number | null
  ticket_cap_vip?: number | null
  ticket_cap_snack?: number | null
  max_tickets_per_order?: number | null
  registration_closes_at?: string | null
  roster_locks_at?: string | null
}

export interface EventRegistrationLookupRow {
  id: string
  event_id: string
  user_id: string | null
  amount_ngn: number
  payment_status: string
  payment_reference?: string | null
  player_name?: string
}

export interface TeamRegistrationLookupRow {
  id: string
  event_id: string
  division: string
  delegate_user_id: string | null
  amount_ngn: number | null
  payment_status: string
  captain_email?: string | null
  captain_phone?: string | null
  payment_reference?: string | null
}

export interface EventTicketOrderRow {
  order_id: string
  reference: string
  event_id: string
  user_id: string
  status: string
  items: Array<{ tier: string; qty: number; unit_kobo?: number; amount_kobo?: number }>
  total_kobo: number
}

export interface OrderTicketRow {
  id: string
  event_id: string
  ticket_type: string
  payment_reference: string | null
  payment_status: string
  deleted_at: string | null
}

export interface ConfirmTeamRpcResult {
  ok: boolean
  error?: string
}

export interface UpdateRegistrationFreeResult {
  ok: boolean
  conflict?: boolean
  current_payment_status?: string
  current_payment_reference?: string | null
  error?: string
}

export interface TeamCheckoutEligibility {
  eligible: boolean
  block_reason: string | null
  amount_ngn?: number | null
}

/** Server-side lookups used by event product checkout initialization (injectable for tests). */
export interface EventCheckoutLookups {
  getEvent(eventId: string): Promise<EventTicketLookupEvent | null>
  getEventRegistration(registrationId: string): Promise<EventRegistrationLookupRow | null>
  getTeamRegistration(registrationId: string): Promise<TeamRegistrationLookupRow | null>
  /** Current entry fee for a division (null = not configured). Used when a registration's
   *  snapshotted amount_ngn is null but the division fee has since been set. */
  getDivisionEntryFee?(eventId: string, division: string): Promise<number | null | undefined>
  checkTeamCheckoutEligibility(registrationId: string): Promise<TeamCheckoutEligibility | null>
  /** Persist required captain contact for a pending team registration. */
  updateTeamRegistrationContact?(registrationId: string, email: string, phone: string): Promise<void>
  /** Atomically reserve stock for a multi-ticket order (row-locked RPC). */
  reserveTicketOrder?(input: {
    reference: string
    order_id: string
    event_id: string
    user_id: string
    items: TicketOrderItem[]
    total_kobo: number
  }): Promise<{ ok: boolean; error?: string }>
  /** Confirm a paid order's reservation (row-locked RPC; idempotent for replays). */
  completeTicketOrder?(input: { reference: string }): Promise<{ ok: boolean; reason?: string; duplicate?: boolean }>
  /** Marketplace listing lookup (price, stock, variants) for server-side pricing. */
  getMarketplaceListing?(listingId: string): Promise<MarketplaceListingLookup | null>
  /** Atomically validate variant stock + reserve a marketplace order (one or more items). */
  reserveMarketplaceOrder?(input: {
    reference: string
    buyer_user_id: string
    items: { listing_id: string; variant_id: string | null; qty: number }[]
    buyer_name: string
    event_id?: string | null
    pickup_note?: string | null
  }): Promise<{ ok: boolean; error?: string }>
  /** Read an existing ticket order by reference (for free-order replay/reconcile). */
  getEventTicketOrderByReference?(reference: string): Promise<EventTicketOrderRow | null>
  /** Read existing tickets for an order_id (for free-order reconcile). */
  listTicketsByOrderId?(orderId: string): Promise<OrderTicketRow[]>
  /** Issue a ticket row (shared helper, supports insert_only + explicit free fields). */
  issueVerifiedEventTicket?(input: EventTicketWebhookMeta & {
    paystack_reference: string | null
    ticket_id?: string
    order_id?: string | null
    payment_reference?: string | null
    issuance_source_override?: 'paystack_verified' | 'free_verified'
    payment_method_override?: 'paystack' | 'free'
    insert_only?: boolean
  }): Promise<{ ticket_id: string } | null>
  /** Confirm a team registration via the transactional RPC (service-role). */
  confirmEventTeamRegistrationPayment?(input: {
    registration_id: string
    payment_reference: string
    amount_ngn?: number
  }): Promise<ConfirmTeamRpcResult>
  /** Mark a legacy event_registration free-paid via conditional direct update. */
  updateEventRegistrationFreePaid?(input: {
    registration_id: string
    payment_reference: string
  }): Promise<UpdateRegistrationFreeResult>
}

function createSupabaseEventLookups(supabaseUrl: string, serviceRoleKey: string): EventCheckoutLookups {
  const sb = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } })
  return {
    async getEvent(eventId) {
      const { data, error } = await sb
        .from('events')
        .select('id, status, event_date, deleted_at, archived_at, ticket_cap_reg, ticket_cap_vip, ticket_cap_snack, ticket_price_reg_ngn, ticket_price_vip_ngn, ticket_price_snack_ngn, max_tickets_per_order')
        .eq('id', eventId)
        .maybeSingle()
      if (error || !data) return null
      return data as EventTicketLookupEvent
    },
    async getEventRegistration(registrationId) {
      const { data, error } = await sb
        .from('event_registrations')
        .select('id, event_id, user_id, amount_ngn, payment_status, payment_reference, player_name')
        .eq('id', registrationId)
        .maybeSingle()
      if (error || !data) return null
      return data as EventRegistrationLookupRow
    },
    async getTeamRegistration(registrationId) {
      const { data, error } = await sb
        .from('event_team_registrations')
        .select('*')
        .eq('id', registrationId)
        .maybeSingle()
      if (error || !data) return null
      return data as TeamRegistrationLookupRow
    },
    async getDivisionEntryFee(eventId, division) {
      const { data, error } = await sb
        .from('event_divisions')
        .select('entry_fee_ngn')
        .eq('event_id', eventId)
        .eq('division', division)
        .maybeSingle()
      if (error || !data) return null
      return data.entry_fee_ngn ?? null
    },
    async updateTeamRegistrationContact(registrationId, email, phone) {
      try {
        await sb
          .from('event_team_registrations')
          .update({ captain_email: email, captain_phone: phone })
          .eq('id', registrationId)
      } catch {
        /* stored on create; best-effort refresh for legacy pending rows */
      }
    },
    async checkTeamCheckoutEligibility(registrationId) {
      const { data, error } = await sb.rpc('check_event_team_checkout_eligibility', {
        p_registration_id: registrationId,
      })
      if (error) return null
      const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null
      if (!row) return null
      return {
        eligible: Boolean(row.eligible),
        block_reason: typeof row.block_reason === 'string' ? row.block_reason : null,
        amount_ngn: typeof row.amount_ngn === 'number' ? row.amount_ngn : null,
      }
    },
    async reserveTicketOrder(input) {
      const { data, error } = await sb.rpc('reserve_event_ticket_order', {
        p_reference: input.reference,
        p_order_id: input.order_id,
        p_event_id: input.event_id,
        p_user_id: input.user_id,
        p_items: input.items,
        p_total_kobo: input.total_kobo,
      })
      if (error) return { ok: false, error: error.message || 'reserve_failed' }
      const row = (Array.isArray(data) ? data[0] : data) as { ok?: boolean; error?: string } | null
      if (row && row.ok === false) return { ok: false, error: row.error ?? 'reserve_failed' }
      return { ok: true }
    },
    async completeTicketOrder(input) {
      const { data, error } = await sb.rpc('complete_event_ticket_order', { p_reference: input.reference })
      if (error) return { ok: false, reason: error.message || 'complete_failed' }
      const row = (Array.isArray(data) ? data[0] : data) as { ok?: boolean; reason?: string; duplicate?: boolean } | null
      if (!row) return { ok: true }
      return {
        ok: row.ok !== false,
        reason: typeof row.reason === 'string' ? row.reason : undefined,
        duplicate: Boolean(row.duplicate),
      }
    },
    async getMarketplaceListing(listingId) {
      const { data, error } = await sb
        .from('marketplace_listings')
        .select('id, title, price_ngn, status, quantity, variants, fulfillment_mode, seller_user_id, deleted_at, catalog_category')
        .eq('id', listingId)
        .maybeSingle()
      if (error || !data) return null
      return data as MarketplaceListingLookup
    },
    async reserveMarketplaceOrder(input) {
      const { data, error } = await sb.rpc('reserve_marketplace_order_items', {
        p_reference: input.reference,
        p_buyer_user_id: input.buyer_user_id,
        p_items: input.items,
        p_buyer_name: input.buyer_name,
        p_event_id: input.event_id ?? null,
        p_pickup_note: input.pickup_note ?? null,
      })
      if (error) return { ok: false, error: error.message || 'reserve_failed' }
      const row = (Array.isArray(data) ? data[0] : data) as { ok?: boolean; error?: string } | null
      if (row && row.ok === false) return { ok: false, error: row.error ?? 'reserve_failed' }
      return { ok: true }
    },
    async getEventTicketOrderByReference(reference) {
      const { data, error } = await sb
        .from('event_ticket_orders')
        .select('order_id, reference, event_id, user_id, status, items, total_kobo')
        .eq('reference', reference)
        .maybeSingle()
      if (error || !data) return null
      return data as EventTicketOrderRow
    },
    async listTicketsByOrderId(orderId) {
      const { data, error } = await sb
        .from('tickets')
        .select('id, event_id, ticket_type, payment_reference, payment_status, deleted_at')
        .eq('order_id', orderId)
      if (error) return []
      return (data ?? []) as OrderTicketRow[]
    },
    async issueVerifiedEventTicket(input) {
      return issueVerifiedEventTicketWithSupabase(sb, input)
    },
    async confirmEventTeamRegistrationPayment(input) {
      const { error } = await sb.rpc('confirm_event_team_payment', {
        p_registration_id: input.registration_id,
        p_payment_reference: input.payment_reference,
        p_amount_ngn: input.amount_ngn ?? null,
      })
      if (error) return { ok: false, error: error.message }
      return { ok: true }
    },
    async updateEventRegistrationFreePaid(input) {
      const { data, error } = await sb
        .from('event_registrations')
        .update({
          payment_status: 'paid',
          payment_method: 'free',
          payment_reference: input.payment_reference,
          paid_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', input.registration_id)
        .eq('payment_status', 'pending')
        .select('id, payment_status, payment_reference')
        .maybeSingle()
      if (error) return { ok: false, error: error.message }
      if (data) return { ok: true }
      const { data: current } = await sb
        .from('event_registrations')
        .select('payment_status, payment_reference')
        .eq('id', input.registration_id)
        .maybeSingle()
      const cur = current as { payment_status?: string; payment_reference?: string | null } | null
      return {
        ok: false,
        conflict: true,
        current_payment_status: cur?.payment_status,
        current_payment_reference: cur?.payment_reference ?? null,
      }
    },
  }
}

function mergeEventLookups(
  provided: Partial<EventCheckoutLookups> | undefined,
  supabaseUrl: string,
  serviceRoleKey: string | undefined,
  needed: (keyof EventCheckoutLookups)[],
): EventCheckoutLookups | null {
  const missing = needed.filter((key) => !provided || typeof provided[key] !== 'function')
  if (missing.length === 0) return provided as EventCheckoutLookups
  if (!serviceRoleKey) return null
  const merged: Record<string, unknown> = { ...createSupabaseEventLookups(supabaseUrl, serviceRoleKey) }
  if (provided) {
    for (const key of Object.keys(provided) as (keyof EventCheckoutLookups)[]) {
      const fn = provided[key]
      if (typeof fn === 'function') merged[key] = fn
    }
  }
  return merged as unknown as EventCheckoutLookups
}

function readBearerToken(authHeader: string | string[] | undefined): string | null {
  const rawAuth = Array.isArray(authHeader) ? authHeader[0] : authHeader
  const match = rawAuth?.match(/^Bearer\s+(.+)$/i)
  if (!match || !match[1].trim()) return null
  return match[1].trim()
}

function eventIsOpen(event: EventTicketLookupEvent): boolean {
  if (!event || event.deleted_at || event.archived_at || event.status !== 'open') return false
  if (event.event_date) {
    const ms = Date.parse(event.event_date)
    if (!Number.isNaN(ms) && ms <= Date.now()) return false
  }
  const now = Date.now()
  if (event.registration_closes_at) {
    const ms = Date.parse(event.registration_closes_at)
    if (!Number.isNaN(ms) && ms <= now) return false
  }
  if (event.roster_locks_at) {
    const ms = Date.parse(event.roster_locks_at)
    if (!Number.isNaN(ms) && ms <= now) return false
  }
  return true
}

async function verifySupabaseUser(
  input: { verifyUser?: (token: string, supabaseUrl: string, supabaseKey: string) => Promise<{ id: string; email: string } | null> },
  supabaseUrl: string,
  supabaseKey: string,
  token: string,
): Promise<VerifiedPaystackUser | null> {
  if (input.verifyUser) return input.verifyUser(token, supabaseUrl, supabaseKey)
  const sb = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false } })
  const { data, error } = await sb.auth.getUser(token)
  if (error || !data.user || !data.user.email) return null
  return { id: data.user.id, email: data.user.email }
}

export interface PaystackCheckoutRecord {
  reference: string
  user_id: string
  product: PaystackCheckoutProduct
  product_ref: string | null
  amount_kobo: number
  metadata: Record<string, unknown>
}

export function generatePaystackReference(): string {
  return 'gs_' + randomUUID().replace(/-/g, '')
}

/** Records a checkout row for reconciliation/diagnostics. Best-effort so a missing table cannot block checkout. */
async function recordPaystackCheckout(env: PaystackEnv, record: PaystackCheckoutRecord): Promise<void> {
  const url = env.SUPABASE_URL ?? env.VITE_SUPABASE_URL
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !isServiceRoleKey(key)) return
  try {
    const sb = createClient(url, key!, { auth: { persistSession: false, autoRefreshToken: false } })
    const { error } = await sb.from('paystack_checkouts').insert({
      reference: record.reference,
      user_id: record.user_id,
      product: record.product,
      product_ref: record.product_ref,
      amount_kobo: record.amount_kobo,
      metadata: record.metadata,
    })
    if (error && (error as { code?: string }).code !== '23505') {
      console.warn('[paystack] Could not record checkout for reconciliation:', error.message || (error as { code?: string }).code)
    }
  } catch (err) {
    console.warn('[paystack] Could not record checkout for reconciliation:', err instanceof Error ? err.message : 'unknown')
  }
}

async function logPaymentAnomalySafely(
  store: WebhookStore,
  entry: { reference: string; product: string; reason: string; user_id: string | null; amount_kobo: number | null; metadata?: Record<string, unknown> },
): Promise<void> {
  try {
    await store.logPaymentAnomaly?.(entry)
  } catch {
    /* anomaly logging must never block payment processing */
  }
}

async function markCheckoutCompletedSafely(store: WebhookStore, reference: string | null | undefined): Promise<void> {
  if (!reference) return
  try {
    await store.markCheckoutCompleted?.(reference)
  } catch {
    /* best-effort */
  }
}

async function initializePaystackTransaction(args: {
  secretKey: string
  payload: Record<string, unknown>
  fetchImpl?: typeof fetch
  extraBody?: Record<string, unknown>
  checkout?: { env: PaystackEnv; record: PaystackCheckoutRecord; recordFn?: (env: PaystackEnv, record: PaystackCheckoutRecord) => Promise<void> }
}): Promise<HandlerHttpResult> {
  if (args.checkout) await (args.checkout.recordFn ?? recordPaystackCheckout)(args.checkout.env, args.checkout.record)
  const doFetch = args.fetchImpl ?? fetch
  const timeout = withAbortTimeout(PAYSTACK_REQUEST_TIMEOUT_MS)
  let psRes: Response
  try {
    psRes = await doFetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + args.secretKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(args.payload),
      signal: timeout.signal,
    })
  } catch {
    const timedOut = Boolean(timeout.signal?.aborted)
    return {
      status: timedOut ? 504 : 502,
      body: {
        code: timedOut ? 'PAYSTACK_TIMEOUT' : 'PAYSTACK_UNREACHABLE',
        error: timedOut
          ? 'Paystack did not respond in time. Please try again.'
          : 'Could not reach Paystack. Check your connection and try again.',
      },
    }
  } finally {
    timeout.cancel()
  }

  const psJson = (await psRes.json().catch(() => ({}))) as {
    status?: boolean
    message?: string
    data?: { authorization_url?: string; access_code?: string; reference?: string; free?: boolean }
  }

  if (!psRes.ok || !psJson.status || !psJson.data?.authorization_url) {
    // A free (₦0) checkout intentionally has no Paystack authorization URL.
    if (psJson.data?.free === true) {
      return {
        status: 200,
        body: { ok: true, free: true, reference: psJson.data.reference, amount_kobo: 0 },
      }
    }
    return {
      status: 502,
      body: {
        code: 'PAYSTACK_INIT_FAILED',
        error: psJson.message ?? 'Paystack failed to initialize transaction.',
      },
    }
  }

  return {
    status: 200,
    body: {
      authorization_url: psJson.data.authorization_url,
      access_code: psJson.data.access_code,
      reference: psJson.data.reference,
      ...(args.extraBody ?? {}),
      amount_kobo: args.payload.amount,
    },
  }
}

const PAYSTACK_NOT_CONFIGURED_ERROR =
  'Paystack is not configured yet. Set PAYSTACK_SECRET_KEY in Vercel environment variables.'

function completeErrorToResponse(reason: string): HandlerHttpResult {
  if (reason.includes('order_not_found')) return { status: 500, body: { code: 'ORDER_NOT_FOUND', error: 'Order integrity error.' } }
  if (reason.includes('order_failed')) return { status: 409, body: { code: 'ORDER_FAILED', error: 'This order could not be completed. Please start a new order.' } }
  if (reason.includes('order_abandoned')) return { status: 409, body: { code: 'ORDER_ABANDONED', error: 'This order was abandoned. Please start a new order.' } }
  if (reason.includes('event_closed')) return { status: 409, body: { code: 'EVENT_CLOSED', error: 'This event is not open for ticket sales.' } }
  if (reason.includes('invalid_items')) return { status: 400, body: { code: 'INVALID_TICKET_ITEMS', error: 'Invalid ticket selection.' } }
  if (reason.includes('insufficient_stock')) {
    const tier = reason.split(':')[1]?.trim()
    const tierName = tier === 'SPECTATOR_REG' ? 'Regular Spectator' : tier === 'SPECTATOR_VIP' ? 'VIP' : tier === 'SNACK_PACK' ? 'Fuel Pack' : 'ticket'
    return { status: 409, body: { code: 'INSUFFICIENT_STOCK', error: 'Not enough ' + tierName + ' tickets remaining.' } }
  }
  if (reason.includes('service_role_required')) return { status: 500, body: { code: 'SERVICE_ROLE_REQUIRED', error: 'Server configuration error.' } }
  return { status: 502, body: { code: 'COMPLETE_FAILED', error: 'Could not complete your order right now. Please try again.' } }
}

async function issueFreeTicketUnits(args: {
  items: TicketOrderItem[]
  attendeeNames: string[]
  reference: string
  orderId: string
  eventId: string
  userId: string
  buyerEmail: string
  lookups: EventCheckoutLookups
}): Promise<string[] | null> {
  if (!args.lookups.issueVerifiedEventTicket) return null
  const units = expandTicketOrderUnits(args.items)
  const ids: string[] = []
  for (let i = 0; i < units.length; i++) {
    const tier = units[i]
    const ticketId = deterministicTicketId(args.reference, i)
    let issued: { ticket_id: string } | null
    try {
      issued = await args.lookups.issueVerifiedEventTicket({
        event_id: args.eventId,
        ticket_type: tier,
        attendee_name: args.attendeeNames[i] ?? '',
        attendee_email: args.buyerEmail,
        amount_ngn: 0,
        has_snack_pack: tier === 'SNACK_PACK',
        registration_id: null,
        user_id: args.userId,
        paystack_reference: null,
        ticket_id: ticketId,
        order_id: args.orderId,
        payment_reference: args.reference,
        issuance_source_override: 'free_verified',
        payment_method_override: 'free',
        insert_only: true,
      })
    } catch {
      issued = null
    }
    if (!issued) return null
    ids.push(issued.ticket_id)
  }
  return ids
}

async function initializeEventTicketCheckout(args: {
  input: ProcessInitializeInput
  verifiedUser: VerifiedPaystackUser
  lookups: EventCheckoutLookups
}): Promise<HandlerHttpResult> {
  const { input, verifiedUser, lookups } = args
  const body = input.body
  const ticketType = typeof body.ticket_type === 'string' ? body.ticket_type.trim() : ''
  const attendeeNameRaw = typeof body.attendee_name === 'string' ? body.attendee_name.trim() : ''
  const buyerName = attendeeNameRaw.slice(0, 80) || verifiedUser.email.split('@')[0] || 'Player'
  const eventIdInput = typeof body.event_id === 'string' ? body.event_id.trim() : ''
  const buyerEmailRaw = typeof body.buyer_email === 'string'
    ? body.buyer_email.trim()
    : typeof body.attendee_email === 'string' ? body.attendee_email.trim() : ''
  const buyerEmail = buyerEmailRaw || verifiedUser.email
  if (!isValidCheckoutEmail(buyerEmail)) {
    return { status: 400, body: { code: 'INVALID_EMAIL', error: 'Enter a valid email address for your receipt and passes.' } }
  }

  if (ticketType === 'TEAM') {
    const registrationId = typeof body.registration_id === 'string' ? body.registration_id.trim() : ''
    if (!registrationId) {
      return { status: 400, body: { code: 'REGISTRATION_REQUIRED', error: 'registration_id is required for an event registration pass.' } }
    }
    const reg = await lookups.getEventRegistration(registrationId)
    if (!reg) {
      return { status: 404, body: { code: 'REGISTRATION_NOT_FOUND', error: 'Event registration not found.' } }
    }
    if (reg.user_id !== verifiedUser.id) {
      return { status: 403, body: { code: 'NOT_REGISTRATION_OWNER', error: 'You can only pay for your own event registration.' } }
    }
    const legacyFreeRef = 'free_event_registration:' + reg.id
    if (reg.payment_status === 'paid') {
      if (reg.payment_reference === legacyFreeRef && lookups.issueVerifiedEventTicket) {
        // Replay: issue any missing deterministic TEAM ticket, then return success
        const existingTickets = lookups.listTicketsByOrderId
          ? await lookups.listTicketsByOrderId(reg.id)
          : []
        const alreadyIssued = existingTickets.some(t => !t.deleted_at && t.ticket_type === 'TEAM' && t.payment_reference === legacyFreeRef)
        if (!alreadyIssued) {
          try {
            await lookups.issueVerifiedEventTicket({
              event_id: reg.event_id,
              ticket_type: 'TEAM',
              attendee_name: reg.player_name ?? '',
              attendee_email: buyerEmail,
              amount_ngn: 0,
              has_snack_pack: false,
              registration_id: reg.id,
              user_id: reg.user_id,
              paystack_reference: null,
              ticket_id: deterministicTicketId(legacyFreeRef, 0),
              order_id: null,
              payment_reference: legacyFreeRef,
              issuance_source_override: 'free_verified',
              payment_method_override: 'free',
              insert_only: true,
            })
          } catch { /* replay best-effort */ }
        }
        return {
          status: 200,
          body: {
            ok: true,
            free: true,
            reused: true,
            reference: legacyFreeRef,
            product: 'event_ticket',
            registration_id: reg.id,
            event_id: reg.event_id,
            amount_kobo: 0,
          },
        }
      }
      return { status: 409, body: { code: 'ALREADY_PAID', error: 'This registration is already paid.' } }
    }
    if (reg.payment_status === 'refunded') {
      return { status: 409, body: { code: 'REGISTRATION_REFUNDED', error: 'This registration was refunded.' } }
    }
    if (typeof reg.amount_ngn !== 'number' || !Number.isFinite(reg.amount_ngn)) {
      // null = division fee not configured yet → clear organizer-facing block
      return {
        status: 400,
        body: {
          code: 'FEE_NOT_CONFIGURED',
          error: 'The organizer has not set an entry fee for this division yet. Please contact them.',
        },
      }
    }
    if (reg.amount_ngn === 0) {
      const ev = await lookups.getEvent(reg.event_id)
      if (!ev) {
        return { status: 404, body: { code: 'EVENT_NOT_FOUND', error: 'Event not found.' } }
      }
      if (!eventIsOpen(ev)) {
        return { status: 409, body: { code: 'EVENT_CLOSED', error: 'This event is no longer open for registration payments.' } }
      }
      if (!lookups.updateEventRegistrationFreePaid) {
        return { status: 502, body: { code: 'REGISTRATION_UPDATE_FAILED', error: 'Could not confirm your registration. Please try again.' } }
      }
      const upd = await lookups.updateEventRegistrationFreePaid({
        registration_id: reg.id,
        payment_reference: legacyFreeRef,
      })
      if (!upd.ok) {
        if (upd.conflict) {
          if (upd.current_payment_status === 'paid' && upd.current_payment_reference === legacyFreeRef) {
            return {
              status: 200,
              body: {
                ok: true,
                free: true,
                reused: true,
                reference: legacyFreeRef,
                product: 'event_ticket',
                registration_id: reg.id,
                event_id: reg.event_id,
                amount_kobo: 0,
              },
            }
          }
          if (upd.current_payment_status === 'paid') {
            return { status: 409, body: { code: 'ALREADY_PAID', error: 'This registration is already paid.' } }
          }
          if (upd.current_payment_status === 'refunded') {
            return { status: 409, body: { code: 'REGISTRATION_REFUNDED', error: 'This registration was refunded.' } }
          }
        }
        return { status: 502, body: { code: 'REGISTRATION_UPDATE_FAILED', error: 'Could not confirm your registration. Please try again.' } }
      }
      if (!lookups.issueVerifiedEventTicket) {
        return { status: 502, body: { code: 'TICKET_ISSUANCE_FAILED', error: 'Could not issue your pass. Please contact the organizer.' } }
      }
      const ticketId = deterministicTicketId(legacyFreeRef, 0)
      let issued: { ticket_id: string } | null
      try {
        issued = await lookups.issueVerifiedEventTicket({
          event_id: reg.event_id,
          ticket_type: 'TEAM',
          attendee_name: reg.player_name ?? '',
          attendee_email: buyerEmail,
          amount_ngn: 0,
          has_snack_pack: false,
          registration_id: reg.id,
          user_id: reg.user_id,
          paystack_reference: null,
          ticket_id: ticketId,
          order_id: null,
          payment_reference: legacyFreeRef,
          issuance_source_override: 'free_verified',
          payment_method_override: 'free',
          insert_only: true,
        })
      } catch {
        issued = null
      }
      if (!issued) {
        return { status: 502, body: { code: 'TICKET_ISSUANCE_FAILED', error: 'Registration confirmed but pass issuance failed. Retry from the events page.' } }
      }
      return {
        status: 200,
        body: {
          ok: true,
          free: true,
          reused: false,
          reference: legacyFreeRef,
          ticket_id: issued.ticket_id,
          product: 'event_ticket',
          registration_id: reg.id,
          event_id: reg.event_id,
          amount_kobo: 0,
        },
      }
    }
    const ev = await lookups.getEvent(reg.event_id)
    if (!ev) {
      return { status: 404, body: { code: 'EVENT_NOT_FOUND', error: 'Event not found.' } }
    }
    if (!eventIsOpen(ev)) {
      return { status: 409, body: { code: 'EVENT_CLOSED', error: 'This event is no longer open for registration payments.' } }
    }
    const eventId = reg.event_id
    const amountNgn = Math.round(reg.amount_ngn)
    const amountKobo = amountNgn * 100
    const metadata: Record<string, unknown> = {
      product: 'event_ticket',
      event_id: eventId,
      ticket_type: 'TEAM',
      attendee_name: buyerName,
      attendee_email: buyerEmail,
      amount_ngn: amountNgn,
      has_snack_pack: false,
      registration_id: registrationId,
      user_id: verifiedUser.id,
    }
    const reference = generatePaystackReference()
    const payload: Record<string, unknown> = {
      email: verifiedUser.email,
      amount: amountKobo,
      currency: PAYSTACK_CURRENCY,
      reference,
      callback_url: sanitizeCallbackUrl(body.callback_url, input.env, '/events/' + eventId + '?payment=callback'),
      metadata,
    }
    return initializePaystackTransaction({
      secretKey: input.env.PAYSTACK_SECRET_KEY!,
      payload,
      fetchImpl: input.fetchImpl,
      extraBody: { product: 'event_ticket', ticket_type: 'TEAM', event_id: eventId },
      checkout: {
        env: input.env,
        recordFn: input.recordCheckout,
        record: {
          reference,
          user_id: verifiedUser.id,
          product: 'event_ticket',
          product_ref: registrationId,
          amount_kobo: amountKobo,
          metadata,
        },
      },
    })
  }

  // Multi-ticket order: body.items = [{ tier, qty }]. Legacy single-ticket body
  // (ticket_type + has_snack_pack) is accepted and normalised into the same order flow.
  let rawItems: unknown
  if (Array.isArray(body.items)) {
    rawItems = body.items
  } else {
    const legacy = legacyTicketOrderItems(ticketType, body.has_snack_pack === true)
    if (!legacy) {
      return { status: 400, body: { code: 'INVALID_TICKET_TYPE', error: 'Unknown ticket_type requested.' } }
    }
    rawItems = legacy
  }
  // Validate the structural shape first; the per-event order limit is enforced below
  // once the event row (the source of truth) has been fetched.
  const normalized = normalizeTicketOrderItems(rawItems)
  if (!normalized.ok) {
    return { status: 400, body: { code: 'INVALID_TICKET_ITEMS', error: normalized.error } }
  }
  const items = normalized.items
  if (!eventIdInput) {
    return { status: 400, body: { code: 'EVENT_REQUIRED', error: 'event_id is required for ticket checkout.' } }
  }
  const ev = await lookups.getEvent(eventIdInput)
  if (!ev) {
    return { status: 404, body: { code: 'EVENT_NOT_FOUND', error: 'Event not found.' } }
  }
  if (!eventIsOpen(ev)) {
    return { status: 409, body: { code: 'EVENT_CLOSED', error: 'This event is not open for ticket sales.' } }
  }
  const maxPerOrder = typeof ev.max_tickets_per_order === 'number' && Number.isFinite(ev.max_tickets_per_order) && ev.max_tickets_per_order >= 1
    ? Math.min(100, Math.floor(ev.max_tickets_per_order))
    : MAX_TICKETS_PER_TIER_PER_ORDER
  if (items.some((item) => item.qty > maxPerOrder)) {
    return { status: 400, body: { code: 'INVALID_TICKET_ITEMS', error: 'Each ticket tier must be between 1 and ' + maxPerOrder + '.' } }
  }
  const eventId = ev.id
  const ticketPrices = eventTicketPricesKoboStrict(ev)
  if (!ticketPrices) {
    return { status: 409, body: { code: 'EVENT_PRICING_UNAVAILABLE', error: 'Ticket prices are not configured for this event yet. Contact the organizer.' } }
  }
  const totalKobo = computeTicketOrderTotalKobo(items, ticketPrices)
  const totalItems = items.reduce((n, item) => n + item.qty, 0)

  // ── Free ticket path (totalKobo === 0) ─────────────────────────
  if (totalKobo === 0) {
    const rawNames = Array.isArray(body.attendee_names) ? body.attendee_names : []
    const idempotencyKeyRaw = typeof body.idempotency_key === 'string' ? body.idempotency_key.trim() : ''
    if (!idempotencyKeyRaw || !/^[A-Za-z0-9_-]{16,128}$/.test(idempotencyKeyRaw)) {
      return { status: 400, body: { code: 'IDEMPOTENCY_KEY_REQUIRED', error: 'Missing or invalid idempotency_key. Reopen checkout to retry.' } }
    }
    const sha = createHash('sha256').update(verifiedUser.id + '|' + eventId + '|' + idempotencyKeyRaw).digest('hex')
    const reference = 'free_ticket:' + sha.slice(0, 40)
    const orderId = reference

    const attendeeNames: string[] = []
    let nameIndex = 0
    for (const item of items) {
      for (let i = 0; i < item.qty; i++) {
        const custom = typeof rawNames[nameIndex] === 'string' ? String(rawNames[nameIndex]).trim() : ''
        attendeeNames.push((custom || buyerName).slice(0, 80))
        nameIndex++
      }
    }

    if (lookups.getEventTicketOrderByReference) {
      const existing = await lookups.getEventTicketOrderByReference(reference)
      if (existing) {
        const itemsMatch = Array.isArray(existing.items)
          && existing.items.length === items.length
          && existing.items.every((it, i) => it.tier === items[i].tier && it.qty === items[i].qty)
        if (existing.user_id !== verifiedUser.id || existing.event_id !== eventId || !itemsMatch || existing.total_kobo !== 0) {
          return { status: 409, body: { code: 'IDEMPOTENCY_CONFLICT', error: 'This idempotency key was used for a different order. Reopen checkout to start a new order.' } }
        }
        if (existing.status === 'failed') {
          return { status: 409, body: { code: 'ORDER_FAILED', error: 'This order could not be completed. Please start a new order.' } }
        }
        if (existing.status === 'abandoned') {
          return { status: 409, body: { code: 'ORDER_ABANDONED', error: 'This order was abandoned. Please start a new order.' } }
        }
        if (existing.status === 'pending') {
          if (!lookups.completeTicketOrder) {
            return { status: 502, body: { code: 'COMPLETE_FAILED', error: 'Could not complete your order. Please try again.' } }
          }
          const completion = await lookups.completeTicketOrder({ reference: existing.reference })
          if (!completion.ok) {
            const reason = completion.reason ?? 'complete_failed'
            if (reason.includes('order_not_found')) return { status: 500, body: { code: 'ORDER_NOT_FOUND', error: 'Order integrity error.' } }
            if (reason.includes('order_failed')) return { status: 409, body: { code: 'ORDER_FAILED', error: 'This order could not be completed. Please start a new order.' } }
            if (reason.includes('order_abandoned')) return { status: 409, body: { code: 'ORDER_ABANDONED', error: 'This order was abandoned. Please start a new order.' } }
            if (reason.includes('event_closed')) return { status: 409, body: { code: 'EVENT_CLOSED', error: 'This event is not open for ticket sales.' } }
            if (reason.includes('invalid_items')) return { status: 400, body: { code: 'INVALID_TICKET_ITEMS', error: 'Invalid ticket selection.' } }
            if (reason.includes('insufficient_stock')) {
              const tier = reason.split(':')[1]?.trim()
              const tierName = tier === 'SPECTATOR_REG' ? 'Regular Spectator' : tier === 'SPECTATOR_VIP' ? 'VIP' : tier === 'SNACK_PACK' ? 'Fuel Pack' : 'ticket'
              return { status: 409, body: { code: 'INSUFFICIENT_STOCK', error: 'Not enough ' + tierName + ' tickets remaining.' } }
            }
            if (reason.includes('service_role_required')) return { status: 500, body: { code: 'SERVICE_ROLE_REQUIRED', error: 'Server configuration error.' } }
            return { status: 502, body: { code: 'COMPLETE_FAILED', error: 'Could not complete your order right now. Please try again.' } }
          }
        }
        const existingTickets = lookups.listTicketsByOrderId
          ? await lookups.listTicketsByOrderId(existing.order_id)
          : []
        const presentIds = new Set(existingTickets.filter(t => !t.deleted_at && t.payment_status !== 'refunded').map(t => t.id))
        const units = expandTicketOrderUnits(items)
        const missing: Array<{ idx: number; tier: EventTicketPriceType }> = []
        for (let i = 0; i < units.length; i++) {
          const expected = deterministicTicketId(existing.reference, i)
          if (!presentIds.has(expected)) missing.push({ idx: i, tier: units[i] })
        }
        if (missing.length > 0) {
          if (!lookups.issueVerifiedEventTicket) {
            return { status: 502, body: { code: 'TICKET_ISSUANCE_FAILED', error: 'Could not issue tickets. Please try again.' } }
          }
          for (const m of missing) {
            const ticketId = deterministicTicketId(existing.reference, m.idx)
            let issued: { ticket_id: string } | null
            try {
              issued = await lookups.issueVerifiedEventTicket({
                event_id: existing.event_id,
                ticket_type: m.tier,
                attendee_name: attendeeNames[m.idx] ?? '',
                attendee_email: buyerEmail,
                amount_ngn: 0,
                has_snack_pack: m.tier === 'SNACK_PACK',
                registration_id: null,
                user_id: verifiedUser.id,
                paystack_reference: null,
                ticket_id: ticketId,
                order_id: existing.order_id,
                payment_reference: existing.reference,
                issuance_source_override: 'free_verified',
                payment_method_override: 'free',
                insert_only: true,
              })
            } catch { issued = null }
            if (!issued) {
              return { status: 502, body: { code: 'TICKET_ISSUANCE_FAILED', error: 'Could not issue tickets. Please try again.' } }
            }
          }
        }
        const finalTickets = lookups.listTicketsByOrderId
          ? await lookups.listTicketsByOrderId(existing.order_id)
          : []
        return {
          status: 200,
          body: {
            ok: true,
            free: true,
            reused: true,
            reference: existing.reference,
            order_id: existing.order_id,
            ticket_ids: finalTickets.filter(t => !t.deleted_at).map(t => t.id),
            product: 'event_ticket',
            kind: 'order',
            event_id: existing.event_id,
            items: items.map((item) => ({ tier: item.tier, qty: item.qty, unit_kobo: ticketPrices[item.tier], amount_kobo: ticketPrices[item.tier] * item.qty })),
            total_items: units.length,
            amount_kobo: 0,
          },
        }
      }
    }

    let reserved: { ok: boolean; error?: string }
    try {
      reserved = lookups.reserveTicketOrder
        ? await lookups.reserveTicketOrder({
            reference,
            order_id: orderId,
            event_id: eventId,
            user_id: verifiedUser.id,
            items,
            total_kobo: 0,
          })
        : { ok: false, error: 'stock_check_unavailable' }
    } catch {
      reserved = { ok: false, error: 'reserve_failed' }
    }
    if (!reserved.ok) {
      const errText = reserved.error ?? 'reserve_failed'
      if (errText.includes('duplicate_reference') && lookups.getEventTicketOrderByReference) {
        const reloaded = await lookups.getEventTicketOrderByReference(reference)
        if (reloaded) {
          const itemsMatch = Array.isArray(reloaded.items)
            && reloaded.items.length === items.length
            && reloaded.items.every((it, i) => it.tier === items[i].tier && it.qty === items[i].qty)
          if (reloaded.user_id !== verifiedUser.id || reloaded.event_id !== eventId || !itemsMatch || reloaded.total_kobo !== 0) {
            return { status: 409, body: { code: 'IDEMPOTENCY_CONFLICT', error: 'This idempotency key was used for a different order. Reopen checkout to start a new order.' } }
          }
          const attendeeNames2: string[] = []
          let ni2 = 0
          for (const item of items) {
            for (let i = 0; i < item.qty; i++) {
              const custom = typeof rawNames[ni2] === 'string' ? String(rawNames[ni2]).trim() : ''
              attendeeNames2.push((custom || buyerName).slice(0, 80))
              ni2++
            }
          }
          return {
            status: 200,
            body: {
              ok: true,
              free: true,
              reused: true,
              reference: reloaded.reference,
              order_id: reloaded.order_id,
              ticket_ids: [],
              product: 'event_ticket',
              kind: 'order',
              event_id: reloaded.event_id,
              items: items.map((item) => ({ tier: item.tier, qty: item.qty, unit_kobo: ticketPrices[item.tier], amount_kobo: ticketPrices[item.tier] * item.qty })),
              total_items: totalItems,
              amount_kobo: 0,
            },
          }
        }
      }
      if (errText.includes('insufficient_stock')) {
        const tier = errText.split(':')[1]?.trim()
        const tierName = tier === 'SPECTATOR_REG' ? 'Regular Spectator' : tier === 'SPECTATOR_VIP' ? 'VIP' : tier === 'SNACK_PACK' ? 'Fuel Pack' : 'ticket'
        return { status: 409, body: { code: 'INSUFFICIENT_TICKET_STOCK', error: 'Not enough ' + tierName + ' tickets remaining.' } }
      }
      if (errText.includes('event_closed') || errText.includes('event_started')) {
        return { status: 409, body: { code: 'EVENT_CLOSED', error: 'This event is not open for ticket sales.' } }
      }
      if (errText.includes('event_not_found')) {
        return { status: 404, body: { code: 'EVENT_NOT_FOUND', error: 'Event not found.' } }
      }
      if (errText.includes('invalid_') || errText.includes('duplicate_')) {
        return { status: 400, body: { code: 'INVALID_TICKET_ITEMS', error: 'Invalid ticket selection.' } }
      }
      if (errText.includes('service_role_required')) {
        return { status: 500, body: { code: 'SERVICE_ROLE_REQUIRED', error: 'Server configuration error.' } }
      }
      return { status: 502, body: { code: 'TICKET_RESERVATION_FAILED', error: 'Could not reserve tickets right now. Please try again.' } }
    }

    if (!lookups.completeTicketOrder) {
      return { status: 502, body: { code: 'COMPLETE_FAILED', error: 'Could not complete your order. Please try again.' } }
    }
    const completion = await lookups.completeTicketOrder({ reference })
    if (!completion.ok) return completeErrorToResponse(completion.reason ?? 'complete_failed')

    const ticketIds = await issueFreeTicketUnits({ items, attendeeNames, reference, orderId, eventId, userId: verifiedUser.id, buyerEmail, lookups })
    if (!ticketIds) {
      return { status: 502, body: { code: 'TICKET_ISSUANCE_FAILED', error: 'Could not issue tickets. Please try again.' } }
    }

    const orderItems = items.map((item) => ({
      tier: item.tier,
      qty: item.qty,
      unit_kobo: ticketPrices[item.tier],
      amount_kobo: ticketPrices[item.tier] * item.qty,
    }))
    return {
      status: 200,
      body: {
        ok: true,
        free: true,
        reused: false,
        reference,
        order_id: orderId,
        ticket_ids: ticketIds,
        product: 'event_ticket',
        kind: 'order',
        event_id: eventId,
        items: orderItems,
        total_items: totalItems,
        amount_kobo: 0,
      },
    }
  }

  const rawNames = Array.isArray(body.attendee_names) ? body.attendee_names : []
  const attendeeNames: string[] = []
  let nameIndex = 0
  for (const item of items) {
    for (let i = 0; i < item.qty; i++) {
      const custom = typeof rawNames[nameIndex] === 'string' ? String(rawNames[nameIndex]).trim() : ''
      attendeeNames.push((custom || buyerName).slice(0, 80))
      nameIndex++
    }
  }

  const reference = generatePaystackReference()
  const orderId = reference
  let reserved: { ok: boolean; error?: string }
  try {
    reserved = lookups.reserveTicketOrder
      ? await lookups.reserveTicketOrder({
          reference,
          order_id: orderId,
          event_id: eventId,
          user_id: verifiedUser.id,
          items,
          total_kobo: totalKobo,
        })
      : { ok: false, error: 'stock_check_unavailable' }
  } catch {
    reserved = { ok: false, error: 'reserve_failed' }
  }
  if (!reserved.ok) {
    const errText = reserved.error ?? 'reserve_failed'
    if (errText.includes('insufficient_stock')) {
      const tier = errText.split(':')[1]?.trim()
      const tierName = tier === 'SPECTATOR_REG' ? 'Regular Spectator' : tier === 'SPECTATOR_VIP' ? 'VIP' : tier === 'SNACK_PACK' ? 'Fuel Pack' : 'ticket'
      return { status: 409, body: { code: 'INSUFFICIENT_TICKET_STOCK', error: 'Not enough ' + tierName + ' tickets remaining.' } }
    }
    if (errText.includes('event_closed') || errText.includes('event_started')) {
      return { status: 409, body: { code: 'EVENT_CLOSED', error: 'This event is not open for ticket sales.' } }
    }
    if (errText.includes('event_not_found')) {
      return { status: 404, body: { code: 'EVENT_NOT_FOUND', error: 'Event not found.' } }
    }
    if (errText.includes('invalid_') || errText.includes('duplicate_')) {
      return { status: 400, body: { code: 'INVALID_TICKET_ITEMS', error: 'Invalid ticket selection.' } }
    }
    return { status: 502, body: { code: 'TICKET_RESERVATION_FAILED', error: 'Could not reserve tickets right now. Please try again.' } }
  }

  const orderItems = items.map((item) => ({
    tier: item.tier,
    qty: item.qty,
    unit_kobo: ticketPrices[item.tier],
    amount_kobo: ticketPrices[item.tier] * item.qty,
  }))
  const metadata: Record<string, unknown> = {
    product: 'event_ticket',
    kind: 'order',
    event_id: eventId,
    order_id: orderId,
    buyer_name: buyerName,
    attendee_email: buyerEmail,
    buyer_email: buyerEmail,
    items: orderItems,
    attendee_names: attendeeNames,
    total_items: totalItems,
    amount_ngn: totalKobo / 100,
    user_id: verifiedUser.id,
  }
  if (!input.env.PAYSTACK_SECRET_KEY) {
    return { status: 503, body: { code: 'PAYSTACK_NOT_CONFIGURED', error: 'Paystack is not configured yet. Set PAYSTACK_SECRET_KEY in Vercel environment variables.' } }
  }
  const callbackUrl = sanitizeCallbackUrl(body.callback_url, input.env, '/events/' + eventId + '?payment=callback')
  const payload: Record<string, unknown> = {
    email: buyerEmail,
    amount: totalKobo,
    currency: PAYSTACK_CURRENCY,
    reference,
    callback_url: callbackUrl,
    metadata,
  }
  return initializePaystackTransaction({
    secretKey: input.env.PAYSTACK_SECRET_KEY!,
    payload,
    fetchImpl: input.fetchImpl,
    extraBody: { product: 'event_ticket', kind: 'order', event_id: eventId, order_id: orderId, items: orderItems, total_items: totalItems },
    checkout: {
      env: input.env,
      recordFn: input.recordCheckout,
      record: {
        reference,
        user_id: verifiedUser.id,
        product: 'event_ticket',
        product_ref: 'order_' + totalItems + '_tickets',
        amount_kobo: totalKobo,
        metadata,
      },
    },
  })
}

async function initializeTeamRegistrationCheckout(args: {
  input: ProcessInitializeInput
  verifiedUser: VerifiedPaystackUser
  lookups: EventCheckoutLookups
}): Promise<HandlerHttpResult> {
  const { input, verifiedUser, lookups } = args
  const registrationId = typeof input.body.registration_id === 'string' ? input.body.registration_id.trim() : ''
  if (!registrationId) {
    return { status: 400, body: { code: 'REGISTRATION_REQUIRED', error: 'registration_id is required for team checkout.' } }
  }
  const reg = await lookups.getTeamRegistration(registrationId)
  if (!reg) {
    return { status: 404, body: { code: 'REGISTRATION_NOT_FOUND', error: 'Team registration not found.' } }
  }
  if (reg.delegate_user_id !== verifiedUser.id) {
    return { status: 403, body: { code: 'NOT_TEAM_DELEGATE', error: 'Only the team delegate can pay for this registration.' } }
  }
  const teamFreeRef = 'free_team:' + reg.id
  if (reg.payment_status === 'paid') {
    if (reg.payment_reference === teamFreeRef) {
      return {
        status: 200,
        body: {
          ok: true,
          free: true,
          reused: true,
          reference: teamFreeRef,
          product: 'event_team_registration',
          registration_id: reg.id,
          event_id: reg.event_id,
          amount_kobo: 0,
        },
      }
    }
    return { status: 409, body: { code: 'ALREADY_PAID', error: 'This team registration is already paid.' } }
  }
  if (reg.payment_status === 'refunded') {
    return { status: 409, body: { code: 'REGISTRATION_REFUNDED', error: 'This team registration was refunded.' } }
  }
  // Resolve the amount to charge: the registration's snapshotted fee takes precedence.
  // When the snapshot is null (registered before the division fee was set, or the fee
  // was later cleared), fall back to the current division entry fee so the captain can
  // pay the configured amount. A null snapshot + null division fee = not configured.
  const bodyEmail = typeof input.body.captain_email === 'string' ? input.body.captain_email.trim() : ''
  const bodyPhone = typeof input.body.captain_phone === 'string' ? input.body.captain_phone.trim() : ''
  const storedEmail = typeof reg.captain_email === 'string' ? reg.captain_email.trim() : ''
  const storedPhone = typeof reg.captain_phone === 'string' ? reg.captain_phone.trim() : ''
  const captainEmail = bodyEmail || storedEmail
  const captainPhone = bodyPhone || storedPhone

  let amountNgn: number | null = null
  if (typeof reg.amount_ngn === 'number' && Number.isFinite(reg.amount_ngn)) {
    amountNgn = Math.max(0, Math.round(reg.amount_ngn))
  } else if (lookups.getDivisionEntryFee && reg.division) {
    const divisionFee = await lookups.getDivisionEntryFee(reg.event_id, reg.division)
    if (typeof divisionFee === 'number' && Number.isFinite(divisionFee)) {
      amountNgn = Math.max(0, Math.round(divisionFee))
    }
  }
  if (amountNgn === null) {
    return {
      status: 400,
      body: {
        code: 'FEE_NOT_CONFIGURED',
        error: 'This team registration has no entry fee configured yet. Ask the organizer to set the division fee.',
      },
    }
  }
  // Captain contact validation + persistence — runs for BOTH free and paid paths.
  if (captainEmail && !isValidCheckoutEmail(captainEmail)) {
    return { status: 409, body: { code: 'CAPTAIN_EMAIL_INVALID', error: 'Enter a valid captain email address.' } }
  }
  if (captainPhone && !isValidNigerianPhone(captainPhone)) {
    return { status: 409, body: { code: 'CAPTAIN_PHONE_INVALID', error: 'Enter a valid Nigerian phone number.' } }
  }
  if (lookups.updateTeamRegistrationContact && (bodyEmail !== storedEmail || bodyPhone !== storedPhone) && (captainEmail || captainPhone)) {
    try {
      await lookups.updateTeamRegistrationContact(registrationId, captainEmail, captainPhone)
    } catch {
      /* best-effort; checkout can still proceed with validated contact */
    }
  }
  if (amountNgn === 0) {
    // Free entry (0 NGN): confirm via RPC, no Paystack charge.
    const ev = await lookups.getEvent(reg.event_id)
    if (!ev) {
      return { status: 404, body: { code: 'EVENT_NOT_FOUND', error: 'Event not found.' } }
    }
    if (!eventIsOpen(ev)) {
      return { status: 409, body: { code: 'EVENT_CLOSED', error: 'This event is not open for team registration payments.' } }
    }
    const eligibility = await lookups.checkTeamCheckoutEligibility(registrationId)
    if (!eligibility) {
      return { status: 502, body: { code: 'ELIGIBILITY_CHECK_FAILED', error: 'Could not verify division room for this team. Try again.' } }
    }
    if (!eligibility.eligible) {
      return {
        status: 409,
        body: { code: 'CHECKOUT_BLOCKED', error: eligibility.block_reason ?? 'Team is not eligible for checkout.' },
      }
    }
    if (!lookups.confirmEventTeamRegistrationPayment) {
      return { status: 502, body: { code: 'TEAM_CONFIRMATION_FAILED', error: 'Could not confirm free entry. Try again.' } }
    }
    const confirmed = await lookups.confirmEventTeamRegistrationPayment({
      registration_id: registrationId,
      payment_reference: teamFreeRef,
      amount_ngn: 0,
    })
    if (!confirmed.ok) {
      const errMsg = confirmed.error ?? 'team_payment_confirmation_failed'
      if (errMsg.includes('already_paid')) {
        return { status: 409, body: { code: 'ALREADY_PAID', error: 'This team registration is already paid with a different reference.' } }
      }
      if (errMsg.includes('registration_refunded')) {
        return { status: 409, body: { code: 'REGISTRATION_REFUNDED', error: 'This team registration was refunded.' } }
      }
      if (errMsg.includes('division_full')) {
        return { status: 409, body: { code: 'DIVISION_FULL', error: 'This division is now full.' } }
      }
      if (errMsg.includes('duplicate_payment_reference')) {
        return { status: 409, body: { code: 'DUPLICATE_PAYMENT_REFERENCE', error: 'This payment reference has already been used.' } }
      }
      if (errMsg.includes('amount_required')) {
        return { status: 409, body: { code: 'AMOUNT_REQUIRED', error: 'Entry fee is not configured. Contact the organizer.' } }
      }
      if (errMsg.includes('registration_not_found')) {
        return { status: 404, body: { code: 'REGISTRATION_NOT_FOUND', error: 'Team registration not found.' } }
      }
      if (errMsg.includes('invalid_payment_reference')) {
        return { status: 400, body: { code: 'INVALID_PAYMENT_REFERENCE', error: 'Invalid payment reference.' } }
      }
      if (errMsg.includes('division_not_found')) {
        return { status: 500, body: { code: 'DIVISION_NOT_FOUND', error: 'Division configuration missing.' } }
      }
      if (errMsg.includes('authentication_required') || errMsg.includes('cannot_self_confirm_payment') || errMsg.includes('payment_confirmation_forbidden')) {
        return { status: 500, body: { code: 'SERVICE_ROLE_REQUIRED', error: 'Server configuration error.' } }
      }
      return { status: 502, body: { code: 'TEAM_CONFIRMATION_FAILED', error: 'Could not confirm free entry. Try again.' } }
    }
    return {
      status: 200,
      body: {
        ok: true,
        free: true,
        reused: false,
        reference: teamFreeRef,
        product: 'event_team_registration',
        registration_id: registrationId,
        event_id: reg.event_id,
        amount_kobo: 0,
      },
    }
  }
  // Captain contact is optional; validate only when provided (already done above for free path).
  const ev = await lookups.getEvent(reg.event_id)
  if (!ev) {
    return { status: 404, body: { code: 'EVENT_NOT_FOUND', error: 'Event not found.' } }
  }
  if (!eventIsOpen(ev)) {
    return { status: 409, body: { code: 'EVENT_CLOSED', error: 'This event is not open for team registration payments.' } }
  }
  const eligibility = await lookups.checkTeamCheckoutEligibility(registrationId)
  if (!eligibility) {
    return { status: 502, body: { code: 'ELIGIBILITY_CHECK_FAILED', error: 'Could not verify division room for this team. Try again.' } }
  }
  if (!eligibility.eligible) {
    return {
      status: 409,
      body: { code: 'CHECKOUT_BLOCKED', error: eligibility.block_reason ?? 'Team is not eligible for checkout.' },
    }
  }

  const amountKobo = amountNgn * 100
  if (!input.env.PAYSTACK_SECRET_KEY) {
    return { status: 503, body: { code: 'PAYSTACK_NOT_CONFIGURED', error: 'Paystack is not configured yet. Set PAYSTACK_SECRET_KEY in Vercel environment variables.' } }
  }
  const reference = generatePaystackReference()
  const metadata: Record<string, unknown> = {
    product: 'event_team_registration',
    registration_id: registrationId,
    event_id: reg.event_id,
    user_id: verifiedUser.id,
    captain_email: captainEmail,
    captain_phone: captainPhone,
    amount_ngn: amountNgn,
  }
  const payload: Record<string, unknown> = {
    // Paystack requires a non-empty customer email even though captain contact is optional.
    email: captainEmail || verifiedUser.email,
    amount: amountKobo,
    currency: PAYSTACK_CURRENCY,
    reference,
    callback_url: sanitizeCallbackUrl(input.body.callback_url, input.env, '/events/' + reg.event_id + '?payment=callback'),
    metadata,
  }
  return initializePaystackTransaction({
    secretKey: input.env.PAYSTACK_SECRET_KEY!,
    payload,
    fetchImpl: input.fetchImpl,
    extraBody: { product: 'event_team_registration', registration_id: registrationId, event_id: reg.event_id },
    checkout: {
      env: input.env,
      recordFn: input.recordCheckout,
      record: {
        reference,
        user_id: verifiedUser.id,
        product: 'event_team_registration',
        product_ref: registrationId,
        amount_kobo: amountKobo,
        metadata,
      },
    },
  })
}

async function initializeMarketplaceOrderCheckout(args: {
  input: ProcessInitializeInput
  verifiedUser: VerifiedPaystackUser
  lookups: EventCheckoutLookups
}): Promise<HandlerHttpResult> {
  const { input, verifiedUser, lookups } = args
  const body = input.body

  // Accepts the multi-item payload { eventId?, items:[{itemId, variantId?, qty}], buyerName, pickupNote? }.
  // The legacy single-item body { itemId, variantId?, qty } is normalised to a one-line order.
  const rawItemsInput = Array.isArray(body.items)
    ? body.items
    : (() => {
        const legacyId = typeof body.itemId === 'string'
          ? body.itemId.trim()
          : typeof body.item_id === 'string' ? body.item_id.trim() : ''
        return legacyId ? [{ itemId: legacyId, variantId: body.variantId ?? body.variant_id, qty: body.qty ?? 1 }] : []
      })()
  if (rawItemsInput.length === 0) {
    return { status: 400, body: { code: 'ITEMS_REQUIRED', error: 'Add at least one item to your marketplace order.' } }
  }
  if (rawItemsInput.length > 10) {
    return { status: 400, body: { code: 'TOO_MANY_ITEMS', error: 'A marketplace order can include at most 10 lines.' } }
  }

  type ParsedItem = { itemId: string; variantIdRaw: string; qty: number }
  const parsedItems: ParsedItem[] = []
  let totalUnits = 0
  for (const raw of rawItemsInput) {
    if (!raw || typeof raw !== 'object') {
      return { status: 400, body: { code: 'INVALID_ITEMS', error: 'Marketplace order items are invalid.' } }
    }
    const rec = raw as Record<string, unknown>
    const itemId = typeof rec.itemId === 'string'
      ? rec.itemId.trim()
      : typeof rec.item_id === 'string' ? rec.item_id.trim() : ''
    const variantIdRaw = typeof rec.variantId === 'string'
      ? rec.variantId.trim()
      : typeof rec.variant_id === 'string' ? rec.variant_id.trim() : ''
    const qtyNum = typeof rec.qty === 'number' ? rec.qty : Number(rec.qty)
    if (!itemId) {
      return { status: 400, body: { code: 'ITEM_REQUIRED', error: 'itemId is required for marketplace checkout.' } }
    }
    if (!Number.isInteger(qtyNum) || qtyNum < 1 || qtyNum > MAX_MARKETPLACE_ORDER_QTY) {
      return { status: 400, body: { code: 'INVALID_QTY', error: 'Choose a quantity between 1 and ' + MAX_MARKETPLACE_ORDER_QTY + '.' } }
    }
    totalUnits += qtyNum
    if (totalUnits > MAX_MARKETPLACE_ORDER_ITEMS_UNITS) {
      return { status: 400, body: { code: 'ORDER_TOO_LARGE', error: 'A marketplace order can include at most ' + MAX_MARKETPLACE_ORDER_ITEMS_UNITS + ' units.' } }
    }
    parsedItems.push({ itemId, variantIdRaw, qty: qtyNum })
  }

  const eventIdRaw = typeof body.eventId === 'string'
    ? body.eventId.trim()
    : typeof body.event_id === 'string' ? body.event_id.trim() : ''
  let eventId: string | null = null
  if (eventIdRaw) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(eventIdRaw)) {
      return { status: 400, body: { code: 'INVALID_EVENT_ID', error: 'Invalid event id.' } }
    }
    const ev = await lookups.getEvent(eventIdRaw)
    if (!ev || ev.deleted_at) {
      return { status: 404, body: { code: 'EVENT_NOT_FOUND', error: 'Event not found.' } }
    }
    if (ev.archived_at) {
      return { status: 409, body: { code: 'EVENT_ARCHIVED', error: 'This event is archived; marketplace orders are closed.' } }
    }
    eventId = eventIdRaw
  }

  const pickupNoteRaw = typeof body.pickupNote === 'string'
    ? body.pickupNote.trim()
    : typeof body.pickup_note === 'string' ? body.pickup_note.trim() : ''
  if (pickupNoteRaw.length > 300) {
    return { status: 400, body: { code: 'PICKUP_NOTE_TOO_LONG', error: 'Pickup note must be 300 characters or fewer.' } }
  }
  const pickupNote = pickupNoteRaw || null

  const listingCache = new Map<string, MarketplaceListingLookup | null>()
  async function loadListing(id: string): Promise<MarketplaceListingLookup | null> {
    if (listingCache.has(id)) return listingCache.get(id) ?? null
    const row = lookups.getMarketplaceListing ? await lookups.getMarketplaceListing(id) : null
    listingCache.set(id, row ?? null)
    return row ?? null
  }

  type ResolvedLine = {
    listing_id: string
    listing_title: string
    variant_id: string | null
    variant_label: string | null
    qty: number
    unit_price_ngn: number
    amount_kobo: number
    fulfillment_mode: MarketplaceFulfillmentMode
  }
  const lines: ResolvedLine[] = []
  const stockUsed = new Map<string, number>()
  let sellerId: string | null = null

  for (const item of parsedItems) {
    const listing = await loadListing(item.itemId)
    if (!listing || listing.deleted_at) {
      return { status: 404, body: { code: 'ITEM_NOT_FOUND', error: 'Marketplace item not found.' } }
    }
    if (listing.seller_user_id) {
      if (!sellerId) sellerId = listing.seller_user_id
      else if (sellerId !== listing.seller_user_id) {
        return { status: 400, body: { code: 'MULTI_SELLER_CART', error: 'Check out items from one seller at a time.' } }
      }
    }
    if (listing.status !== 'active' || typeof listing.price_ngn !== 'number' || !Number.isFinite(listing.price_ngn) || listing.price_ngn <= 0) {
      return { status: 409, body: { code: 'ITEM_UNAVAILABLE', error: 'This item is no longer available.' } }
    }
    const variants = normalizeMarketplaceVariants(listing.variants)
    let variantId: string | null = null
    let variantLabel: string | null = null
    let availableStock: number
    if (variants.length > 0) {
      if (!item.variantIdRaw) {
        return { status: 400, body: { code: 'VARIANT_REQUIRED', error: 'Choose a size or variant for this item.' } }
      }
      const variant = variants.find((v) => v.id === item.variantIdRaw)
      if (!variant) {
        return { status: 400, body: { code: 'VARIANT_NOT_FOUND', error: 'That variant is not available for this item.' } }
      }
      variantId = variant.id
      variantLabel = variant.label
      availableStock = variant.stock
    } else {
      if (item.variantIdRaw) {
        return { status: 400, body: { code: 'VARIANT_NOT_FOUND', error: 'This item has no variants.' } }
      }
      availableStock = typeof listing.quantity === 'number' && Number.isFinite(listing.quantity)
        ? Math.max(0, Math.floor(listing.quantity))
        : 1
    }
    const stockKey = listing.id + '|' + (variantId ?? '')
    const used = (stockUsed.get(stockKey) ?? 0) + item.qty
    if (availableStock < used) {
      const remaining = Math.max(0, availableStock - (stockUsed.get(stockKey) ?? 0))
      return {
        status: 409,
        body: {
          code: 'OUT_OF_STOCK',
          error: availableStock <= 0 || remaining <= 0
            ? (variantLabel ? 'That variant is sold out.' : 'This item is sold out.')
            : 'Only ' + remaining + (variantLabel ? ' left for that variant.' : ' left in stock.'),
        },
      }
    }
    stockUsed.set(stockKey, used)
    const unitPriceNgn = Math.round(listing.price_ngn)
    lines.push({
      listing_id: listing.id,
      listing_title: listing.title,
      variant_id: variantId,
      variant_label: variantLabel,
      qty: item.qty,
      unit_price_ngn: unitPriceNgn,
      amount_kobo: unitPriceNgn * item.qty * 100,
      fulfillment_mode: listing.fulfillment_mode === 'preorder' ? 'preorder' : 'instant_pickup',
    })
  }

  const totalKobo = lines.reduce((sum, line) => sum + line.amount_kobo, 0)
  const fulfillmentMode: MarketplaceFulfillmentMode = lines.some((l) => l.fulfillment_mode === 'preorder')
    ? 'preorder'
    : 'instant_pickup'
  const buyerNameRaw = typeof body.buyerName === 'string'
    ? body.buyerName.trim()
    : typeof body.buyer_name === 'string' ? body.buyer_name.trim() : ''
  const buyerName = (buyerNameRaw || verifiedUser.email.split('@')[0] || 'Buyer').slice(0, 80)
  const reference = generatePaystackReference()

  let reserved: { ok: boolean; error?: string }
  try {
    reserved = lookups.reserveMarketplaceOrder
      ? await lookups.reserveMarketplaceOrder({
          reference,
          buyer_user_id: verifiedUser.id,
          items: lines.map((l) => ({ listing_id: l.listing_id, variant_id: l.variant_id, qty: l.qty })),
          buyer_name: buyerName,
          event_id: eventId,
          pickup_note: pickupNote,
        })
      : { ok: false, error: 'reserve_failed' }
  } catch {
    reserved = { ok: false, error: 'reserve_failed' }
  }
  if (!reserved.ok) {
    const errText = reserved.error ?? 'reserve_failed'
    if (errText.includes('insufficient_stock')) {
      return { status: 409, body: { code: 'OUT_OF_STOCK', error: 'Not enough stock left for that selection.' } }
    }
    if (errText.includes('variant_not_found') || errText.includes('variant_required') || errText.includes('invalid_qty')) {
      return { status: 400, body: { code: 'VARIANT_NOT_FOUND', error: 'Choose an available variant.' } }
    }
    if (errText.includes('item_unavailable')) {
      return { status: 409, body: { code: 'ITEM_UNAVAILABLE', error: 'This item is no longer available.' } }
    }
    if (errText.includes('event_not_found')) {
      return { status: 404, body: { code: 'EVENT_NOT_FOUND', error: 'Event not found.' } }
    }
    if (errText.includes('pickup_note_too_long') || errText.includes('invalid_items') || errText.includes('order_too_large')) {
      return { status: 400, body: { code: 'INVALID_ITEMS', error: 'Check your order items and pickup note.' } }
    }
    return { status: 502, body: { code: 'ORDER_RESERVATION_FAILED', error: 'Could not reserve these items right now. Please try again.' } }
  }

  const metaItems = lines.map((l) => ({
    listing_id: l.listing_id,
    listing_title: l.listing_title,
    variant_id: l.variant_id,
    variant_label: l.variant_label,
    qty: l.qty,
    unit_price_ngn: l.unit_price_ngn,
    amount_kobo: l.amount_kobo,
    fulfillment_mode: l.fulfillment_mode,
  }))
  const firstLine = lines[0]!
  const metadata: Record<string, unknown> = {
    product: 'marketplace_order',
    kind: 'marketplace_order',
    order_id: reference,
    listing_id: firstLine.listing_id,
    listing_title: firstLine.listing_title,
    variant_id: firstLine.variant_id,
    variant_label: firstLine.variant_label,
    qty: totalUnits,
    unit_price_ngn: firstLine.unit_price_ngn,
    total_kobo: totalKobo,
    amount_ngn: totalKobo / 100,
    fulfillment_mode: fulfillmentMode,
    items: metaItems,
    event_id: eventId,
    pickup_note: pickupNote,
    buyer_name: buyerName,
    buyer_email: verifiedUser.email,
    user_id: verifiedUser.id,
  }
  if (!input.env.PAYSTACK_SECRET_KEY) {
    return { status: 503, body: { code: 'PAYSTACK_NOT_CONFIGURED', error: 'Paystack is not configured yet. Set PAYSTACK_SECRET_KEY in Vercel environment variables.' } }
  }
  const payload: Record<string, unknown> = {
    email: verifiedUser.email,
    amount: totalKobo,
    currency: PAYSTACK_CURRENCY,
    reference,
    callback_url: sanitizeCallbackUrl(body.callback_url, input.env, '/marketplace?payment=callback'),
    metadata,
  }
  return initializePaystackTransaction({
    secretKey: input.env.PAYSTACK_SECRET_KEY!,
    payload,
    fetchImpl: input.fetchImpl,
    extraBody: {
      product: 'marketplace_order',
      order_id: reference,
      listing_id: firstLine.listing_id,
      listing_title: firstLine.listing_title,
      variant_id: firstLine.variant_id,
      variant_label: firstLine.variant_label,
      qty: totalUnits,
      total_kobo: totalKobo,
      fulfillment_mode: fulfillmentMode,
      items: metaItems,
      event_id: eventId,
      pickup_note: pickupNote,
    },
    checkout: {
      env: input.env,
      recordFn: input.recordCheckout,
      record: {
        reference,
        user_id: verifiedUser.id,
        product: 'marketplace_order',
        product_ref: firstLine.listing_id + (firstLine.variant_id ? ':' + firstLine.variant_id : ''),
        amount_kobo: totalKobo,
        metadata,
      },
    },
  })
}

export interface ProcessInitializeInput {
  method?: string
  authHeader?: string | string[]
  body: Record<string, unknown>
  env: PaystackEnv
  fetchImpl?: typeof fetch
  verifyUser?: (token: string, supabaseUrl: string, supabaseKey: string) => Promise<{ id: string; email: string } | null>
  lookups?: Partial<EventCheckoutLookups>
  /** Test seam: override checkout persistence. */
  recordCheckout?: (env: PaystackEnv, record: PaystackCheckoutRecord) => Promise<void>
}

/**
 * Framework-agnostic Paystack checkout initializer for Vercel serverless functions.
 * Server computes exact kobo pricing from PLAN_CATALOG / EVENT_TICKET_PRICES_KOBO / DB rows —
 * client amounts are never trusted.
 *
 * Products:
 * - subscription (default): body.plan_code from the 5-offer NGN catalog
 * - event_ticket: spectator/VIP/snack tickets (catalog price) or TEAM registration pass (DB row price)
 * - event_team_registration: team entry fee from the event_team_registrations row
 */
function validateServerSupabase(env: PaystackEnv): { ok: true; url: string; serviceRoleKey: string } | { ok: false; result: HandlerHttpResult } {
  const url = env.SUPABASE_URL ?? env.VITE_SUPABASE_URL
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceRoleKey) {
    return {
      ok: false,
      result: {
        status: 503,
        body: {
          code: 'SUPABASE_NOT_CONFIGURED',
          error: 'Supabase server credentials are not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel environment variables, then redeploy.',
        },
      },
    }
  }
  if (!isServiceRoleKey(serviceRoleKey)) {
    return {
      ok: false,
      result: { status: 503, body: { code: 'SUPABASE_SERVICE_ROLE_KEY_INVALID', error: SUPABASE_SERVICE_ROLE_ERROR } },
    }
  }
  return { ok: true, url, serviceRoleKey }
}

export async function processPaystackInitialize(input: ProcessInitializeInput): Promise<HandlerHttpResult> {
  const productRaw = typeof input.body.product === 'string' ? input.body.product.trim() : ''
  const isMarketplaceOrder = productRaw === 'marketplace_order'

  if (productRaw === 'event_ticket' || productRaw === 'event_team_registration' || isMarketplaceOrder) {
    if (input.method !== 'POST') {
      return { status: 405, body: { code: 'METHOD_NOT_ALLOWED', error: 'Use POST.' } }
    }
    if (!input.env.PAYSTACK_SECRET_KEY) {
      return { status: 503, body: { code: 'PAYSTACK_NOT_CONFIGURED', error: PAYSTACK_NOT_CONFIGURED_ERROR } }
    }
    const server = validateServerSupabase(input.env)
    if (!server.ok) return server.result
    const { url: supabaseUrl, serviceRoleKey } = server
    const token = readBearerToken(input.authHeader)
    if (!token) {
      return { status: 401, body: { code: 'UNAUTHORIZED', error: 'Missing Authorization Bearer token.' } }
    }
    const verifiedUser = await verifySupabaseUser(input, supabaseUrl, serviceRoleKey, token)
    if (!verifiedUser) {
      return { status: 401, body: { code: 'INVALID_SESSION', error: 'Invalid or expired session.' } }
    }

    // Paystack key check relocated to each paid branch — free branches must
    // succeed without PAYSTACK_SECRET_KEY.
    const isTeamReg = productRaw === 'event_team_registration'
    const isTeamTicket = productRaw === 'event_ticket' && input.body.ticket_type === 'TEAM'
    const needed: (keyof EventCheckoutLookups)[] = isMarketplaceOrder
      ? ['getMarketplaceListing', 'reserveMarketplaceOrder']
      : isTeamReg
        ? ['getTeamRegistration', 'getEvent', 'checkTeamCheckoutEligibility',
           'getDivisionEntryFee', 'updateTeamRegistrationContact',
           'confirmEventTeamRegistrationPayment']
        : isTeamTicket
          ? ['getEventRegistration', 'getEvent', 'issueVerifiedEventTicket',
             'updateEventRegistrationFreePaid']
          : ['getEvent', 'reserveTicketOrder', 'completeTicketOrder',
             'getEventTicketOrderByReference', 'listTicketsByOrderId',
             'issueVerifiedEventTicket']
    const lookups = mergeEventLookups(input.lookups, supabaseUrl, serviceRoleKey, needed)
    if (!lookups) {
      return { status: 503, body: { code: 'SUPABASE_NOT_CONFIGURED', error: 'SUPABASE_SERVICE_ROLE_KEY is required for checkout.' } }
    }
    if (isMarketplaceOrder) return initializeMarketplaceOrderCheckout({ input, verifiedUser, lookups })
    return isTeamReg
      ? initializeTeamRegistrationCheckout({ input, verifiedUser, lookups })
      : initializeEventTicketCheckout({ input, verifiedUser, lookups })
  }

  const server = validateServerSupabase(input.env)
  if (!server.ok) return server.result
  const { url: supabaseUrl, serviceRoleKey } = server

  const check = validateInitializeRequest({
    method: input.method,
    authHeader: input.authHeader,
    paystackSecretKey: input.env.PAYSTACK_SECRET_KEY,
    paystackPlanCode: input.env.PAYSTACK_PLAN_CODE,
    paystackPlanEnv: {
      PAYSTACK_PLAN_HOOPER_MONTHLY: input.env.PAYSTACK_PLAN_HOOPER_MONTHLY,
      PAYSTACK_PLAN_ORGANIZER_MONTHLY: input.env.PAYSTACK_PLAN_ORGANIZER_MONTHLY,
      PAYSTACK_PLAN_CODE: input.env.PAYSTACK_PLAN_CODE,
    },
    supabaseUrl,
    supabaseKey: serviceRoleKey,
    planCode: input.body.plan_code,
    callbackUrl: input.body.callback_url,
    env: input.env,
  })
  if (!check.ok) {
    return { status: check.status, body: { code: check.code, error: check.error } }
  }

  const verifiedUser = await verifySupabaseUser(input, supabaseUrl, serviceRoleKey, check.bearerToken)
  if (!verifiedUser) {
    return { status: 401, body: { code: 'INVALID_SESSION', error: 'Invalid or expired session.' } }
  }

  let paystackPlanCode = check.paystackPlanCode
  if (check.offer.billingMode === 'recurring' && check.offer.envPlanKey) {
    const plans = await loadPaystackPlanCodes(input.env)
    paystackPlanCode =
      plans[check.offer.envPlanKey] ||
      (check.offer.code === 'hooper_pro_monthly' ? plans.PAYSTACK_PLAN_CODE : undefined) ||
      undefined
  }

  const reference = generatePaystackReference()
  const metadata: Record<string, unknown> = {
    user_id: verifiedUser.id,
    plan_code: check.offer.code,
    product: check.offer.code,
  }
  const payload: Record<string, unknown> = {
    email: verifiedUser.email,
    amount: check.offer.amountKobo,
    currency: PAYSTACK_CURRENCY,
    reference,
    callback_url: check.callbackUrl,
    metadata,
  }
  if (paystackPlanCode) {
    payload.plan = paystackPlanCode
  }

  return initializePaystackTransaction({
    secretKey: input.env.PAYSTACK_SECRET_KEY!,
    payload,
    fetchImpl: input.fetchImpl,
    extraBody: { plan_code: check.offer.code },
    checkout: {
      env: input.env,
      recordFn: input.recordCheckout,
      record: {
        reference,
        user_id: verifiedUser.id,
        product: 'subscription',
        product_ref: check.offer.code,
        amount_kobo: check.offer.amountKobo,
        metadata,
      },
    },
  })
}

export interface WebhookProfileRow {
  id: string
  subscription_status?: string | null
  subscription_updated_at?: string | null
  paystack_customer_code?: string | null
  paystack_subscription_code?: string | null
  plan_code?: string | null
  pro_expires_at?: string | null
  organizer_status?: string | null
  organizer_expires_at?: string | null
  organizer_event_credits?: number | null
}

export interface EventTicketWebhookMeta {
  event_id: string
  ticket_type: 'TEAM' | 'SPECTATOR_REG' | 'SPECTATOR_VIP' | 'SNACK_PACK'
  attendee_name: string
  attendee_email?: string | null
  amount_ngn: number
  has_snack_pack?: boolean
  registration_id?: string | null
  user_id?: string | null
}

export interface WebhookStore {
  /** Atomically claims event_key in paystack_webhook_events. Returns false if already processed. */
  claimWebhookEvent?(entry: { event_key: string; reference: string | null; event: string; user_id: string | null }): Promise<boolean>
  /** Releases a claim when a transient failure means Paystack should retry the same event. */
  releaseWebhookEvent?(event_key: string): Promise<void>
  /** Marks a recorded checkout completed after verified settlement. */
  markCheckoutCompleted?(reference: string): Promise<void>
  /** Logs duplicate / underpaid / refund-required charges for operations follow-up. */
  logPaymentAnomaly?(entry: {
    reference: string
    product: string
    reason: string
    user_id: string | null
    amount_kobo: number | null
    metadata?: Record<string, unknown>
  }): Promise<void>
  /** Atomically grants organizer event credits (idempotent per event_key). */
  incrementOrganizerEventCredits?(user_id: string, delta: number, event_key: string): Promise<{ ok: boolean; error?: string }>
  findUserIdBySubscriptionCode(code: string): Promise<string | null>
  findUserIdByCustomerCode(code: string): Promise<string | null>
  findUserIdByEmail(email: string): Promise<string | null>
  getProfile(userId: string): Promise<WebhookProfileRow | null>
  updateProfile(userId: string, patch: Record<string, unknown>): Promise<string | null>
  logActivationEvent(userId: string, update: ExtractedWebhookUpdate): Promise<void>
  /** Issue a verified tournament ticket after charge.success (HMAC payload generated server-side). */
  issueVerifiedEventTicket?(input: EventTicketWebhookMeta & { paystack_reference: string; ticket_id?: string; order_id?: string | null }): Promise<{ ticket_id: string } | null>
  /** Confirm a paid multi-ticket order reservation (row-locked RPC; idempotent). */
  completeTicketOrder?(input: { reference: string }): Promise<{ ok: boolean; reason?: string; duplicate?: boolean }>
  /** Confirm a paid marketplace order (row-locked RPC; validates paid kobo >= DB total). */
  completeMarketplaceOrder?(input: { reference: string; paid_kobo: number }): Promise<{
    ok: boolean
    reason?: string
    duplicate?: boolean
    order?: MarketplaceOrderInfo
  }>
  /** Mark a team registration paid after verified Paystack charge (does not rely on client flips). */
  markRegistrationPaidVerified?(input: { registration_id: string; paystack_reference: string }): Promise<boolean>
  /** Confirm an open-event delegate team registration via transactional RPC (re-checks division cap). */
  confirmEventTeamRegistrationPayment?(input: {
    registration_id: string
    payment_reference: string
    amount_ngn?: number
  }): Promise<{ ok: boolean; error?: string }>
  /** Server-authoritative amount/state for an event registration pass (event_ticket TEAM). */
  getEventRegistrationPaymentInfo?(registration_id: string): Promise<{
    event_id: string
    user_id: string | null
    amount_ngn: number
    payment_status: string
  } | null>
  /** Server-authoritative amount/state for a team registration entry fee (event_team_registration). */
  getTeamRegistrationPaymentInfo?(registration_id: string): Promise<{
    event_id: string
    delegate_user_id: string | null
    amount_ngn: number
    payment_status: string
  } | null>
  /** Server-authoritative per-event ticket prices (NGN) for legacy single-ticket verification. */
  getEventTicketPrices?(event_id: string): Promise<EventTicketPriceFields | null>
}

export function createSupabaseWebhookStore(supabaseUrl: string, serviceRoleKey: string): WebhookStore {
  const sb = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } })
  return {
    async claimWebhookEvent(entry) {
      const { error } = await sb.from('paystack_webhook_events').insert(entry)
      if (!error) return true
      const code = (error as { code?: string }).code
      // Postgres unique_violation (23505) means this exact webhook event was already processed
      if (code === '23505') return false
      // Older local schemas may not have the idempotency table yet.
      if (code === '42P01' || code === 'PGRST205') return true
      throw new Error('webhook_event_claim_failed: ' + (error.message || code || 'unknown'))
    },
    async releaseWebhookEvent(eventKey) {
      try {
        await sb.from('paystack_webhook_events').delete().eq('event_key', eventKey)
      } catch {
        /* best-effort: reconciliation can still settle from Paystack's verify endpoint */
      }
    },
    async markCheckoutCompleted(reference) {
      try {
        const now = new Date().toISOString()
        await sb
          .from('paystack_checkouts')
          .update({ status: 'completed', completed_at: now, updated_at: now })
          .eq('reference', reference)
          .eq('status', 'pending')
      } catch {
        /* best-effort */
      }
    },
    async logPaymentAnomaly(entry) {
      try {
        const { error } = await sb.from('paystack_payment_anomalies').upsert({
          reference: entry.reference,
          product: entry.product,
          reason: entry.reason,
          user_id: entry.user_id,
          amount_kobo: entry.amount_kobo,
          metadata: entry.metadata ?? {},
        }, { onConflict: 'reference,product,reason', ignoreDuplicates: true })
        if (error) console.warn('[paystack] Could not log payment anomaly:', error.message || 'unknown')
      } catch {
        /* anomaly logging must never block payment processing */
      }
    },
    async completeTicketOrder(input) {
      const { data, error } = await sb.rpc('complete_event_ticket_order', { p_reference: input.reference })
      if (error) return { ok: false, reason: error.message || 'complete_failed' }
      const row = (Array.isArray(data) ? data[0] : data) as { ok?: boolean; reason?: string; duplicate?: boolean } | null
      if (!row) return { ok: true }
      return {
        ok: row.ok !== false,
        reason: typeof row.reason === 'string' ? row.reason : undefined,
        duplicate: Boolean(row.duplicate),
      }
    },
    async completeMarketplaceOrder(input) {
      const { data, error } = await sb.rpc('complete_marketplace_order', {
        p_reference: input.reference,
        p_paid_kobo: input.paid_kobo,
      })
      if (error) return { ok: false, reason: error.message || 'complete_failed' }
      const row = (Array.isArray(data) ? data[0] : data) as { ok?: boolean; reason?: string; duplicate?: boolean } | null
      return {
        ok: row?.ok !== false,
        reason: typeof row?.reason === 'string' ? row.reason : undefined,
        duplicate: Boolean(row?.duplicate),
        order: marketplaceOrderInfoFromRpc(data),
      }
    },
    async incrementOrganizerEventCredits(userId, delta, eventKey) {
      const { error } = await sb.rpc('increment_organizer_event_credits', {
        p_user_id: userId,
        p_delta: delta,
        p_event_key: eventKey,
      })
      return error ? { ok: false, error: error.message || 'credit_increment_failed' } : { ok: true }
    },
    async findUserIdBySubscriptionCode(code) {
      const { data } = await sb.from('profiles').select('id').eq('paystack_subscription_code', code).maybeSingle()
      return data?.id ? String(data.id) : null
    },
    async findUserIdByCustomerCode(code) {
      const { data } = await sb.from('profiles').select('id').eq('paystack_customer_code', code).maybeSingle()
      return data?.id ? String(data.id) : null
    },
    async findUserIdByEmail(email) {
      const target = email.toLowerCase()
      const perPage = 1000
      for (let page = 1; page <= 50; page++) {
        const { data, error } = await sb.auth.admin.listUsers({ page, perPage })
        if (error) return null
        const users = data?.users ?? []
        const match = users.find((u) => u.email?.toLowerCase() === target)
        if (match?.id) return match.id
        if (users.length < perPage) break
      }
      return null
    },
    async getProfile(userId) {
      const { data } = await sb
        .from('profiles')
        .select('id, subscription_status, subscription_updated_at, paystack_customer_code, paystack_subscription_code, plan_code, pro_expires_at, organizer_status, organizer_expires_at, organizer_event_credits')
        .eq('id', userId)
        .maybeSingle()
      return (data as WebhookProfileRow | null) ?? null
    },
    async updateProfile(userId, patch) {
      const { error } = await sb.from('profiles').update(patch).eq('id', userId)
      return error ? error.message : null
    },
    async logActivationEvent(userId, update) {
      await sb.from('analytics_events').insert({
        user_id: userId,
        event_name: 'subscription_activated',
        properties: { source: 'paystack_webhook', event: update.event, plan_code: update.plan_code, group: update.group },
      })
    },
    async issueVerifiedEventTicket(input) {
      return issueVerifiedEventTicketWithSupabase(sb, input)
    },
    async markRegistrationPaidVerified(input) {
      const { error } = await sb
        .from('event_registrations')
        .update({
          payment_status: 'paid',
          payment_method: 'paystack',
          payment_reference: input.paystack_reference,
          paid_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', input.registration_id)
        .neq('payment_status', 'refunded')
      return !error
    },
    async confirmEventTeamRegistrationPayment(input) {
      const { error } = await sb.rpc('confirm_event_team_payment', {
        p_registration_id: input.registration_id,
        p_payment_reference: input.payment_reference,
        p_amount_ngn: input.amount_ngn ?? null,
      })
      if (error) return { ok: false, error: error.message }
      return { ok: true }
    },
    async getEventRegistrationPaymentInfo(registrationId) {
      const { data, error } = await sb
        .from('event_registrations')
        .select('event_id, user_id, amount_ngn, payment_status')
        .eq('id', registrationId)
        .maybeSingle()
      if (error || !data) return null
      return data as { event_id: string; user_id: string | null; amount_ngn: number; payment_status: string }
    },
    async getTeamRegistrationPaymentInfo(registrationId) {
      const { data, error } = await sb
        .from('event_team_registrations')
        .select('event_id, delegate_user_id, amount_ngn, payment_status')
        .eq('id', registrationId)
        .maybeSingle()
      if (error || !data) return null
      return data as { event_id: string; delegate_user_id: string | null; amount_ngn: number; payment_status: string }
    },
    async getEventTicketPrices(eventId) {
      const { data, error } = await sb
        .from('events')
        .select('ticket_price_reg_ngn, ticket_price_vip_ngn, ticket_price_snack_ngn')
        .eq('id', eventId)
        .maybeSingle()
      if (error || !data) return null
      return data as EventTicketPriceFields
    },
  }
}

function sameTimestamp(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const ma = Date.parse(a)
  const mb = Date.parse(b)
  return !Number.isNaN(ma) && !Number.isNaN(mb) && ma === mb
}

/**
 * Handles verified Paystack charges for event products (metadata.product):
 * - event_ticket: issues an HMAC-signed QR pass (and marks a TEAM registration paid)
 * - event_team_registration: confirms a delegate team entry via transactional RPC
 * Enforces charge.success-only, NGN currency, server-derived minimum amount,
 * reference-scoped idempotency (paystack_webhook_events) and monotonic payment state.
 */
async function processEventTicketOrderWebhook(args: {
  reference: string
  meta: Record<string, unknown>
  fallbackEmail: string | null
  amountKobo: number
  store: WebhookStore
  metaUserId: string | null
}): Promise<HandlerHttpResult> {
  const { reference, meta, fallbackEmail, amountKobo, store, metaUserId } = args
  if (!store.issueVerifiedEventTicket) {
    return { status: 200, body: { received: true, updated: false, reason: 'ticket_store_unavailable' } }
  }
  const eventId = typeof meta.event_id === 'string' ? meta.event_id.trim() : ''
  const orderId = typeof meta.order_id === 'string' && meta.order_id.trim() ? meta.order_id.trim() : reference
  const buyerName = typeof meta.buyer_name === 'string' && meta.buyer_name.trim()
    ? meta.buyer_name.trim()
    : (typeof meta.attendee_name === 'string' && meta.attendee_name.trim() ? meta.attendee_name.trim() : 'Guest')
  // Webhook trusts stored order metadata (already verified by signature); allow up to the
  // platform ceiling of 100 per tier per order while amount verification stays authoritative.
  const normalized = normalizeTicketOrderItems(Array.isArray(meta.items) ? meta.items : null)
  if (!eventId || !normalized.ok) {
    return { status: 200, body: { received: true, updated: false, reason: 'invalid_ticket_metadata' } }
  }
  const items = normalized.items
  const storedUnitByTier = new Map<EventTicketPriceType, number>()
  if (Array.isArray(meta.items)) {
    for (const raw of meta.items) {
      if (!raw || typeof raw !== 'object') continue
      const rec = raw as Record<string, unknown>
      if (!isPurchasableTicketTier(rec.tier)) continue
      // 0 is a valid (free) unit price; null/absent means the unit was not snapshotted.
      const unit = typeof rec.unit_kobo === 'number' && Number.isFinite(rec.unit_kobo) && rec.unit_kobo >= 0
        ? Math.round(rec.unit_kobo)
        : null
      if (unit !== null) storedUnitByTier.set(rec.tier, unit)
    }
  }
  // Verify solely against the locked checkout snapshot (unit prices + quantities).
  // Never fall back to current event prices — an edited price must not change a paid order.
  const unitKoboFor = (tier: EventTicketPriceType): number | null => storedUnitByTier.get(tier) ?? null
  let expectedKobo = 0
  for (const item of items) {
    const unit = unitKoboFor(item.tier)
    if (unit === null) {
      return { status: 200, body: { received: true, updated: false, reason: 'ticket_snapshot_missing' } }
    }
    expectedKobo += unit * item.qty
  }
  if (amountKobo < expectedKobo) {
    await logPaymentAnomalySafely(store, {
      reference, product: 'event_ticket', reason: 'amount_mismatch',
      user_id: metaUserId, amount_kobo: amountKobo, metadata: { ...meta, expected_kobo: expectedKobo },
    })
    return { status: 200, body: { received: true, updated: false, reason: 'amount_mismatch' } }
  }
  const units = expandTicketOrderUnits(items)
  const rawNames = Array.isArray(meta.attendee_names) ? meta.attendee_names : []
  const attendeeNames = units.map((_, i) => {
    const custom = typeof rawNames[i] === 'string' ? String(rawNames[i]).trim() : ''
    return (custom || buyerName).slice(0, 80)
  })
  const attendeeEmail = typeof meta.attendee_email === 'string' ? meta.attendee_email : fallbackEmail

  const ticketEventKey = 'charge.success:' + reference + ':event_ticket'
  const claim = await claimWebhookEventSafely(store, {
    event_key: ticketEventKey,
    reference,
    event: 'charge.success',
    user_id: metaUserId,
  })
  if (!claim.ok) return { status: 500, body: { received: false, error: 'webhook_claim_failed' } }
  if (!claim.claimed) return { status: 200, body: { received: true, updated: false, duplicate: true } }

  if (store.completeTicketOrder) {
    let completion: { ok: boolean; reason?: string; duplicate?: boolean }
    try {
      completion = await store.completeTicketOrder({ reference })
    } catch {
      completion = { ok: false, reason: 'order_completion_exception' }
    }
    if (!completion.ok) {
      const reason = completion.reason ?? 'order_completion_failed'
      const permanent = reason.includes('insufficient_stock') || reason.includes('order_not_found') ||
        reason.includes('event_closed') || reason.includes('invalid_items') ||
        reason.includes('order_failed') || reason.includes('order_abandoned')
      if (!permanent) {
        await releaseWebhookEventSafely(store, ticketEventKey)
        return { status: 500, body: { received: false, error: 'ticket_order_confirmation_failed', reason } }
      }
      const anomalyReason = reason.includes('insufficient_stock') ? 'ticket_stock_exhausted_refund_required' : reason
      await logPaymentAnomalySafely(store, {
        reference, product: 'event_ticket', reason: anomalyReason,
        user_id: metaUserId, amount_kobo: amountKobo, metadata: { ...meta, order_id: orderId },
      })
      return { status: 200, body: { received: true, updated: false, reason: anomalyReason, order_id: orderId } }
    }
  }

  const tickets: { id: string; tier: EventTicketPriceType; attendee_name: string }[] = []
  for (let i = 0; i < units.length; i++) {
    const tier = units[i]
    const ticketId = deterministicTicketId(reference, i)
    let issued: { ticket_id: string } | null
    try {
      issued = await store.issueVerifiedEventTicket({
        event_id: eventId,
        ticket_type: tier,
        attendee_name: attendeeNames[i],
        attendee_email: attendeeEmail,
        amount_ngn: (unitKoboFor(tier) ?? 0) / 100,
        has_snack_pack: tier === 'SNACK_PACK',
        registration_id: null,
        user_id: metaUserId,
        paystack_reference: reference,
        ticket_id: ticketId,
        order_id: orderId,
      })
    } catch {
      issued = null
    }
    if (!issued) {
      await releaseWebhookEventSafely(store, ticketEventKey)
      return {
        status: 500,
        body: { received: false, updated: false, error: 'ticket_issuance_failed', order_id: orderId, issued_count: tickets.length },
      }
    }
    tickets.push({ id: issued.ticket_id || ticketId, tier, attendee_name: attendeeNames[i] })
  }
  await markCheckoutCompletedSafely(store, reference)
  return {
    status: 200,
    body: {
      received: true,
      updated: true,
      order_id: orderId,
      ticket_id: tickets[0]?.id ?? null,
      ticket_ids: tickets.map((t) => t.id),
      tickets,
      total_items: tickets.length,
    },
  }
}

async function processMarketplaceOrderWebhook(args: {
  reference: string
  amountKobo: number
  metaUserId: string | null
  meta: Record<string, unknown>
  store: WebhookStore
}): Promise<HandlerHttpResult> {
  const { reference, amountKobo, metaUserId, meta, store } = args
  if (!store.completeMarketplaceOrder) {
    return { status: 200, body: { received: true, updated: false, reason: 'marketplace_store_unavailable' } }
  }
  const eventKey = 'charge.success:' + reference + ':marketplace_order'
  const claim = await claimWebhookEventSafely(store, {
    event_key: eventKey,
    reference,
    event: 'charge.success',
    user_id: metaUserId,
  })
  if (!claim.ok) return { status: 500, body: { received: false, error: 'webhook_claim_failed' } }
  const replay = !claim.claimed

  let completion: { ok: boolean; reason?: string; duplicate?: boolean; order?: MarketplaceOrderInfo }
  try {
    completion = await store.completeMarketplaceOrder({ reference, paid_kobo: amountKobo })
  } catch {
    completion = { ok: false, reason: 'marketplace_order_completion_exception' }
  }
  if (!completion.ok) {
    const reason = completion.reason ?? 'marketplace_order_completion_failed'
    const permanent = reason.includes('order_not_found') || reason.includes('amount_mismatch') ||
      reason.includes('order_cancelled') || reason.includes('order_refunded')
    if (!permanent) {
      if (claim.claimed) await releaseWebhookEventSafely(store, eventKey)
      return { status: 500, body: { received: false, error: 'marketplace_order_confirmation_failed', reason } }
    }
    await logPaymentAnomalySafely(store, {
      reference,
      product: 'marketplace_order',
      reason: reason.includes('amount_mismatch') ? 'amount_mismatch' : reason,
      user_id: metaUserId,
      amount_kobo: amountKobo,
      metadata: { ...meta },
    })
    return { status: 200, body: { received: true, updated: false, reason, marketplace_order: completion.order ?? null } }
  }
  if (replay) {
    return { status: 200, body: { received: true, updated: false, duplicate: true, marketplace_order: completion.order ?? null } }
  }
  await markCheckoutCompletedSafely(store, reference)
  return {
    status: 200,
    body: {
      received: true,
      updated: true,
      duplicate: completion.duplicate === true,
      order_id: completion.order?.order_id,
      marketplace_order: completion.order ?? null,
    },
  }
}

async function processEventProductWebhook(args: {
  payload: PaystackWebhookPayload
  meta: Record<string, unknown>
  product: 'event_ticket' | 'event_team_registration' | 'marketplace_order'
  env: PaystackEnv
  store?: WebhookStore
}): Promise<HandlerHttpResult | null> {
  const { payload, meta, product, env } = args
  // Only verified charge.success events create passes or confirm team registration payments.
  if (payload.event !== 'charge.success') return null
  const data = payload.data ?? {}
  const reference = typeof data.reference === 'string' && data.reference.trim() ? data.reference.trim() : null
  if (!reference) {
    return { status: 200, body: { received: true, updated: false, reason: 'missing_reference' } }
  }
  const currency = typeof data.currency === 'string' ? data.currency.trim().toUpperCase() : ''
  if (currency !== PAYSTACK_CURRENCY) {
    return { status: 200, body: { received: true, updated: false, reason: 'unsupported_currency' } }
  }
  const amountKobo = data.amount
  if (typeof amountKobo !== 'number' || !Number.isFinite(amountKobo) || amountKobo <= 0) {
    return { status: 200, body: { received: true, updated: false, reason: 'invalid_amount' } }
  }
  const amountNgn = Math.round(amountKobo / 100)
  const metaUserId = typeof meta.user_id === 'string' && meta.user_id.trim() ? meta.user_id.trim() : null

  let store = args.store
  if (!store) {
    const server = validateServerSupabase(env)
    if (!server.ok) return server.result
    store = createSupabaseWebhookStore(server.url, server.serviceRoleKey)
  }

  if (product === 'marketplace_order') {
    return processMarketplaceOrderWebhook({ reference, amountKobo, metaUserId, meta, store })
  }

  if (product === 'event_team_registration') {
    if (!store.confirmEventTeamRegistrationPayment) return null
    const registrationId = typeof meta.registration_id === 'string' ? meta.registration_id.trim() : ''
    if (!registrationId) {
      return { status: 200, body: { received: true, updated: false, reason: 'missing_registration_id' } }
    }
    if (store.getTeamRegistrationPaymentInfo) {
      const info = await store.getTeamRegistrationPaymentInfo(registrationId)
      if (!info) {
        return { status: 200, body: { received: true, updated: false, reason: 'registration_not_found', registration_id: registrationId } }
      }
      const expectedKobo = Math.max(0, Math.round(info.amount_ngn)) * 100
      if (expectedKobo > 0 && amountKobo < expectedKobo) {
        await logPaymentAnomalySafely(store, {
          reference, product: 'event_team_registration', reason: 'amount_mismatch',
          user_id: metaUserId, amount_kobo: amountKobo, metadata: { ...meta, expected_kobo: expectedKobo },
        })
        return { status: 200, body: { received: true, updated: false, reason: 'amount_mismatch', registration_id: registrationId } }
      }
      if (info.payment_status === 'refunded') {
        await logPaymentAnomalySafely(store, {
          reference, product: 'event_team_registration', reason: 'registration_refunded',
          user_id: metaUserId, amount_kobo: amountKobo, metadata: { ...meta },
        })
        return { status: 200, body: { received: true, updated: false, reason: 'registration_refunded', registration_id: registrationId } }
      }
      if (info.payment_status === 'paid') {
        await logPaymentAnomalySafely(store, {
          reference, product: 'event_team_registration', reason: 'already_paid',
          user_id: metaUserId, amount_kobo: amountKobo, metadata: { ...meta },
        })
        return { status: 200, body: { received: true, updated: false, reason: 'already_paid', registration_id: registrationId } }
      }
    }
    const teamEventKey = 'charge.success:' + reference + ':event_team_registration'
    const teamClaim = await claimWebhookEventSafely(store, {
      event_key: teamEventKey,
      reference,
      event: 'charge.success',
      user_id: metaUserId,
    })
    if (!teamClaim.ok) {
      return { status: 500, body: { received: false, error: 'webhook_claim_failed' } }
    }
    if (!teamClaim.claimed) return { status: 200, body: { received: true, updated: false, duplicate: true } }

    let confirmed: { ok: boolean; error?: string }
    try {
      confirmed = await store.confirmEventTeamRegistrationPayment({
        registration_id: registrationId,
        payment_reference: reference,
        amount_ngn: amountNgn,
      })
    } catch {
      confirmed = { ok: false, error: 'team_payment_confirmation_exception' }
    }
    if (!confirmed.ok) {
      const errMsg = confirmed.error ?? 'team_payment_confirmation_failed'
      const reason = errMsg.includes('division_full')
        ? 'division_full'
        : errMsg.includes('already_paid')
          ? 'already_paid'
          : errMsg
      if (!isPermanentTeamPaymentError(errMsg)) {
        // Transient failure: release the claim and return 500 so Paystack retries this delivery.
        await releaseWebhookEventSafely(store, teamEventKey)
        return { status: 500, body: { received: false, error: 'team_payment_confirmation_failed', reason } }
      }
      if (reason === 'division_full' || reason === 'already_paid' || reason === 'duplicate_payment_reference') {
        await logPaymentAnomalySafely(store, {
          reference,
          product: 'event_team_registration',
          reason: reason === 'division_full' ? 'division_full_refund_required' : reason,
          user_id: metaUserId,
          amount_kobo: amountKobo,
          metadata: { ...meta },
        })
      }
      return {
        status: 200,
        body: { received: true, updated: false, reason, registration_id: registrationId },
      }
    }
    await markCheckoutCompletedSafely(store, reference)
    return {
      status: 200,
      body: { received: true, updated: true, registration_id: registrationId },
    }
  }

  // event_ticket
  if (!store.issueVerifiedEventTicket) return null
  if (Array.isArray(meta.items) || meta.kind === 'order') {
    return processEventTicketOrderWebhook({
      reference,
      meta,
      fallbackEmail: typeof data.customer?.email === 'string' ? data.customer.email : null,
      amountKobo,
      store,
      metaUserId,
    })
  }
  const eventId = typeof meta.event_id === 'string' ? meta.event_id.trim() : ''
  const ticketTypeRaw = typeof meta.ticket_type === 'string' ? meta.ticket_type.trim() : ''
  const attendeeName = typeof meta.attendee_name === 'string' ? meta.attendee_name.trim() : ''
  const validTypes = ['TEAM', 'SPECTATOR_REG', 'SPECTATOR_VIP', 'SNACK_PACK']
  if (!eventId || !attendeeName || !validTypes.includes(ticketTypeRaw)) {
    return { status: 200, body: { received: true, updated: false, reason: 'invalid_ticket_metadata' } }
  }
  const ticketType = ticketTypeRaw as EventTicketPriceType | 'TEAM'
  const isPurchasable = ticketType !== 'TEAM' && isPurchasableTicketTier(ticketType)
  const registrationId = typeof meta.registration_id === 'string' && meta.registration_id.trim()
    ? meta.registration_id.trim()
    : null
  const hasSnackPack = Boolean(meta.has_snack_pack) && isPurchasable

  let expectedKobo: number | null
  if (ticketType === 'TEAM') {
    if (registrationId && store.getEventRegistrationPaymentInfo) {
      const info = await store.getEventRegistrationPaymentInfo(registrationId)
      if (!info) {
        return { status: 200, body: { received: true, updated: false, reason: 'registration_not_found' } }
      }
      if (info.event_id !== eventId) {
        return { status: 200, body: { received: true, updated: false, reason: 'registration_event_mismatch' } }
      }
      if (info.payment_status === 'refunded') {
        await logPaymentAnomalySafely(store, {
          reference, product: 'event_ticket', reason: 'registration_refunded',
          user_id: metaUserId, amount_kobo: amountKobo, metadata: { ...meta },
        })
        return { status: 200, body: { received: true, updated: false, reason: 'registration_refunded' } }
      }
      if (info.payment_status === 'paid') {
        await logPaymentAnomalySafely(store, {
          reference, product: 'event_ticket', reason: 'already_paid',
          user_id: metaUserId, amount_kobo: amountKobo, metadata: { ...meta },
        })
        return { status: 200, body: { received: true, updated: false, reason: 'already_paid', ticket_id: null } }
      }
      expectedKobo = Math.max(0, Math.round(info.amount_ngn)) * 100
    } else if (typeof meta.amount_ngn === 'number' && Number.isFinite(meta.amount_ngn) && meta.amount_ngn >= 0) {
      expectedKobo = Math.round(meta.amount_ngn * 100)
    } else {
      return { status: 200, body: { received: true, updated: false, reason: 'amount_unverifiable' } }
    }
  } else {
    // Single-ticket legacy flow: verify solely against stored unit prices in the
    // metadata snapshot. Never fall back to current event prices — an edited price
    // must not change a verified order. Report a clear snapshot-missing reason when
    // no unit prices were locked at checkout.
    const storedUnitByTier = new Map<EventTicketPriceType, number>()
    if (Array.isArray(meta.items)) {
      for (const raw of meta.items) {
        if (!raw || typeof raw !== 'object') continue
        const rec = raw as Record<string, unknown>
        if (!isPurchasableTicketTier(rec.tier)) continue
        const unit = typeof rec.unit_kobo === 'number' && Number.isFinite(rec.unit_kobo) && rec.unit_kobo >= 0
          ? Math.round(rec.unit_kobo)
          : null
        if (unit !== null) storedUnitByTier.set(rec.tier, unit)
      }
    }
    const unitKoboFor = (tier: EventTicketPriceType): number | null => storedUnitByTier.get(tier) ?? null
    expectedKobo = unitKoboFor(ticketType)
    if (expectedKobo === null) {
      return { status: 200, body: { received: true, updated: false, reason: 'ticket_snapshot_missing' } }
    }
    if (hasSnackPack === true) {
      const snackKobo = unitKoboFor('SNACK_PACK')
      if (snackKobo !== null) expectedKobo += snackKobo
    }
  }
  if (expectedKobo > 0 && amountKobo < expectedKobo) {
    await logPaymentAnomalySafely(store, {
      reference, product: 'event_ticket', reason: 'amount_mismatch',
      user_id: metaUserId, amount_kobo: amountKobo, metadata: { ...meta, expected_kobo: expectedKobo },
    })
    return { status: 200, body: { received: true, updated: false, reason: 'amount_mismatch' } }
  }

  const ticketEventKey = 'charge.success:' + reference + ':event_ticket'
  const ticketClaim = await claimWebhookEventSafely(store, {
    event_key: ticketEventKey,
    reference,
    event: 'charge.success',
    user_id: metaUserId,
  })
  if (!ticketClaim.ok) {
    return { status: 500, body: { received: false, error: 'webhook_claim_failed' } }
  }
  if (!ticketClaim.claimed) return { status: 200, body: { received: true, updated: false, duplicate: true } }

  let issued: { ticket_id: string } | null
  try {
    issued = await store.issueVerifiedEventTicket({
      event_id: eventId,
      ticket_type: ticketType as 'TEAM' | 'SPECTATOR_REG' | 'SPECTATOR_VIP' | 'SNACK_PACK',
      attendee_name: attendeeName,
      attendee_email: typeof meta.attendee_email === 'string' ? meta.attendee_email : (data.customer?.email ?? null),
      amount_ngn: amountNgn,
      has_snack_pack: ticketType === 'SNACK_PACK' || hasSnackPack,
      registration_id: registrationId,
      user_id: metaUserId,
      paystack_reference: reference,
    })
  } catch {
    issued = null
  }
  if (!issued) {
    // Release the claim so Paystack's retry can re-attempt ticket issuance.
    await releaseWebhookEventSafely(store, ticketEventKey)
    return { status: 500, body: { received: false, error: 'ticket_issuance_failed' } }
  }
  if (ticketType === 'TEAM' && registrationId && store.markRegistrationPaidVerified) {
    let marked = false
    try {
      marked = await store.markRegistrationPaidVerified({
        registration_id: registrationId,
        paystack_reference: reference,
      })
    } catch {
      marked = false
    }
    if (!marked) {
      // Ticket upsert is idempotent on paystack_reference, so a retry is safe.
      await releaseWebhookEventSafely(store, ticketEventKey)
      return {
        status: 500,
        body: { received: false, updated: false, error: 'registration_payment_mark_failed', ticket_id: issued.ticket_id ?? null },
      }
    }
  }
  await markCheckoutCompletedSafely(store, reference)
  return { status: 200, body: { received: true, updated: true, ticket_id: issued.ticket_id ?? null } }
}

/**
 * Framework-agnostic Paystack webhook processor for Vercel serverless functions.
 * Preserves HMAC-SHA512 raw-body signature verification, paystack_webhook_events idempotency,
 * out-of-order protection, and stacking/clearing of expiry timestamps.
 */
export async function processPaystackWebhook(input: {
  method?: string
  signatureHeader?: string | string[]
  rawBody: string | Buffer
  env: PaystackEnv
  store?: WebhookStore
}): Promise<HandlerHttpResult> {
  if (input.method !== 'POST') {
    return { status: 405, body: { error: 'Use POST.' } }
  }

  const secretKey = input.env.PAYSTACK_SECRET_KEY
  if (!secretKey) {
    return { status: 503, body: { code: 'PAYSTACK_NOT_CONFIGURED', error: 'PAYSTACK_SECRET_KEY is not configured.' } }
  }

  if (!verifyPaystackSignature(input.rawBody, input.signatureHeader, secretKey)) {
    return { status: 401, body: { error: 'Invalid Paystack signature.' } }
  }

  let payload: PaystackWebhookPayload
  try {
    const text = Buffer.isBuffer(input.rawBody) ? input.rawBody.toString('utf8') : input.rawBody
    payload = JSON.parse(text) as PaystackWebhookPayload
  } catch {
    return { status: 400, body: { error: 'Invalid JSON payload.' } }
  }

  return processPaystackEventPayload({ payload, env: input.env, store: input.store })
}

/**
 * Applies a verified Paystack event payload idempotently. Shared by the HMAC-verified
 * webhook processor and the server-side /transaction/verify settlement path.
 */
export async function processPaystackEventPayload(input: {
  payload: PaystackWebhookPayload
  env: PaystackEnv
  store?: WebhookStore
}): Promise<HandlerHttpResult> {
  const payload = input.payload
  let webhookEnv: PaystackPlanCodes = input.env
  const event = payload?.event
  const metadataPlan = payload?.data?.metadata?.plan_code
  const webhookPlan = payload?.data?.plan?.plan_code
  if (
    typeof event === 'string' &&
    mapPaystackEventToStatus(event) &&
    !(typeof metadataPlan === 'string' && metadataPlan.trim()) &&
    typeof webhookPlan === 'string' &&
    webhookPlan.trim()
  ) {
    webhookEnv = await loadPaystackPlanCodes(input.env)
  }

  const update = extractWebhookUpdate(payload, webhookEnv)
  if (!update) {
    const meta = (payload?.data?.metadata ?? {}) as Record<string, unknown>
    const product = typeof meta.product === 'string' ? meta.product.trim() : ''
    if (product === 'event_ticket' || product === 'event_team_registration' || product === 'marketplace_order') {
      const handled = await processEventProductWebhook({
        payload,
        meta,
        product,
        env: input.env,
        store: input.store,
      })
      if (handled) return handled
    }
    return { status: 200, body: { received: true, ignored: true } }
  }

  let store = input.store
  if (!store) {
    const server = validateServerSupabase(input.env)
    if (!server.ok) return server.result
    store = createSupabaseWebhookStore(server.url, server.serviceRoleKey)
  }

  let targetUserId = update.user_id
  if (!targetUserId && update.paystack_subscription_code) {
    targetUserId = await store.findUserIdBySubscriptionCode(update.paystack_subscription_code)
  }
  if (!targetUserId && update.paystack_customer_code) {
    targetUserId = await store.findUserIdByCustomerCode(update.paystack_customer_code)
  }
  if (!targetUserId && update.email) {
    targetUserId = await store.findUserIdByEmail(update.email)
  }

  if (!targetUserId) {
    return { status: 200, body: { received: true, updated: false, reason: 'user_not_found' } }
  }

  // Atomic idempotency claim via paystack_webhook_events (prevents retry double-credits & races)
  const subClaim = await claimWebhookEventSafely(store, {
    event_key: update.event_key,
    reference: update.reference,
    event: update.event,
    user_id: targetUserId,
  })
  if (!subClaim.ok) {
    return { status: 500, body: { received: false, error: 'webhook_claim_failed' } }
  }
  if (!subClaim.claimed) {
    return { status: 200, body: { received: true, updated: false, duplicate: true } }
  }

  const current = await store.getProfile(targetUserId)
  if (current && !shouldApplyWebhookUpdate(current.subscription_updated_at, update.event_timestamp)) {
    return { status: 200, body: { received: true, updated: false, reason: 'stale_event' } }
  }

  const anchorMs = update.event_timestamp ? Date.parse(update.event_timestamp) : Date.now()
  const patch: Record<string, unknown> = {
    subscription_updated_at: update.event_timestamp ?? new Date().toISOString(),
  }
  if (update.paystack_customer_code) patch.paystack_customer_code = update.paystack_customer_code
  if (update.paystack_subscription_code) patch.paystack_subscription_code = update.paystack_subscription_code

  if (update.group === 'hooper_pro') {
    let nextProExpiresAt: string | null | undefined = undefined
    if (update.subscription_status === 'active') {
      if (update.billing_mode === 'recurring') {
        // Clear any stale expired one-time pass timestamp when activating recurring Hooper Pro
        nextProExpiresAt = null
      } else if (update.duration_days) {
        // Stack remaining paid days when renewing an active one-time pass
        const existingMs = current?.pro_expires_at ? Date.parse(current.pro_expires_at) : Number.NaN
        const baseMs = !Number.isNaN(existingMs) && existingMs > anchorMs ? existingMs : anchorMs
        nextProExpiresAt = addDaysFromMs(baseMs, update.duration_days)
      }
    }

    const isDuplicate =
      current &&
      sameTimestamp(current.subscription_updated_at, update.event_timestamp) &&
      current.subscription_status === update.subscription_status &&
      current.plan_code === update.plan_code &&
      (!update.paystack_customer_code || current.paystack_customer_code === update.paystack_customer_code) &&
      (!update.paystack_subscription_code || current.paystack_subscription_code === update.paystack_subscription_code)
    if (isDuplicate) {
      return { status: 200, body: { received: true, updated: false, duplicate: true } }
    }
    patch.subscription_status = update.subscription_status
    patch.plan_tier = update.plan_tier
    patch.plan_code = update.plan_code
    if (nextProExpiresAt !== undefined) {
      patch.pro_expires_at = nextProExpiresAt
    }
  } else {
    // Organizer tier updates
    if (update.organizer_event_credits_delta > 0) {
      if (current && sameTimestamp(current.subscription_updated_at, update.event_timestamp)) {
        return { status: 200, body: { received: true, updated: false, duplicate: true } }
      }
      if (store.incrementOrganizerEventCredits) {
        // Atomic + idempotent per webhook event_key; safe to retry after a later failure.
        let inc: { ok: boolean; error?: string }
        try {
          inc = await store.incrementOrganizerEventCredits(
            targetUserId,
            update.organizer_event_credits_delta,
            update.event_key,
          )
        } catch {
          inc = { ok: false, error: 'credit_increment_failed' }
        }
        if (!inc.ok) {
          await releaseWebhookEventSafely(store, update.event_key)
          return { status: 500, body: { received: false, error: inc.error ?? 'credit_increment_failed' } }
        }
      } else {
        patch.organizer_event_credits = (current?.organizer_event_credits ?? 0) + update.organizer_event_credits_delta
      }
    }
    if (update.organizer_status) {
      patch.organizer_status = update.organizer_status
      if (update.organizer_status === 'active' && update.billing_mode === 'recurring') {
        patch.organizer_expires_at = null
      }
    }
    if (update.organizer_expires_at) {
      patch.organizer_expires_at = update.organizer_expires_at
    }
  }

  const updateError = await store.updateProfile(targetUserId, patch)
  if (updateError) {
    // Release the claim so Paystack's retry re-applies this subscription update.
    await releaseWebhookEventSafely(store, update.event_key)
    return { status: 500, body: { received: false, error: updateError } }
  }

  await markCheckoutCompletedSafely(store, update.reference)

  const isNewActivation =
    update.group === 'hooper_pro'
      ? update.subscription_status === 'active' && current?.subscription_status !== 'active'
      : update.organizer_event_credits_delta > 0 || (update.organizer_status === 'active' && current?.organizer_status !== 'active')

  if (isNewActivation) {
    try {
      await store.logActivationEvent(targetUserId, update)
    } catch { /* non-fatal */ }
  }

  // Tournament ticket issuance (verified Paystack only) — metadata.product = 'event_ticket'
  let ticketIssued: string | null = null
  try {
    const meta = (payload.data?.metadata ?? {}) as Record<string, unknown>
    const product = typeof meta.product === 'string' ? meta.product : ''
    if (update.event === 'charge.success' && product === 'event_ticket' && update.reference && store.issueVerifiedEventTicket) {
      const eventId = typeof meta.event_id === 'string' ? meta.event_id : ''
      const ticketType = typeof meta.ticket_type === 'string' ? meta.ticket_type : ''
      const attendeeName = typeof meta.attendee_name === 'string' ? meta.attendee_name : ''
      const amountNgn = typeof meta.amount_ngn === 'number' ? meta.amount_ngn : Math.round((payload.data?.amount ?? 0) / 100)
      const validTypes = ['TEAM', 'SPECTATOR_REG', 'SPECTATOR_VIP', 'SNACK_PACK']
      if (eventId && attendeeName && validTypes.includes(ticketType)) {
        const issued = await store.issueVerifiedEventTicket({
          event_id: eventId,
          ticket_type: ticketType as 'TEAM' | 'SPECTATOR_REG' | 'SPECTATOR_VIP' | 'SNACK_PACK',
          attendee_name: attendeeName,
          attendee_email: typeof meta.attendee_email === 'string' ? meta.attendee_email : update.email,
          amount_ngn: amountNgn,
          has_snack_pack: Boolean(meta.has_snack_pack),
          registration_id: typeof meta.registration_id === 'string' ? meta.registration_id : null,
          user_id: typeof meta.user_id === 'string' ? meta.user_id : targetUserId,
          paystack_reference: update.reference,
        })
        ticketIssued = issued?.ticket_id ?? null
        if (ticketType === 'TEAM' && typeof meta.registration_id === 'string' && store.markRegistrationPaidVerified) {
          await store.markRegistrationPaidVerified({
            registration_id: meta.registration_id,
            paystack_reference: update.reference,
          })
        }
      }
    }
  } catch {
    /* ticket issuance must not fail the subscription webhook ack */
  }

  return {
    status: 200,
    body: {
      received: true,
      updated: true,
      user_id: targetUserId,
      group: update.group,
      plan_code: update.plan_code,
      subscription_status: update.subscription_status,
      organizer_status: update.organizer_status,
      organizer_event_credits_delta: update.organizer_event_credits_delta,
      ticket_id: ticketIssued,
    },
  }
}

// ---------------------------------------------------------------------------
// Server-side verification (/api/paystack/verify) + reconciliation helpers
// ---------------------------------------------------------------------------

export const PAYSTACK_REFERENCE_RE = /^[A-Za-z0-9._=-]{6,100}$/

export interface PaystackVerifyInput {
  method?: string
  authHeader?: string | string[]
  body: Record<string, unknown>
  env: PaystackEnv
  fetchImpl?: typeof fetch
  verifyUser?: (token: string, supabaseUrl: string, supabaseKey: string) => Promise<{ id: string; email: string } | null>
  store?: WebhookStore
}

/** Calls Paystack GET /transaction/verify/:reference using the server secret key. */
export async function fetchPaystackVerification(
  reference: string,
  env: PaystackEnv,
  fetchImpl?: typeof fetch,
): Promise<{ ok: true; tx: Record<string, unknown> } | { ok: false; result: HandlerHttpResult }> {
  const doFetch = fetchImpl ?? fetch
  const timeout = withAbortTimeout(PAYSTACK_REQUEST_TIMEOUT_MS)
  let res: Response
  try {
    res = await doFetch('https://api.paystack.co/transaction/verify/' + encodeURIComponent(reference), {
      method: 'GET',
      headers: {
        Authorization: 'Bearer ' + env.PAYSTACK_SECRET_KEY!,
        'Content-Type': 'application/json',
      },
      signal: timeout.signal,
    })
  } catch {
    const timedOut = Boolean(timeout.signal?.aborted)
    return {
      ok: false,
      result: {
        status: timedOut ? 504 : 502,
        body: {
          code: timedOut ? 'PAYSTACK_TIMEOUT' : 'PAYSTACK_UNREACHABLE',
          error: timedOut
            ? 'Paystack did not respond in time. Please try again.'
            : 'Could not reach Paystack to verify this payment. Check your connection and try again.',
        },
      },
    }
  } finally {
    timeout.cancel()
  }
  const json = (await res.json().catch(() => null)) as
    | { status?: boolean; message?: string; data?: Record<string, unknown> }
    | null
  if (!res.ok || !json?.status || !json.data || typeof json.data !== 'object') {
    return {
      ok: false,
      result: {
        status: 502,
        body: { code: 'PAYSTACK_VERIFY_FAILED', error: json?.message ?? 'Could not verify payment with Paystack.' },
      },
    }
  }
  return { ok: true, tx: json.data }
}

/** Builds the charge.success payload shape from a verified Paystack transaction. */
export function synthesizeVerifiedChargePayload(
  tx: Record<string, unknown>,
  reference: string,
  fallbackEmail?: string | null,
): PaystackWebhookPayload {
  const customer = (tx.customer && typeof tx.customer === 'object' ? tx.customer : {}) as Record<string, unknown>
  const metadata = (tx.metadata && typeof tx.metadata === 'object' ? tx.metadata : {}) as Record<string, unknown>
  let plan: { plan_code?: string } | undefined
  if (tx.plan && typeof tx.plan === 'object') {
    const p = tx.plan as Record<string, unknown>
    if (typeof p.plan_code === 'string') plan = { plan_code: p.plan_code }
  } else if (typeof tx.plan === 'string' && tx.plan.trim()) {
    plan = { plan_code: tx.plan.trim() }
  }
  const customerEmail = typeof customer.email === 'string' && customer.email.trim() ? customer.email : fallbackEmail ?? undefined
  return {
    event: 'charge.success',
    data: {
      id: typeof tx.id === 'number' || typeof tx.id === 'string' ? tx.id : undefined,
      reference,
      amount: typeof tx.amount === 'number' ? tx.amount : undefined,
      currency: typeof tx.currency === 'string' ? tx.currency : undefined,
      paid_at: typeof tx.paid_at === 'string' ? tx.paid_at : (typeof tx.created_at === 'string' ? tx.created_at : undefined),
      created_at: typeof tx.created_at === 'string' ? tx.created_at : undefined,
      subscription_code: typeof tx.subscription_code === 'string' ? tx.subscription_code : undefined,
      customer: {
        email: customerEmail,
        customer_code: typeof customer.customer_code === 'string' ? customer.customer_code : undefined,
      },
      metadata: {
        ...metadata,
        user_id: typeof metadata.user_id === 'string' ? metadata.user_id : undefined,
        plan_code: typeof metadata.plan_code === 'string' ? metadata.plan_code : undefined,
      },
      plan,
    },
  }
}

/**
 * Verifies a Paystack transaction reference for the signed-in user and settles it
 * through the same idempotent path as the webhook. Covers missed/delayed webhooks.
 */
export async function processPaystackVerify(input: PaystackVerifyInput): Promise<HandlerHttpResult> {
  if (input.method !== 'POST') {
    return { status: 405, body: { code: 'METHOD_NOT_ALLOWED', error: 'Use POST.' } }
  }
  if (!input.env.PAYSTACK_SECRET_KEY) {
    return { status: 503, body: { code: 'PAYSTACK_NOT_CONFIGURED', error: PAYSTACK_NOT_CONFIGURED_ERROR } }
  }
  const server = validateServerSupabase(input.env)
  if (!server.ok) return server.result

  const token = readBearerToken(input.authHeader)
  if (!token) {
    return { status: 401, body: { code: 'UNAUTHORIZED', error: 'Missing Authorization Bearer token.' } }
  }
  const verifiedUser = await verifySupabaseUser(input, server.url, server.serviceRoleKey, token)
  if (!verifiedUser) {
    return { status: 401, body: { code: 'INVALID_SESSION', error: 'Invalid or expired session.' } }
  }

  const reference = typeof input.body.reference === 'string' ? input.body.reference.trim() : ''
  if (!reference || !PAYSTACK_REFERENCE_RE.test(reference)) {
    return { status: 400, body: { code: 'INVALID_REFERENCE', error: 'A valid Paystack transaction reference is required.' } }
  }

  const fetched = await fetchPaystackVerification(reference, input.env, input.fetchImpl)
  if (!fetched.ok) return fetched.result
  const tx = fetched.tx

  const paystackStatus = typeof tx.status === 'string' ? tx.status : 'unknown'
  if (paystackStatus !== 'success') {
    return {
      status: 200,
      body: { verified: true, paid: false, updated: false, reference, paystack_status: paystackStatus },
    }
  }

  const currency = typeof tx.currency === 'string' ? tx.currency.trim().toUpperCase() : ''
  if (currency !== PAYSTACK_CURRENCY) {
    return {
      status: 200,
      body: { verified: true, paid: false, updated: false, reference, reason: 'unsupported_currency' },
    }
  }
  if (typeof tx.reference === 'string' && tx.reference !== reference) {
    return { status: 400, body: { code: 'REFERENCE_MISMATCH', error: 'Payment reference mismatch.' } }
  }
  if (typeof tx.amount !== 'number' || !Number.isFinite(tx.amount) || tx.amount < 0) {
    return {
      status: 200,
      body: { verified: true, paid: false, updated: false, reference, reason: 'invalid_amount' },
    }
  }

  const metadata = (tx.metadata && typeof tx.metadata === 'object' ? tx.metadata : {}) as Record<string, unknown>
  const metaUserId = typeof metadata.user_id === 'string' ? metadata.user_id.trim() : ''
  if (!metaUserId || metaUserId !== verifiedUser.id) {
    return { status: 403, body: { code: 'NOT_PAYMENT_OWNER', error: 'This payment does not belong to your account.' } }
  }
  const productRaw = typeof metadata.product === 'string' ? metadata.product.trim() : ''
  const planCodeRaw = typeof metadata.plan_code === 'string' ? metadata.plan_code.trim() : ''
  const isSubscription = Boolean(planCodeRaw && Object.prototype.hasOwnProperty.call(PLAN_CATALOG, planCodeRaw))
  const isEventProduct = productRaw === 'event_ticket' || productRaw === 'event_team_registration' ||
    productRaw === 'marketplace_order'
  if (!isSubscription && !isEventProduct) {
    return { status: 400, body: { code: 'UNKNOWN_PAYMENT_PRODUCT', error: 'This payment is not a goodStat checkout.' } }
  }

  if (isSubscription) {
    const offer = PLAN_CATALOG[planCodeRaw as PlanOfferCode]
    if (typeof tx.amount !== 'number' || tx.amount < offer.amountKobo) {
      return {
        status: 200,
        body: { verified: true, paid: true, updated: false, duplicate: false, reference, product: 'subscription', plan_code: planCodeRaw, reason: 'amount_mismatch' },
      }
    }
  }

  const payload = synthesizeVerifiedChargePayload(tx, reference, verifiedUser.email)
  const store = input.store ?? createSupabaseWebhookStore(server.url, server.serviceRoleKey)
  const result = await processPaystackEventPayload({ payload, env: input.env, store })
  if (result.status >= 400) return result

  const body = result.body
  const ignored = body.ignored === true
  const updated = body.updated === true
  const duplicate = body.duplicate === true
  const reason = typeof body.reason === 'string'
    ? body.reason
    : ignored
      ? 'not_settled'
      : (!updated && !duplicate ? 'not_settled' : undefined)
  return {
    status: 200,
    body: {
      verified: true,
      paid: true,
      reference,
      product: isSubscription ? 'subscription' : productRaw,
      plan_code: isSubscription ? planCodeRaw : undefined,
      updated,
      duplicate,
      reason,
      ticket_id: body.ticket_id,
      registration_id: body.registration_id,
      order_id: body.order_id,
      marketplace_order: body.marketplace_order,
    },
  }
}

// ---------------------------------------------------------------------------
// Diagnostics (/api/paystack/health) — booleans only, never secret values
// ---------------------------------------------------------------------------

export interface PaystackHealthProbeResult {
  billing_settings_table: boolean
  hooper_monthly_plan_code_configured: boolean
  organizer_monthly_plan_code_configured: boolean
  webhook_events_table: boolean
  checkouts_table: boolean
}

export type PaystackHealthProbe = (
  supabaseUrl: string,
  serviceRoleKey: string,
) => Promise<PaystackHealthProbeResult>

async function defaultPaystackHealthProbe(supabaseUrl: string, serviceRoleKey: string): Promise<PaystackHealthProbeResult> {
  const sb = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } })
  let billing_settings_table = false
  let hooper = false
  let organizer = false
  let webhook_events_table = false
  try {
    const res = await sb
      .from('billing_settings')
      .select('hooper_monthly_plan_code, organizer_monthly_plan_code')
      .eq('id', 1)
      .maybeSingle()
    if (!res.error) {
      billing_settings_table = true
      const row = (res.data ?? {}) as { hooper_monthly_plan_code?: string | null; organizer_monthly_plan_code?: string | null }
      hooper = Boolean(row.hooper_monthly_plan_code && row.hooper_monthly_plan_code.trim())
      organizer = Boolean(row.organizer_monthly_plan_code && row.organizer_monthly_plan_code.trim())
    }
  } catch { /* reported via false flags */ }
  try {
    const res = await sb.from('paystack_webhook_events').select('event_key').limit(1)
    webhook_events_table = !res.error
  } catch { webhook_events_table = false }
  let checkouts_table = false
  try {
    const res = await sb.from('paystack_checkouts').select('reference').limit(1)
    checkouts_table = !res.error
  } catch { checkouts_table = false }
  return {
    billing_settings_table,
    hooper_monthly_plan_code_configured: hooper,
    organizer_monthly_plan_code_configured: organizer,
    webhook_events_table,
    checkouts_table,
  }
}

export async function processPaystackHealth(
  env: PaystackEnv,
  probe?: PaystackHealthProbe,
): Promise<HandlerHttpResult> {
  const secret = env.PAYSTACK_SECRET_KEY
  const mode = typeof secret === 'string' && secret.trim()
    ? secret.startsWith('sk_live_')
      ? 'live'
      : secret.startsWith('sk_test_')
        ? 'test'
        : 'unknown'
    : 'missing'
  const supabaseUrl = env.SUPABASE_URL ?? env.VITE_SUPABASE_URL
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY
  const serviceRoleValid = isServiceRoleKey(serviceRoleKey)

  let db: PaystackHealthProbeResult | null = null
  if (supabaseUrl && serviceRoleValid && serviceRoleKey) {
    try {
      db = await (probe ?? defaultPaystackHealthProbe)(supabaseUrl, serviceRoleKey)
    } catch {
      db = null
    }
  }

  const origins = [normalizeOrigin(env.APP_URL), normalizeOrigin(env.VERCEL_URL)]
    .filter((o): o is string => Boolean(o))
  const hooperConfigured = Boolean(
    db?.hooper_monthly_plan_code_configured ||
    env.PAYSTACK_PLAN_HOOPER_MONTHLY?.trim() ||
    env.PAYSTACK_PLAN_CODE?.trim(),
  )
  const organizerConfigured = Boolean(
    db?.organizer_monthly_plan_code_configured || env.PAYSTACK_PLAN_ORGANIZER_MONTHLY?.trim(),
  )

  const checks = {
    paystack_secret_key: Boolean(secret),
    paystack_secret_key_mode: mode,
    supabase_url: Boolean(supabaseUrl),
    supabase_service_role_key: Boolean(serviceRoleKey),
    supabase_service_role_key_valid: serviceRoleValid,
    app_url: Boolean(normalizeOrigin(env.APP_URL)),
    vercel_url: Boolean(normalizeOrigin(env.VERCEL_URL)),
    billing_settings_table: db ? db.billing_settings_table : null,
    webhook_events_table: db ? db.webhook_events_table : null,
    checkouts_table: db ? db.checkouts_table : null,
    hooper_monthly_plan_code_configured: hooperConfigured,
    organizer_monthly_plan_code_configured: organizerConfigured,
  }

  const problems: string[] = []
  if (!checks.paystack_secret_key) problems.push('PAYSTACK_SECRET_KEY is missing in Vercel.')
  if (!checks.supabase_url) problems.push('SUPABASE_URL is missing in Vercel.')
  if (!checks.supabase_service_role_key) problems.push('SUPABASE_SERVICE_ROLE_KEY is missing in Vercel.')
  else if (!serviceRoleValid) problems.push('SUPABASE_SERVICE_ROLE_KEY is not a service-role key (looks like an anon/publishable key).')
  if (db && !db.billing_settings_table) problems.push('billing_settings table is missing — apply migration 0024_billing_settings.sql.')
  if (db && !db.webhook_events_table) problems.push('paystack_webhook_events table is missing — apply migration 0016_freemium_tiers.sql.')
  if (db && !db.checkouts_table) problems.push('paystack_checkouts table is missing — apply migration 0027_paystack_settlement_hardening.sql.')
  if (!db && supabaseUrl && serviceRoleValid) problems.push('Could not probe Supabase billing tables — check the project URL/keys.')
  if (!hooperConfigured) problems.push('Hooper Pro monthly plan code is not configured (billing_settings row or PAYSTACK_PLAN_HOOPER_MONTHLY).')
  if (!organizerConfigured) problems.push('Organizer Pro monthly plan code is not configured (billing_settings row or PAYSTACK_PLAN_ORGANIZER_MONTHLY).')
  if (!checks.app_url && !checks.vercel_url) problems.push('Neither APP_URL nor VERCEL_URL is set — Paystack callback URLs cannot be allowlisted.')

  const ok = Boolean(secret) &&
    Boolean(supabaseUrl) &&
    serviceRoleValid &&
    db?.billing_settings_table === true &&
    db?.webhook_events_table === true &&
    db?.checkouts_table === true
  const origin = origins[0] ?? null

  return {
    status: 200,
    body: {
      ok,
      checks,
      callback_origins: origins,
      webhook_url: origin ? origin + '/api/paystack/webhook' : null,
      verify_endpoint: origin ? origin + '/api/paystack/verify' : null,
      problems,
      message: ok
        ? (problems.length === 0 ? 'Paystack server configuration looks healthy.' : 'Paystack core configuration is healthy — optional items need attention.')
        : 'Paystack configuration needs attention — see problems.',
      checked_at: new Date().toISOString(),
    },
  }
}
