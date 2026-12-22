import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  extractWebhookUpdate,
  mapPaystackEventToStatus,
  validateInitializeRequest,
  verifyPaystackSignature,
} from './paystack.js'

describe('Paystack webhook HMAC-SHA512 verification', () => {
  const secret = 'sk_test_goodstat_secret_12345'
  const rawBody = JSON.stringify({ event: 'charge.success', data: { customer: { email: 'a@b.com' } } })
  const validSig = createHmac('sha512', secret).update(rawBody).digest('hex')

  it('accepts a valid HMAC-SHA512 signature', () => {
    expect(verifyPaystackSignature(rawBody, validSig, secret)).toBe(true)
    expect(verifyPaystackSignature(Buffer.from(rawBody, 'utf8'), validSig, secret)).toBe(true)
  })

  it('rejects missing, malformed, or tampered signatures', () => {
    expect(verifyPaystackSignature(rawBody, undefined, secret)).toBe(false)
    expect(verifyPaystackSignature(rawBody, '', secret)).toBe(false)
    expect(verifyPaystackSignature(rawBody, 'not-hex!', secret)).toBe(false)
    expect(verifyPaystackSignature(rawBody, 'deadbeef', secret)).toBe(false)
    expect(verifyPaystackSignature(rawBody + ' ', validSig, secret)).toBe(false)
    expect(verifyPaystackSignature(rawBody, validSig, 'wrong_secret')).toBe(false)
  })
})

describe('Paystack event-to-status mapping & extraction', () => {
  it('maps subscription lifecycle events to profiles.subscription_status', () => {
    expect(mapPaystackEventToStatus('charge.success')).toBe('active')
    expect(mapPaystackEventToStatus('subscription.create')).toBe('active')
    expect(mapPaystackEventToStatus('subscription.disable')).toBe('canceled')
    expect(mapPaystackEventToStatus('subscription.not_renew')).toBe('canceled')
    expect(mapPaystackEventToStatus('invoice.payment_failed')).toBe('past_due')
    expect(mapPaystackEventToStatus('transfer.success')).toBeNull()
  })

  it('extracts customer, subscription, and user_id metadata', () => {
    const u = extractWebhookUpdate({
      event: 'subscription.create',
      data: {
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
    })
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

  it('rejects non-POST, missing Paystack config, or missing auth', () => {
    expect(validateInitializeRequest({ ...base, method: 'GET' })).toMatchObject({ ok: false, status: 405 })
    expect(validateInitializeRequest({ ...base, paystackPlanCode: '' })).toMatchObject({ ok: false, status: 503, code: 'PAYSTACK_NOT_CONFIGURED' })
    expect(validateInitializeRequest({ ...base, authHeader: undefined })).toMatchObject({ ok: false, status: 401 })
  })
})
