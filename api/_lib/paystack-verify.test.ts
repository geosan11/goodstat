import { describe, expect, it, vi } from 'vitest'
import {
  processPaystackVerify,
  type PaystackEnv,
  type WebhookStore,
} from './paystack.js'

const SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig'
const baseEnv: PaystackEnv = {
  PAYSTACK_SECRET_KEY: 'sk_test_verify_secret',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY,
  APP_URL: 'https://goodstat.vercel.app',
}

function makeStore(overrides: Partial<WebhookStore> = {}): WebhookStore {
  return {
    claimWebhookEvent: async () => true,
    findUserIdBySubscriptionCode: async () => null,
    findUserIdByCustomerCode: async () => null,
    findUserIdByEmail: async () => null,
    getProfile: async () => null,
    updateProfile: async () => null,
    logActivationEvent: async () => {},
    getEventTicketPrices: async () => ({ ticket_price_reg_ngn: 1000, ticket_price_vip_ngn: 2500, ticket_price_snack_ngn: 2000 }),
    ...overrides,
  }
}

function verifyFetch(data: Record<string, unknown>, opts: { status?: boolean; httpStatus?: number; message?: string } = {}) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify({
    status: opts.status ?? true,
    message: opts.message ?? 'Verification successful',
    data,
  }), { status: opts.httpStatus ?? 200 }))
}

async function runVerify(body: Record<string, unknown>, opts: {
  store?: WebhookStore
  fetchImpl?: typeof fetch
  authHeader?: string
  verifyUser?: (token: string, url: string, key: string) => Promise<{ id: string; email: string } | null>
  env?: PaystackEnv
} = {}) {
  return processPaystackVerify({
    method: 'POST',
    authHeader: opts.authHeader ?? 'Bearer user-jwt',
    body,
    env: opts.env ?? baseEnv,
    fetchImpl: (opts.fetchImpl ?? verifyFetch({ status: 'success' })) as unknown as typeof fetch,
    verifyUser: opts.verifyUser ?? (async () => ({ id: 'user-1', email: 'hooper@example.com' })),
    store: opts.store,
  })
}

describe('processPaystackVerify: authentication & request validation', () => {
  it('rejects non-POST, missing auth, invalid session, and malformed reference', async () => {
    expect(await processPaystackVerify({ method: 'GET', authHeader: 'Bearer x', body: {}, env: baseEnv })).toMatchObject({ status: 405 })
    expect(await runVerify({ reference: 'gs_ref1' }, { authHeader: '' })).toMatchObject({ status: 401, body: { code: 'UNAUTHORIZED' } })
    expect(await runVerify({ reference: 'gs_ref1' }, { verifyUser: async () => null })).toMatchObject({ status: 401, body: { code: 'INVALID_SESSION' } })
    expect(await runVerify({ reference: 'bad ref!!' })).toMatchObject({ status: 400, body: { code: 'INVALID_REFERENCE' } })
    expect(await runVerify({ reference: 'gs_ref1' }, { env: { ...baseEnv, SUPABASE_SERVICE_ROLE_KEY: 'anon' } }))
      .toMatchObject({ status: 503, body: { code: 'SUPABASE_SERVICE_ROLE_KEY_INVALID' } })
  })
})

