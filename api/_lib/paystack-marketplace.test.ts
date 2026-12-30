import { createHmac } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  processPaystackInitialize,
  processPaystackVerify,
  processPaystackWebhook,
  type EventCheckoutLookups,
  type PaystackEnv,
  type WebhookStore,
} from './paystack.js'

const SECRET = 'sk_test_marketplace_secret'
const SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig'
const baseEnv: PaystackEnv = {
  PAYSTACK_SECRET_KEY: SECRET,
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY,
  APP_URL: 'https://goodstat.vercel.app',
  NODE_ENV: 'production',
}

const teeListing = {
  id: 'listing-1',
  title: 'goodStat Launch Tee',
  price_ngn: 7500,
  status: 'active',
  quantity: 9,
  fulfillment_mode: 'instant_pickup',
  variants: [
    { id: 'size-s', label: 'Size S', stock: 2 },
    { id: 'size-m', label: 'Size M', stock: 5 },
    { id: 'size-l', label: 'Size L', stock: 0 },
  ],
  deleted_at: null,
  seller_user_id: 'seller-1',
}

function sign(raw: string): string {
  return createHmac('sha512', SECRET).update(raw).digest('hex')
}

function makeLookups(overrides: Partial<EventCheckoutLookups> = {}): EventCheckoutLookups {
  return {
    getEvent: async () => null,
    getEventRegistration: async () => null,
    getTeamRegistration: async () => null,
    checkTeamCheckoutEligibility: async () => null,
    getMarketplaceListing: async () => teeListing,
    reserveMarketplaceOrder: async () => ({ ok: true }),
    ...overrides,
  }
}

function makeStore(overrides: Partial<WebhookStore> = {}): WebhookStore {
  return {
    findUserIdBySubscriptionCode: async () => null,
    findUserIdByCustomerCode: async () => null,
    findUserIdByEmail: async () => null,
    getProfile: async () => null,
    updateProfile: async () => null,
    logActivationEvent: async () => {},
    ...overrides,
  }
}

async function runInit(body: Record<string, unknown>, lookups: Partial<EventCheckoutLookups> = makeLookups()) {
  let sent: Record<string, unknown> | undefined
  const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    sent = JSON.parse(String(init?.body)) as Record<string, unknown>
    return new Response(JSON.stringify({
      status: true,
      data: { authorization_url: 'https://checkout.paystack.com/mkt', reference: String(sent?.reference ?? 'ref') },
    }), { status: 200 })
  })
  const result = await processPaystackInitialize({
    method: 'POST',
    authHeader: 'Bearer user-jwt',
    body: { product: 'marketplace_order', ...body },
    env: baseEnv,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    verifyUser: async () => ({ id: 'buyer-1', email: 'buyer@example.com' }),
    lookups,
    recordCheckout: async () => {},
  })
  return { result, sent }
}

async function runWebhook(payload: Record<string, unknown>, store: WebhookStore) {
  const raw = JSON.stringify(payload)
  return processPaystackWebhook({ method: 'POST', signatureHeader: sign(raw), rawBody: raw, env: baseEnv, store })
}

