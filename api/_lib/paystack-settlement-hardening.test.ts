import { createHmac } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  processPaystackInitialize,
  processPaystackWebhook,
  type PaystackCheckoutRecord,
  type PaystackEnv,
  type WebhookStore,
} from './paystack.js'

const SECRET = 'sk_test_hardening_secret'
const SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig'
const baseEnv: PaystackEnv = {
  PAYSTACK_SECRET_KEY: SECRET,
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY,
  APP_URL: 'https://goodstat.vercel.app',
  NODE_ENV: 'production',
}
const future = '2099-01-01T00:00:00.000Z'

function sign(raw: string): string {
  return createHmac('sha512', SECRET).update(raw).digest('hex')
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

async function runWebhook(payload: Record<string, unknown>, store: WebhookStore) {
  const raw = JSON.stringify(payload)
  return processPaystackWebhook({
    method: 'POST',
    signatureHeader: sign(raw),
    rawBody: raw,
    env: baseEnv,
    store,
  })
}

async function init(body: Record<string, unknown>, extra: {
  lookups?: Parameters<typeof processPaystackInitialize>[0]['lookups']
  recordCheckout?: (env: PaystackEnv, record: PaystackCheckoutRecord) => Promise<void>
} = {}) {
  let sent: Record<string, unknown> | undefined
  const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    sent = JSON.parse(String(init?.body)) as Record<string, unknown>
    return new Response(JSON.stringify({
      status: true,
      data: { authorization_url: 'https://checkout.paystack.com/x', reference: String(sent?.reference ?? 'ref') },
    }), { status: 200 })
  })
  const result = await processPaystackInitialize({
    method: 'POST',
    authHeader: 'Bearer jwt',
    body,
    env: baseEnv,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    verifyUser: async () => ({ id: 'user-1', email: 'baller@example.com' }),
    lookups: extra.lookups,
    recordCheckout: extra.recordCheckout ?? (async () => {}),
  })
  return { result, sent }
}

describe('own payment references & checkout recording', () => {
  it('sends a gs_ reference and records the subscription checkout server-side', async () => {
    const records: PaystackCheckoutRecord[] = []
    const { result, sent } = await init(
      { plan_code: 'hooper_pro_quarterly' },
      { recordCheckout: async (_env, record) => { records.push(record) } },
    )
    expect(result.status).toBe(200)
    expect(typeof sent?.reference).toBe('string')
    expect(String(sent?.reference)).toMatch(/^gs_[a-f0-9]{32}$/)
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      reference: sent?.reference,
      user_id: 'user-1',
      product: 'subscription',
      product_ref: 'hooper_pro_quarterly',
      amount_kobo: 400_000,
      metadata: { plan_code: 'hooper_pro_quarterly', user_id: 'user-1' },
    })
  })

  it('records event ticket checkouts with the server-derived amount', async () => {
    const records: PaystackCheckoutRecord[] = []
    const { result, sent } = await init(
      {
        product: 'event_ticket', kind: 'order', event_id: 'ev-1', attendee_name: 'Tunde',
        items: [{ tier: 'SPECTATOR_VIP', qty: 1 }, { tier: 'SNACK_PACK', qty: 1 }],
      },
      {
        lookups: {
          getEvent: async (id) => ({ id, status: 'open', event_date: future, deleted_at: null, ticket_price_reg_ngn: 1000, ticket_price_vip_ngn: 2500, ticket_price_snack_ngn: 2000, max_tickets_per_order: 10 }),
          reserveTicketOrder: async () => ({ ok: true }),
        },
        recordCheckout: async (_env, record) => { records.push(record) },
      },
    )
    expect(result.status).toBe(200)
    expect(String(sent?.reference)).toMatch(/^gs_/)
    expect(records[0]).toMatchObject({
      reference: sent?.reference,
      product: 'event_ticket',
      product_ref: 'order_2_tickets',
      amount_kobo: 450_000,
    })
  })
})

