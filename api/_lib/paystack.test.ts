import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  extractWebhookUpdate,
  isServiceRoleKey,
  mapPaystackEventToStatus,
  PLAN_CATALOG,
  resolvePlanOffer,
  sanitizeCallbackUrl,
  shouldApplyWebhookUpdate,
  validateInitializeRequest,
  verifyPaystackSignature,
} from './paystack.js'

const SECRET = 'sk_test_goodstat_secret_key'
const SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig'
const ANON_KEY = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.sig'

function sign(raw: string, secret = SECRET): string {
  return createHmac('sha512', secret).update(raw).digest('hex')
}

describe('Paystack HMAC-SHA512 webhook signature verification', () => {
  it('accepts a valid HMAC-SHA512 hex signature over the raw request body', () => {
    const raw = JSON.stringify({ event: 'charge.success', data: { amount: 150_000, currency: 'NGN' } })
    expect(verifyPaystackSignature(raw, sign(raw), SECRET)).toBe(true)
    expect(verifyPaystackSignature(Buffer.from(raw, 'utf8'), sign(raw), SECRET)).toBe(true)
  })

  it('rejects missing, tampered, wrong-secret, or non-hex signatures', () => {
    const raw = JSON.stringify({ event: 'charge.success', data: { amount: 150_000 } })
    expect(verifyPaystackSignature(raw, undefined, SECRET)).toBe(false)
    expect(verifyPaystackSignature(raw, 'not-hex!!!', SECRET)).toBe(false)
    expect(verifyPaystackSignature(raw, sign(raw, 'wrong_secret'), SECRET)).toBe(false)
    expect(verifyPaystackSignature(raw + ' ', sign(raw), SECRET)).toBe(false)
  })
})