describe('initialize: marketplace_order pricing + variant stock', () => {
  it('prices item variants server-side and reserves the order atomically', async () => {
    const reserveMarketplaceOrder = vi.fn(async () => ({ ok: true }))
    const { result, sent } = await runInit(
      { items: [{ itemId: 'listing-1', variantId: 'size-m', qty: 2 }], amount: 1, buyerName: 'Ada', pickupNote: 'Gate 2' },
      makeLookups({ reserveMarketplaceOrder }),
    )
    expect(result.status).toBe(200)
    const reference = String(sent?.reference)
    expect(reference).toMatch(/^gs_/)
    expect(result.body).toMatchObject({
      product: 'marketplace_order',
      order_id: reference,
      listing_id: 'listing-1',
      listing_title: 'goodStat Launch Tee',
      variant_id: 'size-m',
      variant_label: 'Size M',
      qty: 2,
      total_kobo: 1_500_000,
      pickup_note: 'Gate 2',
    })
    expect(sent).toMatchObject({
      amount: 7500 * 2 * 100,
      currency: 'NGN',
      reference,
      callback_url: 'https://goodstat.vercel.app/marketplace?payment=callback',
      metadata: {
        product: 'marketplace_order',
        order_id: reference,
        listing_id: 'listing-1',
        listing_title: 'goodStat Launch Tee',
        variant_id: 'size-m',
        variant_label: 'Size M',
        qty: 2,
        unit_price_ngn: 7500,
        total_kobo: 1_500_000,
        fulfillment_mode: 'instant_pickup',
        pickup_note: 'Gate 2',
        buyer_name: 'Ada',
        user_id: 'buyer-1',
        items: [{
          listing_id: 'listing-1',
          listing_title: 'goodStat Launch Tee',
          variant_id: 'size-m',
          variant_label: 'Size M',
          qty: 2,
          unit_price_ngn: 7500,
          amount_kobo: 1_500_000,
          fulfillment_mode: 'instant_pickup',
        }],
      },
    })
    expect(reserveMarketplaceOrder).toHaveBeenCalledWith({
      reference,
      buyer_user_id: 'buyer-1',
      items: [{ listing_id: 'listing-1', variant_id: 'size-m', qty: 2 }],
      buyer_name: 'Ada',
      event_id: null,
      pickup_note: 'Gate 2',
    })
  })

  it('accepts a multi-item cart across variants and sums DB prices', async () => {
    const snack = {
      id: 'listing-2',
      title: 'Game-day Small Chops',
      price_ngn: 2000,
      status: 'active',
      quantity: 12,
      fulfillment_mode: 'instant_pickup',
      variants: [],
      deleted_at: null,
      seller_user_id: 'seller-1',
    }
    const reserveMarketplaceOrder = vi.fn(async () => ({ ok: true }))
    const lookups = makeLookups({
      getMarketplaceListing: async (id) => (id === 'listing-2' ? snack : teeListing),
      reserveMarketplaceOrder,
    })
    const { result, sent } = await runInit(
      {
        items: [
          { itemId: 'listing-1', variantId: 'size-m', qty: 1 },
          { itemId: 'listing-2', qty: 3 },
        ],
        buyerName: 'Tunde',
      },
      lookups,
    )
    expect(result.status).toBe(200)
    const total = 7500 + 2000 * 3
    expect(sent).toMatchObject({ amount: total * 100 })
    expect((result.body as { items: unknown[] }).items).toHaveLength(2)
    expect((result.body as { qty: number }).qty).toBe(4)
    expect(reserveMarketplaceOrder).toHaveBeenCalledWith(expect.objectContaining({
      items: [
        { listing_id: 'listing-1', variant_id: 'size-m', qty: 1 },
        { listing_id: 'listing-2', variant_id: null, qty: 3 },
      ],
    }))
  })

  it('still accepts the legacy single-item body shape', async () => {
    const { result } = await runInit({ itemId: 'listing-1', variantId: 'size-m', qty: 1 })
    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({ product: 'marketplace_order', variant_label: 'Size M', qty: 1 })
  })

  it('rejects missing, unknown, or sold-out variants and over-ordering before Paystack', async () => {
    const missing = await runInit({ items: [{ itemId: 'listing-1', qty: 1 }] })
    expect(missing.result).toMatchObject({ status: 400, body: { code: 'VARIANT_REQUIRED' } })

    const unknown = await runInit({ items: [{ itemId: 'listing-1', variantId: 'nope', qty: 1 }] })
    expect(unknown.result).toMatchObject({ status: 400, body: { code: 'VARIANT_NOT_FOUND' } })

    const soldOut = await runInit({ items: [{ itemId: 'listing-1', variantId: 'size-l', qty: 1 }] })
    expect(soldOut.result).toMatchObject({ status: 409, body: { code: 'OUT_OF_STOCK' } })

    const tooMany = await runInit({ items: [{ itemId: 'listing-1', variantId: 'size-s', qty: 3 }] })
    expect(tooMany.result).toMatchObject({ status: 409, body: { code: 'OUT_OF_STOCK' } })
    expect(String((tooMany.result.body as { error?: string }).error)).toContain('Only 2 left')

    const duplicateLines = await runInit({
      items: [
        { itemId: 'listing-1', variantId: 'size-s', qty: 2 },
        { itemId: 'listing-1', variantId: 'size-s', qty: 1 },
      ],
    })
    expect(duplicateLines.result).toMatchObject({ status: 409, body: { code: 'OUT_OF_STOCK' } })

    const badQty = await runInit({ items: [{ itemId: 'listing-1', variantId: 'size-m', qty: 25 }] })
    expect(badQty.result).toMatchObject({ status: 400, body: { code: 'INVALID_QTY' } })

    const noItems = await runInit({ items: [] })
    expect(noItems.result).toMatchObject({ status: 400, body: { code: 'ITEMS_REQUIRED' } })
  })

  it('blocks mixed-seller carts and validates eventId', async () => {
    const otherSeller = { ...teeListing, id: 'listing-9', seller_user_id: 'seller-2' }
    const mixed = await runInit(
      { items: [{ itemId: 'listing-1', variantId: 'size-m', qty: 1 }, { itemId: 'listing-9', qty: 1 }] },
      makeLookups({ getMarketplaceListing: async (id) => (id === 'listing-9' ? otherSeller : teeListing) }),
    )
    expect(mixed.result).toMatchObject({ status: 400, body: { code: 'MULTI_SELLER_CART' } })

    const missingEvent = await runInit(
      { items: [{ itemId: 'listing-1', variantId: 'size-m', qty: 1 }], eventId: '00000000-0000-4000-8000-000000000000' },
    )
    expect(missingEvent.result).toMatchObject({ status: 404, body: { code: 'EVENT_NOT_FOUND' } })
  })

  it('maps atomic reservation refusals from the DB RPC', async () => {
    const refused = await runInit(
      { items: [{ itemId: 'listing-1', variantId: 'size-m', qty: 1 }] },
      makeLookups({ reserveMarketplaceOrder: async () => ({ ok: false, error: 'insufficient_stock' }) }),
    )
    expect(refused.result).toMatchObject({ status: 409, body: { code: 'OUT_OF_STOCK' } })

    const unavailable = await runInit(
      { items: [{ itemId: 'listing-1', variantId: 'size-m', qty: 1 }] },
      makeLookups({ getMarketplaceListing: async () => ({ ...teeListing, status: 'sold' }) }),
    )
    expect(unavailable.result).toMatchObject({ status: 409, body: { code: 'ITEM_UNAVAILABLE' } })
  })
})