describe('payment anomaly logging & checkout completion (webhook)', () => {
  it('logs duplicate team-registration charges without confirming twice', async () => {
    const logPaymentAnomaly = vi.fn(async () => {})
    const confirmEventTeamRegistrationPayment = vi.fn(async () => ({ ok: true }))
    const markCheckoutCompleted = vi.fn(async () => {})
    const store = makeStore({
      logPaymentAnomaly,
      confirmEventTeamRegistrationPayment,
      markCheckoutCompleted,
      getTeamRegistrationPaymentInfo: async () => ({
        event_id: 'ev-1', delegate_user_id: 'user-1', amount_ngn: 50_000, payment_status: 'paid',
      }),
    })
    const res = await runWebhook({
      event: 'charge.success',
      data: {
        reference: 'gs_team_dup',
        amount: 5_000_000,
        currency: 'NGN',
        metadata: { product: 'event_team_registration', registration_id: 'team-reg-1', user_id: 'user-1' },
      },
    }, store)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ received: true, updated: false, reason: 'already_paid' })
    expect(logPaymentAnomaly).toHaveBeenCalledWith(expect.objectContaining({
      reference: 'gs_team_dup',
      product: 'event_team_registration',
      reason: 'already_paid',
      user_id: 'user-1',
      amount_kobo: 5_000_000,
    }))
    expect(confirmEventTeamRegistrationPayment).not.toHaveBeenCalled()
    expect(markCheckoutCompleted).not.toHaveBeenCalled()
  })

  it('marks a team-registration checkout completed after verified settlement', async () => {
    const markCheckoutCompleted = vi.fn(async () => {})
    const store = makeStore({
      markCheckoutCompleted,
      confirmEventTeamRegistrationPayment: async () => ({ ok: true }),
      getTeamRegistrationPaymentInfo: async () => ({
        event_id: 'ev-1', delegate_user_id: 'user-1', amount_ngn: 50_000, payment_status: 'pending',
      }),
    })
    const res = await runWebhook({
      event: 'charge.success',
      data: {
        reference: 'gs_team_ok',
        amount: 5_000_000,
        currency: 'NGN',
        metadata: { product: 'event_team_registration', registration_id: 'team-reg-1', user_id: 'user-1' },
      },
    }, store)
    expect(res.body).toEqual({ received: true, updated: true, registration_id: 'team-reg-1' })
    expect(markCheckoutCompleted).toHaveBeenCalledWith('gs_team_ok')
  })

  it('logs division_full as refund-required when a paid team cannot be confirmed', async () => {
    const logPaymentAnomaly = vi.fn(async () => {})
    const store = makeStore({
      logPaymentAnomaly,
      confirmEventTeamRegistrationPayment: async () => ({ ok: false, error: 'division_full' }),
      getTeamRegistrationPaymentInfo: async () => ({
        event_id: 'ev-1', delegate_user_id: 'user-1', amount_ngn: 50_000, payment_status: 'pending',
      }),
    })
    const res = await runWebhook({
      event: 'charge.success',
      data: {
        reference: 'gs_team_full',
        amount: 5_000_000,
        currency: 'NGN',
        metadata: { product: 'event_team_registration', registration_id: 'team-reg-1', user_id: 'user-1' },
      },
    }, store)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ received: true, updated: false, reason: 'division_full' })
    expect(logPaymentAnomaly).toHaveBeenCalledWith(expect.objectContaining({
      reference: 'gs_team_full',
      product: 'event_team_registration',
      reason: 'division_full_refund_required',
    }))
  })

  it('logs underpaid event tickets and does not issue a pass', async () => {
    const logPaymentAnomaly = vi.fn(async () => {})
    const issueVerifiedEventTicket = vi.fn(async () => ({ ticket_id: 'nope' }))
    const store = makeStore({ logPaymentAnomaly, issueVerifiedEventTicket })
    const res = await runWebhook({
      event: 'charge.success',
      data: {
        reference: 'gs_tkt_low',
        amount: 50_000,
        currency: 'NGN',
        metadata: {
          product: 'event_ticket', event_id: 'ev-1', ticket_type: 'SPECTATOR_REG',
          attendee_name: 'Tunde', user_id: 'user-1',
        },
      },
    }, store)
    expect(res.body).toMatchObject({ received: true, updated: false, reason: 'amount_mismatch' })
    expect(logPaymentAnomaly).toHaveBeenCalledWith(expect.objectContaining({
      reference: 'gs_tkt_low',
      product: 'event_ticket',
      reason: 'amount_mismatch',
      amount_kobo: 50_000,
    }))
    expect(issueVerifiedEventTicket).not.toHaveBeenCalled()
  })
})

describe('atomic organizer credits (webhook)', () => {
  const passPayload = {
    event: 'charge.success',
    data: {
      reference: 'gs_org_pass_1',
      amount: 1_000_000,
      currency: 'NGN',
      paid_at: '2026-12-30T10:00:00.000Z',
      metadata: { user_id: 'user-1', plan_code: 'organizer_event_pass', product: 'organizer_event_pass' },
    },
  }

  it('uses the idempotent credit RPC instead of a read-modify-write patch', async () => {
    const incrementOrganizerEventCredits = vi.fn(async () => ({ ok: true }))
    const patches: Record<string, unknown>[] = []
    const markCheckoutCompleted = vi.fn(async () => {})
    const store = makeStore({
      incrementOrganizerEventCredits,
      markCheckoutCompleted,
      updateProfile: async (_id, patch) => { patches.push(patch); return null },
    })
    const res = await runWebhook(passPayload, store)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ received: true, updated: true })
    expect(incrementOrganizerEventCredits).toHaveBeenCalledWith('user-1', 1, 'charge.success:gs_org_pass_1')
    expect(patches[0]).not.toHaveProperty('organizer_event_credits')
    expect(markCheckoutCompleted).toHaveBeenCalledWith('gs_org_pass_1')
  })

  it('returns 500 and releases the claim when the credit RPC fails', async () => {
    const releaseWebhookEvent = vi.fn(async () => {})
    const updateProfile = vi.fn(async () => null)
    const store = makeStore({
      releaseWebhookEvent,
      updateProfile,
      incrementOrganizerEventCredits: async () => ({ ok: false, error: 'connection reset' }),
    })
    const res = await runWebhook(passPayload, store)
    expect(res.status).toBe(500)
    expect(res.body).toMatchObject({ received: false, error: 'connection reset' })
    expect(releaseWebhookEvent).toHaveBeenCalledWith('charge.success:gs_org_pass_1')
    expect(updateProfile).not.toHaveBeenCalled()
  })
})
