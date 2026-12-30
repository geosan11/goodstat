export interface VerifiedMarketplaceOrderItem {
  listing_id: string
  listing_title: string
  variant_id: string | null
  variant_label: string | null
  qty: number
  unit_price_ngn: number
  amount_kobo: number
  fulfillment_mode: 'instant_pickup' | 'preorder'
}

export interface VerifiedMarketplaceOrder {
  order_id: string
  reference: string
  listing_id: string
  listing_title: string
  variant_id: string | null
  variant_label: string | null
  qty: number
  unit_price_ngn: number
  total_kobo: number
  fulfillment_mode: 'instant_pickup' | 'preorder'
  status: string
  items: VerifiedMarketplaceOrderItem[]
  event_id: string | null
  pickup_note: string | null
}

export interface PaystackVerifyResult {
  ok: boolean
  paid?: boolean
  updated?: boolean
  duplicate?: boolean
  reason?: string
  product?: string
  ticketId?: string | null
  registrationId?: string | null
  orderId?: string
  marketplaceOrder?: VerifiedMarketplaceOrder | null
  error?: string
  notConfigured?: boolean
}

function asMarketplaceOrderItem(raw: unknown): VerifiedMarketplaceOrderItem | null {
  if (!raw || typeof raw !== 'object') return null
  const i = raw as Record<string, unknown>
  if (typeof i.listing_id !== 'string' || !i.listing_id) return null
  const qty = Number(i.qty ?? 1)
  const unit = Number(i.unit_price_ngn ?? 0)
  return {
    listing_id: i.listing_id,
    listing_title: typeof i.listing_title === 'string' ? i.listing_title : '',
    variant_id: typeof i.variant_id === 'string' ? i.variant_id : null,
    variant_label: typeof i.variant_label === 'string' ? i.variant_label : null,
    qty: Number.isFinite(qty) && qty > 0 ? Math.floor(qty) : 1,
    unit_price_ngn: Number.isFinite(unit) ? unit : 0,
    amount_kobo: Number.isFinite(Number(i.amount_kobo)) ? Number(i.amount_kobo) : unit * (Number.isFinite(qty) ? qty : 1) * 100,
    fulfillment_mode: i.fulfillment_mode === 'preorder' ? 'preorder' : 'instant_pickup',
  }
}

function asMarketplaceOrder(raw: unknown): VerifiedMarketplaceOrder | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  if (typeof o.order_id !== 'string' || !o.order_id) return null
  const listingId = typeof o.listing_id === 'string' ? o.listing_id : ''
  const listingTitle = typeof o.listing_title === 'string' ? o.listing_title : ''
  const variantId = typeof o.variant_id === 'string' ? o.variant_id : null
  const variantLabel = typeof o.variant_label === 'string' ? o.variant_label : null
  const qty = Number(o.qty ?? 1)
  const unitPrice = Number(o.unit_price_ngn ?? 0)
  const fulfillmentMode = o.fulfillment_mode === 'preorder' ? 'preorder' : 'instant_pickup'
  const parsedItems = Array.isArray(o.items)
    ? o.items.map(asMarketplaceOrderItem).filter((v): v is VerifiedMarketplaceOrderItem => Boolean(v))
    : []
  const items: VerifiedMarketplaceOrderItem[] = parsedItems.length > 0
    ? parsedItems
    : listingId ? [{
        listing_id: listingId,
        listing_title: listingTitle,
        variant_id: variantId,
        variant_label: variantLabel,
        qty: Number.isFinite(qty) && qty > 0 ? qty : 1,
        unit_price_ngn: Number.isFinite(unitPrice) ? unitPrice : 0,
        amount_kobo: Number(o.total_kobo ?? 0),
        fulfillment_mode: fulfillmentMode,
      }] : []
  return {
    order_id: o.order_id,
    reference: typeof o.reference === 'string' ? o.reference : '',
    listing_id: listingId,
    listing_title: listingTitle,
    variant_id: variantId,
    variant_label: variantLabel,
    qty: Number(o.qty ?? 1),
    unit_price_ngn: Number(o.unit_price_ngn ?? 0),
    total_kobo: Number(o.total_kobo ?? 0),
    fulfillment_mode: fulfillmentMode,
    status: typeof o.status === 'string' ? o.status : 'paid',
    items,
    event_id: typeof o.event_id === 'string' ? o.event_id : null,
    pickup_note: typeof o.pickup_note === 'string' ? o.pickup_note : null,
  }
}