describe('webhook: marketplace_order', () => {
  const order = {
    order_id: 'order-uuid-1',
    reference: 'gs_mkt_123',
    listing_id: 'listing-1',
    listing_title: 'goodStat Launch Tee',
    variant_id: 'size-m',
    variant_label: 'Size M',
    qty: 2,
    unit_price_ngn: 7500,
    total_kobo: 1_500_000,
    fulfillment_mode: 'instant_pickup',
    status: 'paid',
    items: [{
      listing_id: 'listing-1',
      listing_title: 'goodStat Launch Tee',
      variant_id: 'size-m',
      variant_label: 'Size M',
      qty: 2,
      unit_price_ngn: 7500,
      amount_kobo: 1_500_000,
      fulfillment_mode: 'instant_pickup',
    }],
    event_id: null,
    pickup_note: null,
  }
  const meta = {
    product: 'marketplace_order',
    order_id: 'order-uuid-1',
    listing_id: 'listing-1',
    listing_title: 'goodStat Launch Tee',
    variant_id: 'size-m',
    variant_label: 'Size M',
    qty: 2,
    user_id: 'buyer-1',
  }

  it('marks the order paid and returns pickup order details for the QR pass', async () => {
    const claimWebhookEvent = vi.fn(async () => true)
    const completeMarketplaceOrder = vi.fn(async () => ({ ok: true, duplicate: false, order }))
    const markCheckoutCompleted = vi.fn(async () => {})
    const res = await runWebhook(
      { event: 'charge.success', data: { reference: 'gs_mkt_123', amount: 1_500_000, currency: 'NGN', metadata: meta } },
      makeStore({ claimWebhookEvent, completeMarketplaceOrder, markCheckoutCompleted }),
    )
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      received: true,
      updated: true,
      duplicate: false,
      order_id: 'order-uuid-1',
      marketplace_order: { variant_label: 'Size M', qty: 2, listing_title: 'goodStat Launch Tee' },
    })
    expect(completeMarketplaceOrder).toHaveBeenCalledWith({ reference: 'gs_mkt_123', paid_kobo: 1_500_000 })
    expect(markCheckoutCompleted).toHaveBeenCalledWith('gs_mkt_123')
  })

  it('logs amount mismatch anomalies and does not mark paid on underpayment', async () => {
    const logPaymentAnomaly = vi.fn(async () => {})
    const completeMarketplaceOrder = vi.fn(async () => ({ ok: false, reason: 'amount_mismatch', order: undefined }))
    const res = await runWebhook(
      { event: 'charge.success', data: { reference: 'gs_mkt_low', amount: 100_000, currency: 'NGN', metadata: { ...meta, order_id: 'gs_mkt_low' } } },
      makeStore({ claimWebhookEvent: async () => true, logPaymentAnomaly, completeMarketplaceOrder }),
    )
    expect(res.body).toMatchObject({ received: true, updated: false, reason: 'amount_mismatch' })
    expect(logPaymentAnomaly).toHaveBeenCalledWith(expect.objectContaining({
      reference: 'gs_mkt_low', product: 'marketplace_order', reason: 'amount_mismatch', amount_kobo: 100_000,
    }))
  })

  it('releases the claim and returns 500 on transient completion failure, dedupes replays', async () => {
    const releaseWebhookEvent = vi.fn(async () => {})
    const flaky = await runWebhook(
      { event: 'charge.success', data: { reference: 'gs_mkt_flaky', amount: 1_500_000, currency: 'NGN', metadata: meta } },
      makeStore({
        claimWebhookEvent: async () => true,
        releaseWebhookEvent,
        completeMarketplaceOrder: async () => ({ ok: false, reason: 'connection reset' }),
      }),
    )
    expect(flaky.status).toBe(500)
    expect(flaky.body).toMatchObject({ received: false, error: 'marketplace_order_confirmation_failed' })
    expect(releaseWebhookEvent).toHaveBeenCalledWith('charge.success:gs_mkt_flaky:marketplace_order')

    const duplicate = await runWebhook(
      { event: 'charge.success', data: { reference: 'gs_mkt_123', amount: 1_500_000, currency: 'NGN', metadata: meta } },
      makeStore({
        claimWebhookEvent: async () => false,
        completeMarketplaceOrder: async () => ({ ok: true, duplicate: true, order }),
      }),
    )
    expect(duplicate.status).toBe(200)
    expect(duplicate.body).toMatchObject({
      received: true, updated: false, duplicate: true,
      marketplace_order: { order_id: 'order-uuid-1', variant_label: 'Size M' },
    })
  })
})

