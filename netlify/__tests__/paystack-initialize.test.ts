import { describe, expect, it, vi } from 'vitest'
import { config, handleNetlifyPaystackInitialize } from '../functions/paystack-initialize.js'

describe('Netlify Function: paystack-initialize', () => {
  const env = {
    PAYSTACK_SECRET_KEY: 'sk_test_123',
    PAYSTACK_PLAN_HOOPER_MONTHLY: 'PLN_HOOPER_1500',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'sr_key',
  }

  it('returns 503 PAYSTACK_NOT_CONFIGURED when PAYSTACK_SECRET_KEY is absent', async () => {
    const req = new Request('https://goodstat.netlify.app/api/paystack/initialize', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan_code: 'hooper_pro_monthly' }),
    })
    const res = await handleNetlifyPaystackInitialize(req, { ...env, PAYSTACK_SECRET_KEY: '' })
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ code: 'PAYSTACK_NOT_CONFIGURED' })
  })

  it('rejects missing/invalid JWT with 401', async () => {
    const req = new Request('https://goodstat.netlify.app/api/paystack/initialize', {
      method: 'POST',
      headers: { Authorization: 'Bearer bad-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan_code: 'hooper_pro_quarterly' }),
    })
    const res = await handleNetlifyPaystackInitialize(req, env, {
      verifyUser: async () => null,
    })
    expect(res.status).toBe(401)
    expect(await res.json()).toMatchObject({ code: 'INVALID_SESSION' })
  })

  it('initializes Paystack transaction using server-side kobo pricing (ignoring any client amount)', async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const sent = JSON.parse(String(init?.body)) as Record<string, unknown>
      expect(sent.amount).toBe(1_000_000)
      expect(sent.currency).toBe('NGN')
      expect(sent.plan).toBeUndefined()
      expect(sent.metadata).toMatchObject({ user_id: 'u-42', plan_code: 'organizer_event_pass' })
      return new Response(JSON.stringify({
        status: true,
        data: { authorization_url: 'https://checkout.paystack.com/xyz', reference: 'ref_123' },
      }), { status: 200 })
    })

    const req = new Request('https://goodstat.netlify.app/api/paystack/initialize', {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan_code: 'organizer_event_pass', amount: 1, callback_url: 'https://goodstat.netlify.app/profile' }),
    })
    const res = await handleNetlifyPaystackInitialize(req, env, {
      verifyUser: async () => ({ id: 'u-42', email: 'hooper@lagos.ng' }),
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      authorization_url: 'https://checkout.paystack.com/xyz',
      plan_code: 'organizer_event_pass',
      amount_kobo: 1_000_000,
    })
  })
})

describe('Netlify Paystack Initialize v2 config', () => {
  it('exports the /api/paystack/initialize path', () => {
    expect(config.path).toBe('/api/paystack/initialize')
  })
})
