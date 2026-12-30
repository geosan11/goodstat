import { describe, expect, it, vi } from 'vitest'
import { startMarketplaceOrderCheckout, verifyPaystackPayment } from './paystack'

describe('verifyPaystackPayment', () => {
  it('requires sign-in and a reference before calling the API', async () => {
    expect(await verifyPaystackPayment(null, 'gs_ref123')).toMatchObject({ ok: false })
    expect(await verifyPaystackPayment('jwt', '')).toMatchObject({ ok: false })
    expect(await verifyPaystackPayment('jwt', null)).toMatchObject({ ok: false })
  })

  it('posts the reference with the bearer token and maps a settled response', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      verified: true, paid: true, updated: true, duplicate: false, product: 'subscription', plan_code: 'hooper_pro_monthly',
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const res = await verifyPaystackPayment('jwt-token', 'gs_ref123')
      expect(res).toMatchObject({ ok: true, paid: true, updated: true, duplicate: false, product: 'subscription' })
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
      expect(url).toBe('/api/paystack/verify')
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer jwt-token')
      expect(JSON.parse(String(init.body))).toEqual({ reference: 'gs_ref123' })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('surfaces server errors (ownership, config) as ok:false', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      code: 'NOT_PAYMENT_OWNER', error: 'This payment does not belong to your account.',
    }), { status: 403 })))
    try {
      expect(await verifyPaystackPayment('jwt', 'gs_ref123')).toMatchObject({
        ok: false,
        notConfigured: false,
        error: 'This payment does not belong to your account.',
      })
    } finally {
      vi.unstubAllGlobals()
    }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      code: 'PAYSTACK_NOT_CONFIGURED', error: 'Paystack is not configured',
    }), { status: 503 })))
    try {
      expect(await verifyPaystackPayment('jwt', 'gs_ref123')).toMatchObject({ ok: false, notConfigured: true })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('maps pending payments to paid:false', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      verified: true, paid: false, updated: false, paystack_status: 'pending',
    }), { status: 200 })))
    try {
      expect(await verifyPaystackPayment('jwt', 'gs_ref123')).toMatchObject({ ok: true, paid: false, updated: false })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('marketplace checkout + verify mapping', () => {
  it('posts product marketplace_order with items/buyerName/pickupNote and no client amount', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ authorization_url: 'https://checkout.paystack.com/mkt' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const res = await startMarketplaceOrderCheckout('jwt', {
        items: [
          { itemId: 'listing-1', variantId: 'size-l', qty: 2 },
          { itemId: 'listing-2', variantId: null, qty: 1 },
        ],
        eventId: 'event-1',
        buyerName: 'Ada',
        pickupNote: 'Gate 2',
      })
      expect(res).toEqual({ ok: true, authorizationUrl: 'https://checkout.paystack.com/mkt' })
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
      expect(url).toBe('/api/paystack/initialize')
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      expect(body).toMatchObject({
        product: 'marketplace_order',
        eventId: 'event-1',
        buyerName: 'Ada',
        pickupNote: 'Gate 2',
        items: [
          { itemId: 'listing-1', variantId: 'size-l', qty: 2 },
          { itemId: 'listing-2', variantId: null, qty: 1 },
        ],
      })
      expect(body).not.toHaveProperty('amount')
      expect(body).not.toHaveProperty('price')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('still supports legacy single-item inputs by wrapping them in items', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ authorization_url: 'https://checkout.paystack.com/mkt' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      await startMarketplaceOrderCheckout('jwt', { itemId: 'listing-1', variantId: 'size-m', qty: 2 })
      const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
      expect(JSON.parse(String(init.body))).toMatchObject({
        product: 'marketplace_order',
        items: [{ itemId: 'listing-1', variantId: 'size-m', qty: 2 }],
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('requires sign-in for marketplace checkout', async () => {
    expect(await startMarketplaceOrderCheckout(null, { itemId: 'listing-1', qty: 1 })).toMatchObject({ ok: false })
  })

  it('maps verified marketplace orders for the Pickup QR view', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      verified: true,
      paid: true,
      updated: true,
      duplicate: false,
      product: 'marketplace_order',
      order_id: 'order-uuid-1',
      marketplace_order: {
        order_id: 'order-uuid-1', reference: 'gs_mkt', listing_id: 'listing-1',
        listing_title: 'goodStat Launch Tee', variant_id: 'size-l', variant_label: 'Size L',
        qty: 1, unit_price_ngn: 7500, total_kobo: 750000, fulfillment_mode: 'instant_pickup', status: 'paid',
        items: [{ listing_id: 'listing-1', listing_title: 'goodStat Launch Tee', variant_id: 'size-l', variant_label: 'Size L', qty: 1, unit_price_ngn: 7500, amount_kobo: 750000, fulfillment_mode: 'instant_pickup' }],
        event_id: null, pickup_note: null,
      },
    }), { status: 200 })))
    try {
      const res = await verifyPaystackPayment('jwt', 'gs_mkt')
      expect(res).toMatchObject({
        ok: true,
        paid: true,
        marketplaceOrder: {
          order_id: 'order-uuid-1',
          listing_title: 'goodStat Launch Tee',
          variant_label: 'Size L',
          qty: 1,
          items: [expect.objectContaining({ variant_label: 'Size L', qty: 1 })],
        },
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
