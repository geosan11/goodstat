import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  extractWebhookUpdate,
  mapPaystackEventToStatus,
  shouldApplyWebhookUpdate,
  validateInitializeRequest,
  verifyPaystackSignature,
} from './paystack.js'

describe('Paystack webhook HMAC-SHA512 verification', () => {
  const secret = 'sk_test_goodstat_secret_12345'
  const rawBody = JSON.stringify({ event: 'charge.success', data: { customer: { email: 'a@b.com' } } })
  const validSig = createHmac('sha512', secret).update(rawBody).digest('hex')

  it('accepts a valid HMAC-SHA512 signature (string or Buffer)', () => {
    expect(verifyPaystackSignature(rawBody, validSig, secret)).toBe(true)
    expect(verifyPaystackSignature(Buffer.from(rawBody, 'utf8'), validSig, secret)).toBe(true)
    expect(verifyPaystackSignature(rawBody, [validSig], secret)).toBe(true)
  })

  it('rejects missing, malformed, wrong-length, or tampered signatures', () => {
    expect(verifyPaystackSignature(rawBody, undefined, secret)).toBe(false)
    expect(verifyPaystackSignature(rawBody, '', secret)).toBe(false)
    expect(verifyPaystackSignature(rawBody, 'not-hex!', secret)).toBe(false)
    expect(verifyPaystackSignature(rawBody, 'deadbeef', secret)).toBe(false)
    expect(verifyPaystackSignature(rawBody + ' ', validSig, secret)).toBe(false)
    expect(verifyPaystackSignature(rawBody, validSig, 'wrong_secret')).toBe(false)
    expect(verifyPaystackSignature(rawBody, validSig, '')).toBe(false)
  })
})

describe('Paystack event-to-status mapping & edge cases', () => {
  it('maps subscription lifecycle events to profiles.subscription_status', () => {
    expect(mapPaystackEventToStatus('charge.success')).toBe('active')
    expect(mapPaystackEventToStatus('subscription.create')).toBe('active')
    expect(mapPaystackEventToStatus('subscription.disable')).toBe('canceled')
    expect(mapPaystackEventToStatus('subscription.not_renew')).toBe('canceled')
    expect(mapPaystackEventToStatus('invoice.payment_failed')).toBe('past_due')
    expect(mapPaystackEventToStatus('transfer.success')).toBeNull()
    expect(mapPaystackEventToStatus('')).toBeNull()
  })

  it('extracts customer, subscription, user_id metadata, and event timestamp', () => {
    const u = extractWebhookUpdate({
      event: 'subscription.create',
      data: {
        amount: 200_000,
        currency: 'NGN',
        created_at: '2026-12-22T12:00:00Z',
        subscription_code: 'SUB_abc',
        customer: { email: 'Hooper@Test.com', customer_code: 'CUS_xyz' },
        metadata: { user_id: 'user-123' },
      },
    })
    expect(u).toEqual({
      event: 'subscription.create',
      subscription_status: 'active',
      plan_tier: 'pro',
      user_id: 'user-123',
      email: 'hooper@test.com',
      paystack_customer_code: 'CUS_xyz',
      paystack_subscription_code: 'SUB_abc',
      event_timestamp: '2026-12-22T12:00:00.000Z',
    })
  })

  it('rejects wrong-currency or underpaid charge.success payloads', () => {
    expect(
      extractWebhookUpdate({
        event: 'charge.success',
        data: { amount: 200_000, currency: 'USD', customer: { email: 'a@b.com' } },
      }),
    ).toBeNull()
    expect(
      extractWebhookUpdate({
        event: 'charge.success',
        data: { amount: 50_000, currency: 'NGN', customer: { email: 'a@b.com' } },
      }),
    ).toBeNull()
  })

  it('handles missing metadata gracefully (falls back to customer_code / email)', () => {
    const u = extractWebhookUpdate({
      event: 'invoice.payment_failed',
      data: {
        currency: 'NGN',
        customer: { email: 'fallback@test.com', customer_code: 'CUS_999' },
      },
    })
    expect(u?.user_id).toBeNull()
    expect(u?.email).toBe('fallback@test.com')
    expect(u?.subscription_status).toBe('past_due')
    expect(u?.plan_tier).toBe('free')
  })

  it('blocks stale out-of-order webhooks when profile has a newer subscription_updated_at', () => {
    expect(shouldApplyWebhookUpdate('2026-12-22T14:00:00.000Z', '2026-12-22T13:00:00.000Z')).toBe(false)
    expect(shouldApplyWebhookUpdate('2026-12-22T14:00:00.000Z', '2026-12-22T14:00:00.000Z')).toBe(true)
    expect(shouldApplyWebhookUpdate('2026-12-22T14:00:00.000Z', '2026-12-22T15:00:00.000Z')).toBe(true)
    expect(shouldApplyWebhookUpdate(null, '2026-12-22T13:00:00.000Z')).toBe(true)
  })
})

describe('Paystack checkout initializer validation', () => {
  const base = {
    method: 'POST',
    authHeader: 'Bearer jwt-token',
    paystackSecretKey: 'sk_test_123',
    paystackPlanCode: 'PLN_123',
    supabaseUrl: 'https://example.supabase.co',
    supabaseKey: 'anon-or-service-key',
    callbackUrl: 'https://goodstat.vercel.app/profile',
  }

  it('accepts valid POST with Bearer token and env config', () => {
    expect(validateInitializeRequest(base)).toEqual({
      ok: true,
      bearerToken: 'jwt-token',
      callbackUrl: 'https://goodstat.vercel.app/profile',
    })
  })

  it('rejects non-POST, missing Paystack/Supabase config, or missing auth', () => {
    expect(validateInitializeRequest({ ...base, method: 'GET' })).toMatchObject({ ok: false, status: 405 })
    expect(validateInitializeRequest({ ...base, paystackPlanCode: '' })).toMatchObject({ ok: false, status: 503, code: 'PAYSTACK_NOT_CONFIGURED' })
    expect(validateInitializeRequest({ ...base, supabaseUrl: '' })).toMatchObject({ ok: false, status: 503, code: 'SUPABASE_NOT_CONFIGURED' })
    expect(validateInitializeRequest({ ...base, authHeader: undefined })).toMatchObject({ ok: false, status: 401 })
    expect(validateInitializeRequest({ ...base, authHeader: 'Basic abc' })).toMatchObject({ ok: false, status: 401 })
  })
})