describe('verify: marketplace_order', () => {
  it('returns the verified order details for the Pickup QR view', async () => {
    const order = {
      order_id: 'order-uuid-1',
      reference: 'gs_mkt_verify',
      listing_id: 'listing-1',
      listing_title: 'goodStat Launch Tee',
      variant_id: 'size-m',
      variant_label: 'Size M',
      qty: 1,
      unit_price_ngn: 7500,
      total_kobo: 750_000,
      fulfillment_mode: 'instant_pickup',
      status: 'paid',
      items: [{
        listing_id: 'listing-1',
        listing_title: 'goodStat Launch Tee',
        variant_id: 'size-m',
        variant_label: 'Size M',
        qty: 1,
        unit_price_ngn: 7500,
        amount_kobo: 750_000,
        fulfillment_mode: 'instant_pickup',
      }],
      event_id: null,
      pickup_note: null,
    }
    const completeMarketplaceOrder = vi.fn(async () => ({ ok: true, duplicate: false, order }))
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      status: true,
      data: {
        status: 'success',
        reference: 'gs_mkt_verify',
        amount: 750_000,
        currency: 'NGN',
        paid_at: '2026-12-30T10:00:00.000Z',
        customer: { email: 'buyer@example.com' },
        metadata: {
          product: 'marketplace_order',
          order_id: 'gs_mkt_verify',
          listing_id: 'listing-1',
          variant_id: 'size-m',
          variant_label: 'Size M',
          qty: 1,
          user_id: 'buyer-1',
          items: [{
            listing_id: 'listing-1',
            listing_title: 'goodStat Launch Tee',
            variant_id: 'size-m',
            variant_label: 'Size M',
            qty: 1,
            unit_price_ngn: 7500,
          }],
        },
      },
    }), { status: 200 }))
    const res = await processPaystackVerify({
      method: 'POST',
      authHeader: 'Bearer user-jwt',
      body: { reference: 'gs_mkt_verify' },
      env: baseEnv,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      verifyUser: async () => ({ id: 'buyer-1', email: 'buyer@example.com' }),
      store: makeStore({ claimWebhookEvent: async () => true, completeMarketplaceOrder }),
    })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      verified: true,
      paid: true,
      product: 'marketplace_order',
      updated: true,
      marketplace_order: {
        order_id: 'order-uuid-1',
        listing_title: 'goodStat Launch Tee',
        variant_label: 'Size M',
        qty: 1,
        items: [{
          listing_id: 'listing-1',
          listing_title: 'goodStat Launch Tee',
          variant_id: 'size-m',
          variant_label: 'Size M',
          qty: 1,
          unit_price_ngn: 7500,
          amount_kobo: 750_000,
          fulfillment_mode: 'instant_pickup',
        }],
      },
    })
    expect(completeMarketplaceOrder).toHaveBeenCalledWith({ reference: 'gs_mkt_verify', paid_kobo: 750_000 })
  })
})