describe('Paystack 5-offer NGN catalog & webhook extraction', () => {
  it('resolves all 5 plan offers and rejects unknown plan codes', () => {
    expect(resolvePlanOffer(undefined)?.code).toBe('hooper_pro_monthly')
    expect(resolvePlanOffer('hooper_pro_quarterly')?.amountKobo).toBe(400_000)
    expect(resolvePlanOffer('hooper_pro_yearly')?.amountKobo).toBe(1_200_000)
    expect(resolvePlanOffer('organizer_event_pass')?.amountKobo).toBe(1_000_000)
    expect(resolvePlanOffer('organizer_pro_monthly')?.amountKobo).toBe(1_500_000)
    expect(resolvePlanOffer('fake_plan')).toBeNull()
    expect(Object.keys(PLAN_CATALOG)).toHaveLength(5)
  })

  it('maps Paystack events to subscription statuses', () => {
    expect(mapPaystackEventToStatus('charge.success')).toBe('active')
    expect(mapPaystackEventToStatus('subscription.create')).toBe('active')
    expect(mapPaystackEventToStatus('subscription.disable')).toBe('canceled')
    expect(mapPaystackEventToStatus('subscription.not_renew')).toBe('canceled')
    expect(mapPaystackEventToStatus('invoice.payment_failed')).toBe('past_due')
    expect(mapPaystackEventToStatus('transfer.success')).toBeNull()
  })

  it('extracts Hooper Pro Quarterly one-time pass with 90-day pro_expires_at', () => {
    const u = extractWebhookUpdate({
      event: 'charge.success',
      data: {
        amount: 400_000,
        currency: 'NGN',
        paid_at: '2026-12-26T10:00:00.000Z',
        customer: { email: 'Hooper@Test.com', customer_code: 'CUS_1' },
        metadata: { user_id: 'u-1', plan_code: 'hooper_pro_quarterly' },
      },
    })
    expect(u).toMatchObject({
      group: 'hooper_pro',
      plan_code: 'hooper_pro_quarterly',
      subscription_status: 'active',
      plan_tier: 'pro',
      user_id: 'u-1',
      email: 'hooper@test.com',
    })
    expect(u?.pro_expires_at).toBe('2027-03-26T10:00:00.000Z')
  })

  it('extracts Organizer Event Pass (+1 credit) and Organizer Pro Monthly', () => {
    const evPass = extractWebhookUpdate({
      event: 'charge.success',
      data: {
        amount: 1_000_000,
        currency: 'NGN',
        paid_at: '2026-12-26T10:00:00.000Z',
        metadata: { user_id: 'u-org', plan_code: 'organizer_event_pass' },
      },
    })
    expect(evPass).toMatchObject({
      group: 'organizer',
      plan_code: 'organizer_event_pass',
      organizer_event_credits_delta: 1,
      organizer_status: null,
    })

    const orgPro = extractWebhookUpdate({
      event: 'charge.success',
      data: {
        amount: 1_500_000,
        currency: 'NGN',
        paid_at: '2026-12-26T10:00:00.000Z',
        metadata: { user_id: 'u-org', plan_code: 'organizer_pro_monthly' },
      },
    })
    expect(orgPro).toMatchObject({
      group: 'organizer',
      plan_code: 'organizer_pro_monthly',
      organizer_status: 'active',
      organizer_event_credits_delta: 0,
    })
    expect(orgPro?.organizer_expires_at).toBeNull()
  })

  it('rejects wrong-currency or underpaid charge.success events', () => {
    expect(extractWebhookUpdate({
      event: 'charge.success',
      data: { amount: 150_000, currency: 'USD', metadata: { user_id: 'u-1' } },
    })).toBeNull()
    expect(extractWebhookUpdate({
      event: 'charge.success',
      data: { amount: 100_000, currency: 'NGN', metadata: { user_id: 'u-1', plan_code: 'hooper_pro_monthly' } },
    })).toBeNull()
    expect(extractWebhookUpdate({
      event: 'charge.success',
      data: { amount: 500_000, currency: 'NGN', metadata: { user_id: 'u-1', plan_code: 'organizer_event_pass' } },
    })).toBeNull()
  })


  it('ignores charges with missing or unknown plan_code (no unsafe hooper_pro_monthly fallback)', () => {
    expect(extractWebhookUpdate({
      event: 'charge.success',
      data: { amount: 200_000, currency: 'NGN', metadata: { user_id: 'u-1' } },
    })).toBeNull()
    expect(extractWebhookUpdate({
      event: 'charge.success',
      data: { amount: 200_000, currency: 'NGN', metadata: { user_id: 'u-1', plan_code: 'unrelated_merch' } },
    })).toBeNull()
  })

  it('routes organizer_pro_monthly subscription.disable via data.plan.plan_code to organizer_status', () => {
    const u = extractWebhookUpdate(
      {
        event: 'subscription.disable',
        data: {
          subscription_code: 'SUB_ORG_1',
          plan: { plan_code: 'PLN_ORG_15000' },
          created_at: '2026-12-27T10:00:00.000Z',
        },
      },
      { PAYSTACK_PLAN_ORGANIZER_MONTHLY: 'PLN_ORG_15000', PAYSTACK_PLAN_HOOPER_MONTHLY: 'PLN_HOOPER_1500' },
    )
    expect(u).toMatchObject({
      group: 'organizer',
      plan_code: 'organizer_pro_monthly',
      organizer_status: 'canceled',
    })
  })

  it('rejects charge.success when amount or currency is missing or non-numeric', () => {
    expect(extractWebhookUpdate({
      event: 'charge.success',
      data: { currency: 'NGN', metadata: { user_id: 'u-1', plan_code: 'hooper_pro_monthly' } },
    })).toBeNull()
    expect(extractWebhookUpdate({
      event: 'charge.success',
      data: { amount: 150_000, metadata: { user_id: 'u-1', plan_code: 'hooper_pro_monthly' } },
    })).toBeNull()
    expect(extractWebhookUpdate({
      event: 'charge.success',
      data: { amount: Number.NaN, currency: 'NGN', metadata: { user_id: 'u-1', plan_code: 'hooper_pro_monthly' } },
    })).toBeNull()
  })

  it('restricts callback_url to allowlisted Vercel origins (APP_URL / VERCEL_URL) to prevent open redirects', () => {
    const env = { APP_URL: 'https://goodstat.vercel.app', NODE_ENV: 'production' }
    expect(sanitizeCallbackUrl('https://goodstat.vercel.app/profile?billing=callback', env)).toBe('https://goodstat.vercel.app/profile?billing=callback')
    expect(sanitizeCallbackUrl('https://evil.example/phish', env)).toBe('https://goodstat.vercel.app/profile?billing=callback')
    expect(sanitizeCallbackUrl('http://localhost:5173/profile', { NODE_ENV: 'development' })).toBe('http://localhost:5173/profile')
    expect(sanitizeCallbackUrl('http://localhost:5173/profile', env)).toBe('https://goodstat.vercel.app/profile?billing=callback')
  })

  it('accepts VERCEL_URL origins and ignores legacy host URL env vars', () => {
    const vercelEnv = { VERCEL_URL: 'goodstat-abc123.vercel.app', NODE_ENV: 'production' as const }
    expect(sanitizeCallbackUrl('https://goodstat-abc123.vercel.app/events/e1?payment=callback', vercelEnv)).toBe('https://goodstat-abc123.vercel.app/events/e1?payment=callback')
    // Legacy host env vars must not widen the allowlist.
    const legacyEnv = { URL: 'https://legacy.example', DEPLOY_PRIME_URL: 'https://prime.example', NODE_ENV: 'production' } as unknown as Parameters<typeof sanitizeCallbackUrl>[1]
    expect(sanitizeCallbackUrl('https://legacy.example/profile', legacyEnv)).toBeUndefined()
    expect(sanitizeCallbackUrl('https://prime.example/profile', legacyEnv)).toBeUndefined()
    // Custom fallback path is preserved when input is rejected.
    expect(sanitizeCallbackUrl('https://evil.example/x', { APP_URL: 'https://goodstat.vercel.app' }, '/events/e1?payment=callback'))
      .toBe('https://goodstat.vercel.app/events/e1?payment=callback')
  })

  it('blocks stale out-of-order webhooks when profile has a newer subscription_updated_at', () => {
    expect(shouldApplyWebhookUpdate('2026-12-22T14:00:00.000Z', '2026-12-22T13:00:00.000Z')).toBe(false)
    expect(shouldApplyWebhookUpdate('2026-12-22T14:00:00.000Z', '2026-12-22T14:00:00.000Z')).toBe(true)
    expect(shouldApplyWebhookUpdate(null, '2026-12-22T13:00:00.000Z')).toBe(true)
  })
})