/**
 * Confirms a Paystack reference server-side (covers missed/delayed webhooks).
 * The server verifies with Paystack, checks ownership and settles idempotently.
 */
export async function verifyPaystackPayment(
  accessToken: string | null,
  reference: string | null | undefined,
): Promise<PaystackVerifyResult> {
  if (!accessToken) return { ok: false, error: 'Sign in first to confirm this payment.' }
  if (!reference || !reference.trim()) return { ok: false, error: 'Missing payment reference.' }
  try {
    const res = await fetch('/api/paystack/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken },
      body: JSON.stringify({ reference: reference.trim() }),
    })
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok) {
      return {
        ok: false,
        notConfigured: res.status === 503,
        error: typeof data.error === 'string' ? data.error : 'Could not verify payment.',
      }
    }
    return {
      ok: true,
      paid: data.paid !== false,
      updated: data.updated === true,
      duplicate: data.duplicate === true,
      reason: typeof data.reason === 'string' ? data.reason : undefined,
      product: typeof data.product === 'string' ? data.product : undefined,
      ticketId: typeof data.ticket_id === 'string' ? data.ticket_id : null,
      registrationId: typeof data.registration_id === 'string' ? data.registration_id : null,
      orderId: typeof data.order_id === 'string' ? data.order_id : undefined,
      marketplaceOrder: asMarketplaceOrder(data.marketplace_order),
    }
  } catch {
    return { ok: false, error: 'Network error contacting verification endpoint. Check your connection.' }
  }
}

export interface StartMarketplaceOrderItemInput {
  itemId: string
  variantId?: string | null
  qty: number
}

export interface StartMarketplaceOrderInput {
  /** Multi-item cart lines (food/drinks + merch variants); legacy single-item fields still work. */
  items?: StartMarketplaceOrderItemInput[]
  itemId?: string
  variantId?: string | null
  qty?: number
  eventId?: string | null
  buyerName?: string
  pickupNote?: string | null
  callbackUrl?: string
}

/** Starts a real Paystack checkout for a marketplace order via /api/paystack/initialize. */
export async function startMarketplaceOrderCheckout(
  accessToken: string | null,
  input: StartMarketplaceOrderInput,
): Promise<{ ok: boolean; authorizationUrl?: string; error?: string; notConfigured?: boolean }> {
  if (!accessToken) return { ok: false, error: 'Sign in first to buy on goodStat Marketplace.' }
  const callbackUrl = input.callbackUrl ?? window.location.origin + '/marketplace?payment=callback'
  const items = Array.isArray(input.items) && input.items.length > 0
    ? input.items.map((i) => ({ itemId: i.itemId, variantId: i.variantId ?? null, qty: i.qty }))
    : input.itemId ? [{ itemId: input.itemId, variantId: input.variantId ?? null, qty: input.qty ?? 1 }] : []
  try {
    const res = await fetch('/api/paystack/initialize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken },
      body: JSON.stringify({
        product: 'marketplace_order',
        items,
        eventId: input.eventId ?? undefined,
        buyerName: input.buyerName ?? undefined,
        pickupNote: input.pickupNote ?? undefined,
        callback_url: callbackUrl,
      }),
    })
    const data = (await res.json().catch(() => ({}))) as { authorization_url?: string; error?: string; code?: string }
    if (!res.ok) {
      return {
        ok: false,
        notConfigured: res.status === 503 || data.code === 'PAYSTACK_NOT_CONFIGURED',
        error: data.error ?? 'Could not start Paystack checkout.',
      }
    }
    if (!data.authorization_url) return { ok: false, error: 'Paystack did not return a checkout URL.' }
    return { ok: true, authorizationUrl: data.authorization_url }
  } catch {
    return { ok: false, error: 'Network error contacting checkout endpoint. Check your connection.' }
  }
}
