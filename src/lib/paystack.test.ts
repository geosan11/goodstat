import { describe, expect, it, vi } from 'vitest'
import { verifyPaystackPayment } from './paystack'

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