describe('processPaystackVerify: subscription settlement', () => {
  const tx = {
    status: 'success',
    reference: 'gs_sub_123',
    amount: 400_000,
    currency: 'NGN',
    paid_at: '2026-12-30T10:00:00.000Z',
    customer: { email: 'hooper@example.com', customer_code: 'CUS_1' },
    metadata: { user_id: 'user-1', plan_code: 'hooper_pro_quarterly', product: 'hooper_pro_quarterly' },
  }

  it('verifies with Paystack and settles through the shared idempotent path', async () => {
    const patches: Record<string, unknown>[] = []
    const fetchImpl = verifyFetch(tx)
    const store = makeStore({ updateProfile: async (_id, patch) => { patches.push(patch); return null } })
    const res = await runVerify({ reference: 'gs_sub_123' }, { store, fetchImpl: fetchImpl as unknown as typeof fetch })

    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      verified: true,
      paid: true,
      reference: 'gs_sub_123',
      product: 'subscription',
      plan_code: 'hooper_pro_quarterly',
      updated: true,
      duplicate: false,
    })
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.paystack.co/transaction/verify/gs_sub_123')
    expect(init.method).toBe('GET')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk_test_verify_secret')
    expect(patches).toHaveLength(1)
    expect(patches[0]).toMatchObject({
      subscription_status: 'active',
      plan_tier: 'pro',
      plan_code: 'hooper_pro_quarterly',
      pro_expires_at: '2027-03-30T10:00:00.000Z',
    })
  })

  it('reports duplicate without double-crediting when the webhook already settled it', async () => {
    const updateProfile = vi.fn(async () => null)
    const store = makeStore({ claimWebhookEvent: async () => false, updateProfile })
    const res = await runVerify({ reference: 'gs_sub_123' }, { store, fetchImpl: verifyFetch(tx) as unknown as typeof fetch })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ verified: true, paid: true, updated: false, duplicate: true })
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('refuses to settle a payment owned by another user', async () => {
    const updateProfile = vi.fn(async () => null)
    const res = await runVerify({ reference: 'gs_sub_123' }, {
      store: makeStore({ updateProfile }),
      fetchImpl: verifyFetch({ ...tx, metadata: { ...tx.metadata, user_id: 'someone-else' } }) as unknown as typeof fetch,
    })
    expect(res).toMatchObject({ status: 403, body: { code: 'NOT_PAYMENT_OWNER' } })
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('rejects references that are not goodStat checkouts', async () => {
    const res = await runVerify({ reference: 'gs_foreign_1' }, {
      store: makeStore(),
      fetchImpl: verifyFetch({ ...tx, reference: 'gs_foreign_1', metadata: { user_id: 'user-1', product: 'other_app' } }) as unknown as typeof fetch,
    })
    expect(res).toMatchObject({ status: 400, body: { code: 'UNKNOWN_PAYMENT_PRODUCT' } })
  })

  it('returns paid:false for pending, wrong-currency, and mismatched references', async () => {
    const store = makeStore()
    const pending = await runVerify({ reference: 'gs_sub_123' }, {
      store,
      fetchImpl: verifyFetch({ ...tx, status: 'pending' }) as unknown as typeof fetch,
    })
    expect(pending.body).toMatchObject({ verified: true, paid: false, paystack_status: 'pending' })

    const usd = await runVerify({ reference: 'gs_sub_123' }, {
      store,
      fetchImpl: verifyFetch({ ...tx, currency: 'USD' }) as unknown as typeof fetch,
    })
    expect(usd.body).toMatchObject({ verified: true, paid: false, reason: 'unsupported_currency' })

    const mismatch = await runVerify({ reference: 'gs_sub_123' }, {
      store,
      fetchImpl: verifyFetch({ ...tx, reference: 'gs_other_999' }) as unknown as typeof fetch,
    })
    expect(mismatch).toMatchObject({ status: 400, body: { code: 'REFERENCE_MISMATCH' } })
  })

  it('surfaces Paystack verification failures and enforces minimum amount', async () => {
    const failed = await runVerify({ reference: 'gs_sub_123' }, {
      store: makeStore(),
      fetchImpl: verifyFetch({}, { status: false, message: 'Transaction reference not found' }) as unknown as typeof fetch,
    })
    expect(failed).toMatchObject({ status: 502, body: { code: 'PAYSTACK_VERIFY_FAILED' } })

    const updateProfile = vi.fn(async () => null)
    const underpaid = await runVerify({ reference: 'gs_sub_123' }, {
      store: makeStore({ updateProfile }),
      fetchImpl: verifyFetch({ ...tx, amount: 100_000 }) as unknown as typeof fetch,
    })
    expect(underpaid.status).toBe(200)
    expect(underpaid.body).toMatchObject({ verified: true, paid: true, updated: false, duplicate: false, reason: 'amount_mismatch' })
    expect(updateProfile).not.toHaveBeenCalled()
  })
})

describe('processPaystackVerify: event ticket settlement', () => {
  it('issues a ticket after verifying the Paystack charge', async () => {
    const issueVerifiedEventTicket = vi.fn(async () => ({ ticket_id: 'tkt-verified-1' }))
    const store = makeStore({ issueVerifiedEventTicket })
    const res = await runVerify({ reference: 'gs_tkt_123' }, {
      store,
      fetchImpl: verifyFetch({
        status: 'success',
        reference: 'gs_tkt_123',
        amount: 100_000,
        currency: 'NGN',
        paid_at: '2026-12-30T10:00:00.000Z',
        metadata: {
          product: 'event_ticket',
          event_id: 'ev-1',
          ticket_type: 'SPECTATOR_REG',
          attendee_name: 'Tunde',
          attendee_email: 'hooper@example.com',
          amount_ngn: 1000,
          user_id: 'user-1',
          // Locked checkout snapshot: unit price recorded at checkout time.
          items: [{ tier: 'SPECTATOR_REG', qty: 1, unit_kobo: 100_000, amount_kobo: 100_000 }],
          total_items: 1,
        },
      }) as unknown as typeof fetch,
    })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ verified: true, paid: true, product: 'event_ticket', updated: true, ticket_id: 'tkt-verified-1' })
    expect(issueVerifiedEventTicket).toHaveBeenCalledWith(expect.objectContaining({
      event_id: 'ev-1',
      ticket_type: 'SPECTATOR_REG',
      attendee_name: 'Tunde',
      amount_ngn: 1000,
      user_id: 'user-1',
      paystack_reference: 'gs_tkt_123',
    }))
  })
})