describe('Paystack checkout initializer validation', () => {
  const base = {
    method: 'POST',
    authHeader: 'Bearer jwt-token',
    paystackSecretKey: 'sk_test_123',
    paystackPlanEnv: { PAYSTACK_PLAN_HOOPER_MONTHLY: 'PLN_HOOPER' },
    supabaseUrl: 'https://example.supabase.co',
    supabaseKey: SERVICE_ROLE_KEY,
    planCode: 'hooper_pro_monthly',
    callbackUrl: 'https://goodstat.vercel.app/profile',
  }

  it('accepts valid POST with Bearer token and attaches recurring plan code when configured', () => {
    const r = validateInitializeRequest(base)
    expect(r).toMatchObject({
      ok: true,
      bearerToken: 'jwt-token',
      paystackPlanCode: 'PLN_HOOPER',
      offer: { code: 'hooper_pro_monthly', amountKobo: 150_000 },
    })
  })

  it('allows one-time pass without any recurring plan code env var', () => {
    const r = validateInitializeRequest({ ...base, planCode: 'hooper_pro_quarterly', paystackPlanEnv: {} })
    expect(r).toMatchObject({
      ok: true,
      paystackPlanCode: undefined,
      offer: { code: 'hooper_pro_quarterly', amountKobo: 400_000 },
    })
  })

  it('rejects non-POST, missing secret key, invalid plan_code, or missing auth', () => {
    expect(validateInitializeRequest({ ...base, method: 'GET' })).toMatchObject({ ok: false, status: 405 })
    expect(validateInitializeRequest({ ...base, paystackSecretKey: '' })).toMatchObject({ ok: false, status: 503, code: 'PAYSTACK_NOT_CONFIGURED' })
    expect(validateInitializeRequest({ ...base, planCode: 'unknown_tier' })).toMatchObject({ ok: false, status: 400, code: 'INVALID_PLAN_CODE' })
    expect(validateInitializeRequest({ ...base, authHeader: undefined })).toMatchObject({ ok: false, status: 401 })
  })

  it('rejects anon/publishable keys in place of SUPABASE_SERVICE_ROLE_KEY', () => {
    expect(validateInitializeRequest({ ...base, supabaseKey: ANON_KEY })).toMatchObject({
      ok: false,
      status: 503,
      code: 'SUPABASE_SERVICE_ROLE_KEY_INVALID',
    })
    expect(validateInitializeRequest({ ...base, supabaseKey: 'sb_publishable_abc' })).toMatchObject({
      ok: false,
      status: 503,
      code: 'SUPABASE_SERVICE_ROLE_KEY_INVALID',
    })
    expect(validateInitializeRequest({ ...base, supabaseKey: 'not-a-jwt' })).toMatchObject({
      ok: false,
      status: 503,
      code: 'SUPABASE_SERVICE_ROLE_KEY_INVALID',
    })
  })
})

describe('isServiceRoleKey', () => {
  it('accepts service-role JWT and sb_secret_ keys only', () => {
    expect(isServiceRoleKey(SERVICE_ROLE_KEY)).toBe(true)
    expect(isServiceRoleKey('sb_secret_abc123')).toBe(true)
    expect(isServiceRoleKey(ANON_KEY)).toBe(false)
    expect(isServiceRoleKey('sb_publishable_abc')).toBe(false)
    expect(isServiceRoleKey('')).toBe(false)
    expect(isServiceRoleKey(undefined)).toBe(false)
    expect(isServiceRoleKey('eyJhbGciOiJIUzI1NiJ9.not-json.sig')).toBe(false)
  })
})
