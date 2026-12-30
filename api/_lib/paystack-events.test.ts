import { createHmac } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  processPaystackInitialize,
  processPaystackWebhook,
  resolveEventTicketAmountKobo,
  EVENT_TICKET_PRICES_KOBO,
  EVENT_SNACK_PACK_ADDON_KOBO,
  type EventCheckoutLookups,
  type PaystackEnv,
  type WebhookStore,
} from './paystack.js'

const SECRET = 'sk_test_events_secret'
const baseEnv: PaystackEnv = {
  PAYSTACK_SECRET_KEY: SECRET,
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig',
  APP_URL: 'https://goodstat.vercel.app',
  NODE_ENV: 'production',
}
const future = '2099-01-01T00:00:00.000Z'

function sign(raw: string, secret = SECRET): string {
  return createHmac('sha512', secret).update(raw).digest('hex')
}

function makeLookups(overrides: Partial<EventCheckoutLookups> = {}): EventCheckoutLookups {
  return {
    getEvent: async (id) => ({ id, status: 'open', event_date: future, deleted_at: null }),
    getEventRegistration: async () => null,
    getTeamRegistration: async () => null,
    checkTeamCheckoutEligibility: async () => ({ eligible: true, block_reason: null, amount_ngn: 50_000 }),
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

async function runInitialize(body: Record<string, unknown>, opts: {
  lookups?: Partial<EventCheckoutLookups>
  env?: PaystackEnv
  authHeader?: string
} = {}) {
  let sent: Record<string, unknown> | undefined
  const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    sent = JSON.parse(String(init?.body)) as Record<string, unknown>
    return new Response(JSON.stringify({
      status: true,
      data: { authorization_url: 'https://checkout.paystack.com/event', reference: 'ref-event' },
    }), { status: 200 })
  })
  const result = await processPaystackInitialize({
    method: 'POST',
    authHeader: opts.authHeader ?? 'Bearer user-jwt',
    body,
    env: opts.env ?? baseEnv,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    verifyUser: async () => ({ id: 'user-1', email: 'baller@example.com' }),
    lookups: opts.lookups,
  })
  return { result, sent }
}

async function runWebhook(payload: Record<string, unknown>, store: WebhookStore, env: PaystackEnv = baseEnv) {
  const raw = JSON.stringify(payload)
  return processPaystackWebhook({
    method: 'POST',
    signatureHeader: sign(raw, env.PAYSTACK_SECRET_KEY!),
    rawBody: raw,
    env,
    store,
  })
}

describe('server-side event ticket pricing', () => {
  it('prices spectator, VIP, snack pack and snack add-on in kobo', () => {
    expect(resolveEventTicketAmountKobo('SPECTATOR_REG', false)).toBe(100_000)
    expect(resolveEventTicketAmountKobo('SPECTATOR_REG', true)).toBe(100_000 + EVENT_SNACK_PACK_ADDON_KOBO)
    expect(resolveEventTicketAmountKobo('SPECTATOR_VIP', true)).toBe(250_000 + EVENT_SNACK_PACK_ADDON_KOBO)
    expect(resolveEventTicketAmountKobo('SNACK_PACK', false)).toBe(200_000)
    expect(resolveEventTicketAmountKobo('SNACK_PACK', true)).toBe(200_000)
    expect(resolveEventTicketAmountKobo('TEAM', false)).toBeNull()
    expect(resolveEventTicketAmountKobo('FREE', false)).toBeNull()
    expect(EVENT_TICKET_PRICES_KOBO.SPECTATOR_REG).toBe(100_000)
  })
})

describe('initialize: event_ticket', () => {
  it('charges the server catalog price, ignores client amounts, and attaches webhook metadata', async () => {
    const { result, sent } = await runInitialize({
      product: 'event_ticket',
      event_id: 'ev-1',
      ticket_type: 'SPECTATOR_VIP',
      attendee_name: 'Tunde',
      has_snack_pack: true,
      amount: 1,
      amount_kobo: 1,
      callback_url: 'https://evil.example/phish',
    }, { lookups: makeLookups() })

    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({ product: 'event_ticket', ticket_type: 'SPECTATOR_VIP', event_id: 'ev-1' })
    expect(sent).toMatchObject({
      email: 'baller@example.com',
      amount: 250_000 + 200_000,
      currency: 'NGN',
      // Untrusted callback origin falls back to the allowlisted Vercel origin + event path.
      callback_url: 'https://goodstat.vercel.app/events/ev-1?payment=callback',
      metadata: {
        product: 'event_ticket',
        event_id: 'ev-1',
        ticket_type: 'SPECTATOR_VIP',
        attendee_name: 'Tunde',
        attendee_email: 'baller@example.com',
        amount_ngn: 4500,
        has_snack_pack: true,
        registration_id: null,
        user_id: 'user-1',
      },
    })
    expect(sent).not.toHaveProperty('plan')
  })

  it('keeps an allowed callback_url on the Vercel origin', async () => {
    const { sent } = await runInitialize({
      product: 'event_ticket',
      event_id: 'ev-1',
      ticket_type: 'SNACK_PACK',
      attendee_name: 'Ada',
      callback_url: 'https://goodstat.vercel.app/events/ev-1?payment=callback',
    }, { lookups: makeLookups() })
    expect(sent?.amount).toBe(200_000)
    expect(sent?.callback_url).toBe('https://goodstat.vercel.app/events/ev-1?payment=callback')
    expect((sent?.metadata as Record<string, unknown>).has_snack_pack).toBe(false)
  })

  it('rejects invalid ticket types, missing event, and closed events', async () => {
    const badType = await runInitialize({ product: 'event_ticket', ticket_type: 'FREE', event_id: 'ev-1', attendee_name: 'Ada' }, { lookups: makeLookups() })
    expect(badType.result).toMatchObject({ status: 400, body: { code: 'INVALID_TICKET_TYPE' } })

    const missingEvent = await runInitialize({ product: 'event_ticket', ticket_type: 'SPECTATOR_REG', attendee_name: 'Ada' }, { lookups: makeLookups() })
    expect(missingEvent.result).toMatchObject({ status: 400, body: { code: 'EVENT_REQUIRED' } })

    const closed = await runInitialize({ product: 'event_ticket', ticket_type: 'SPECTATOR_REG', event_id: 'ev-1', attendee_name: 'Ada' }, {
      lookups: makeLookups({ getEvent: async (id) => ({ id, status: 'closed', event_date: future, deleted_at: null }) }),
    })
    expect(closed.result).toMatchObject({ status: 409, body: { code: 'EVENT_CLOSED' } })
  })

  it('prices TEAM registration passes from the DB row and enforces ownership/state', async () => {
    const reg = { id: 'reg-1', event_id: 'ev-1', user_id: 'user-1', amount_ngn: 3000, payment_status: 'pending' }
    const { result, sent } = await runInitialize({
      product: 'event_ticket',
      ticket_type: 'TEAM',
      registration_id: 'reg-1',
      attendee_name: 'Tunde',
      amount: 1,
    }, { lookups: makeLookups({ getEventRegistration: async () => reg }) })
    expect(result.status).toBe(200)
    expect(sent?.amount).toBe(300_000)
    expect(sent?.metadata).toMatchObject({
      product: 'event_ticket',
      event_id: 'ev-1',
      ticket_type: 'TEAM',
      registration_id: 'reg-1',
      amount_ngn: 3000,
      user_id: 'user-1',
    })

    const notOwner = await runInitialize({ product: 'event_ticket', ticket_type: 'TEAM', registration_id: 'reg-1', attendee_name: 'Tunde' }, {
      lookups: makeLookups({ getEventRegistration: async () => ({ ...reg, user_id: 'someone-else' }) }),
    })
    expect(notOwner.result).toMatchObject({ status: 403, body: { code: 'NOT_REGISTRATION_OWNER' } })

    const paid = await runInitialize({ product: 'event_ticket', ticket_type: 'TEAM', registration_id: 'reg-1', attendee_name: 'Tunde' }, {
      lookups: makeLookups({ getEventRegistration: async () => ({ ...reg, payment_status: 'paid' }) }),
    })
    expect(paid.result).toMatchObject({ status: 409, body: { code: 'ALREADY_PAID' } })
  })
})

describe('initialize: event_team_registration', () => {
  it('charges the DB entry fee and attaches the webhook metadata contract', async () => {
    const { result, sent } = await runInitialize({
      product: 'event_team_registration',
      registration_id: 'team-reg-1',
      amount: 1,
      callback_url: 'https://goodstat.vercel.app/events/ev-9?payment=callback',
    }, {
      lookups: makeLookups({
        getTeamRegistration: async () => ({
          id: 'team-reg-1', event_id: 'ev-9', delegate_user_id: 'user-1', amount_ngn: 50_000, payment_status: 'pending',
        }),
        getEvent: async () => ({ id: 'ev-9', status: 'open', event_date: future, deleted_at: null }),
      }),
    })
    expect(result.status).toBe(200)
    expect(sent).toMatchObject({
      amount: 5_000_000,
      currency: 'NGN',
      metadata: {
        product: 'event_team_registration',
        registration_id: 'team-reg-1',
        event_id: 'ev-9',
        user_id: 'user-1',
      },
    })
  })

  it('blocks checkout when the division is full, not the delegate, or already paid', async () => {
    const base = { product: 'event_team_registration', registration_id: 'team-reg-1' }
    const teamReg = { id: 'team-reg-1', event_id: 'ev-9', delegate_user_id: 'user-1', amount_ngn: 50_000, payment_status: 'pending' }

    const full = await runInitialize(base, {
      lookups: makeLookups({
        getTeamRegistration: async () => teamReg,
        getEvent: async () => ({ id: 'ev-9', status: 'open', event_date: future, deleted_at: null }),
        checkTeamCheckoutEligibility: async () => ({ eligible: false, block_reason: 'division_full', amount_ngn: 50_000 }),
      }),
    })
    expect(full.result).toMatchObject({ status: 409, body: { code: 'CHECKOUT_BLOCKED', error: 'division_full' } })

    const notDelegate = await runInitialize(base, {
      lookups: makeLookups({ getTeamRegistration: async () => ({ ...teamReg, delegate_user_id: 'other' }) }),
    })
    expect(notDelegate.result).toMatchObject({ status: 403, body: { code: 'NOT_TEAM_DELEGATE' } })

    const paid = await runInitialize(base, {
      lookups: makeLookups({ getTeamRegistration: async () => ({ ...teamReg, payment_status: 'paid' }) }),
    })
    expect(paid.result).toMatchObject({ status: 409, body: { code: 'ALREADY_PAID' } })
  })

  it('requires a valid Bearer session and configured Paystack secret', async () => {
    const noAuth = await runInitialize({ product: 'event_team_registration', registration_id: 'x' }, { authHeader: '', lookups: makeLookups() })
    expect(noAuth.result).toMatchObject({ status: 401, body: { code: 'UNAUTHORIZED' } })

    const noSecret = await runInitialize({ product: 'event_team_registration', registration_id: 'x' }, {
      env: { ...baseEnv, PAYSTACK_SECRET_KEY: '' },
      lookups: makeLookups(),
    })
    expect(noSecret.result).toMatchObject({ status: 503, body: { code: 'PAYSTACK_NOT_CONFIGURED' } })
  })
})

describe('webhook: event_ticket', () => {
  const baseTicketMeta = {
    product: 'event_ticket',
    event_id: 'ev-1',
    ticket_type: 'SPECTATOR_VIP',
    attendee_name: 'Tunde',
    has_snack_pack: true,
    user_id: 'user-1',
  }

  it('issues a verified ticket at the charged amount with claim idempotency', async () => {
    const claimWebhookEvent = vi.fn(async () => true)
    const issueVerifiedEventTicket = vi.fn(async () => ({ ticket_id: 'tkt-1' }))
    const res = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-TKT-1', amount: 450_000, currency: 'NGN', metadata: baseTicketMeta },
    }, makeStore({ claimWebhookEvent, issueVerifiedEventTicket }))

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ received: true, updated: true, ticket_id: 'tkt-1' })
    expect(claimWebhookEvent).toHaveBeenCalledWith({
      event_key: 'charge.success:PS-TKT-1:event_ticket',
      reference: 'PS-TKT-1',
      event: 'charge.success',
      user_id: 'user-1',
    })
    expect(issueVerifiedEventTicket).toHaveBeenCalledWith(expect.objectContaining({
      event_id: 'ev-1',
      ticket_type: 'SPECTATOR_VIP',
      attendee_name: 'Tunde',
      amount_ngn: 4500,
      has_snack_pack: true,
      user_id: 'user-1',
      paystack_reference: 'PS-TKT-1',
    }))
  })

  it('rejects wrong currency, underpayment, and invalid metadata', async () => {
    const issueVerifiedEventTicket = vi.fn(async () => ({ ticket_id: 'tkt-x' }))
    const store = makeStore({ claimWebhookEvent: async () => true, issueVerifiedEventTicket })

    const usd = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-USD', amount: 450_000, currency: 'USD', metadata: baseTicketMeta },
    }, store)
    expect(usd.body).toMatchObject({ received: true, updated: false, reason: 'unsupported_currency' })

    const underpaid = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-UNDER', amount: 250_000, currency: 'NGN', metadata: baseTicketMeta },
    }, store)
    expect(underpaid.body).toMatchObject({ received: true, updated: false, reason: 'amount_mismatch' })

    const badType = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-BAD', amount: 450_000, currency: 'NGN', metadata: { ...baseTicketMeta, ticket_type: 'FREE' } },
    }, store)
    expect(badType.body).toMatchObject({ received: true, updated: false, reason: 'invalid_ticket_metadata' })

    expect(issueVerifiedEventTicket).not.toHaveBeenCalled()
  })

  it('deduplicates replayed event ticket deliveries', async () => {
    const issueVerifiedEventTicket = vi.fn(async () => ({ ticket_id: 'tkt-1' }))
    const res = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-DUP', amount: 450_000, currency: 'NGN', metadata: baseTicketMeta },
    }, makeStore({ claimWebhookEvent: async () => false, issueVerifiedEventTicket }))
    expect(res.body).toEqual({ received: true, updated: false, duplicate: true })
    expect(issueVerifiedEventTicket).not.toHaveBeenCalled()
  })

  it('releases the claim and returns 500 when ticket issuance transiently fails', async () => {
    const releaseWebhookEvent = vi.fn(async () => {})
    const issueVerifiedEventTicket = vi.fn(async () => null)
    const res = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-TKT-FAIL', amount: 450_000, currency: 'NGN', metadata: baseTicketMeta },
    }, makeStore({ claimWebhookEvent: async () => true, releaseWebhookEvent, issueVerifiedEventTicket }))
    expect(res.status).toBe(500)
    expect(res.body).toMatchObject({ received: false, error: 'ticket_issuance_failed' })
    expect(releaseWebhookEvent).toHaveBeenCalledWith('charge.success:PS-TKT-FAIL:event_ticket')
  })

  it('releases the claim and returns 500 when a TEAM registration cannot be marked paid', async () => {
    const releaseWebhookEvent = vi.fn(async () => {})
    const store = makeStore({
      claimWebhookEvent: async () => true,
      releaseWebhookEvent,
      issueVerifiedEventTicket: async () => ({ ticket_id: 'tkt-team-2' }),
      markRegistrationPaidVerified: async () => false,
      getEventRegistrationPaymentInfo: async () => ({
        event_id: 'ev-1', user_id: 'user-1', amount_ngn: 3000, payment_status: 'pending',
      }),
    })
    const res = await runWebhook({
      event: 'charge.success',
      data: {
        reference: 'PS-TEAM-MARKFAIL',
        amount: 300_000,
        currency: 'NGN',
        metadata: { product: 'event_ticket', event_id: 'ev-1', ticket_type: 'TEAM', attendee_name: 'Tunde', registration_id: 'reg-1', user_id: 'user-1' },
      },
    }, store)
    expect(res.status).toBe(500)
    expect(res.body).toMatchObject({ received: false, error: 'registration_payment_mark_failed' })
    expect(releaseWebhookEvent).toHaveBeenCalledWith('charge.success:PS-TEAM-MARKFAIL:event_ticket')
  })

  it('validates TEAM registration passes against the DB amount and marks the registration paid', async () => {
    const issueVerifiedEventTicket = vi.fn(async () => ({ ticket_id: 'tkt-team' }))
    const markRegistrationPaidVerified = vi.fn(async () => true)
    const getEventRegistrationPaymentInfo = vi.fn(async () => ({
      event_id: 'ev-1', user_id: 'user-1', amount_ngn: 3000, payment_status: 'pending',
    }))
    const store = makeStore({
      claimWebhookEvent: async () => true,
      issueVerifiedEventTicket,
      markRegistrationPaidVerified,
      getEventRegistrationPaymentInfo,
    })
    const meta = {
      product: 'event_ticket',
      event_id: 'ev-1',
      ticket_type: 'TEAM',
      attendee_name: 'Tunde',
      registration_id: 'reg-1',
      user_id: 'user-1',
    }

    const underpaid = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-TEAM-TKT-BAD', amount: 100_000, currency: 'NGN', metadata: meta },
    }, store)
    expect(underpaid.body).toMatchObject({ received: true, updated: false, reason: 'amount_mismatch' })
    expect(issueVerifiedEventTicket).not.toHaveBeenCalled()

    const ok = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-TEAM-TKT', amount: 300_000, currency: 'NGN', metadata: meta },
    }, store)
    expect(ok.body).toEqual({ received: true, updated: true, ticket_id: 'tkt-team' })
    expect(issueVerifiedEventTicket).toHaveBeenCalledWith(expect.objectContaining({
      ticket_type: 'TEAM',
      registration_id: 'reg-1',
      amount_ngn: 3000,
    }))
    expect(markRegistrationPaidVerified).toHaveBeenCalledWith({
      registration_id: 'reg-1',
      paystack_reference: 'PS-TEAM-TKT',
    })
  })
})

describe('webhook: event_team_registration hardening', () => {
  const teamMeta = { product: 'event_team_registration', registration_id: 'team-reg-1', user_id: 'user-1' }

  it('rejects wrong currency and underpayment against the DB entry fee', async () => {
    const confirmEventTeamRegistrationPayment = vi.fn(async () => ({ ok: true }))
    const store = makeStore({
      claimWebhookEvent: async () => true,
      confirmEventTeamRegistrationPayment,
      getTeamRegistrationPaymentInfo: async () => ({
        event_id: 'ev-9', delegate_user_id: 'user-1', amount_ngn: 50_000, payment_status: 'pending',
      }),
    })

    const usd = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-TEAM-USD', amount: 5_000_000, currency: 'USD', metadata: teamMeta },
    }, store)
    expect(usd.body).toMatchObject({ received: true, updated: false, reason: 'unsupported_currency' })

    const underpaid = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-TEAM-LOW', amount: 4_999_999, currency: 'NGN', metadata: teamMeta },
    }, store)
    expect(underpaid.body).toMatchObject({ received: true, updated: false, reason: 'amount_mismatch' })
    expect(confirmEventTeamRegistrationPayment).not.toHaveBeenCalled()
  })

  it('releases the claim and returns 500 on transient team confirmation failures so Paystack retries', async () => {
    const claimWebhookEvent = vi.fn(async () => true)
    const releaseWebhookEvent = vi.fn(async () => {})
    const confirmEventTeamRegistrationPayment = vi.fn(async () => ({ ok: false, error: 'connection reset' }))
    const store = makeStore({ claimWebhookEvent, releaseWebhookEvent, confirmEventTeamRegistrationPayment })
    const res = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-TEAM-TRANSIENT', amount: 5_000_000, currency: 'NGN', metadata: teamMeta },
    }, store)
    expect(res.status).toBe(500)
    expect(res.body).toMatchObject({ received: false, error: 'team_payment_confirmation_failed', reason: 'connection reset' })
    expect(releaseWebhookEvent).toHaveBeenCalledWith('charge.success:PS-TEAM-TRANSIENT:event_team_registration')
  })

  it('keeps the claim and returns 200 for permanent team confirmation refusals', async () => {
    const claimWebhookEvent = vi.fn(async () => true)
    const releaseWebhookEvent = vi.fn(async () => {})
    const confirmEventTeamRegistrationPayment = vi.fn(async () => ({ ok: false, error: 'division_full' }))
    const store = makeStore({ claimWebhookEvent, releaseWebhookEvent, confirmEventTeamRegistrationPayment })
    const res = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-TEAM-PERM', amount: 5_000_000, currency: 'NGN', metadata: teamMeta },
    }, store)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ received: true, updated: false, reason: 'division_full' })
    expect(releaseWebhookEvent).not.toHaveBeenCalled()
  })

  it('returns 500 and releases the claim when webhook event claiming fails', async () => {
    const confirmEventTeamRegistrationPayment = vi.fn(async () => ({ ok: true }))
    const store = makeStore({
      claimWebhookEvent: async () => { throw new Error('db down') },
      confirmEventTeamRegistrationPayment,
    })
    const res = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-TEAM-CLAIMFAIL', amount: 5_000_000, currency: 'NGN', metadata: teamMeta },
    }, store)
    expect(res.status).toBe(500)
    expect(res.body).toMatchObject({ received: false, error: 'webhook_claim_failed' })
    expect(confirmEventTeamRegistrationPayment).not.toHaveBeenCalled()
  })

  it('ignores refunded / already-paid registrations and non-charge events', async () => {
    const confirmEventTeamRegistrationPayment = vi.fn(async () => ({ ok: true }))
    const refundedStore = makeStore({
      claimWebhookEvent: async () => true,
      confirmEventTeamRegistrationPayment,
      getTeamRegistrationPaymentInfo: async () => ({
        event_id: 'ev-9', delegate_user_id: 'user-1', amount_ngn: 50_000, payment_status: 'refunded',
      }),
    })
    const refunded = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-TEAM-REF', amount: 5_000_000, currency: 'NGN', metadata: teamMeta },
    }, refundedStore)
    expect(refunded.body).toMatchObject({ received: true, updated: false, reason: 'registration_refunded' })

    const paidStore = makeStore({
      claimWebhookEvent: async () => true,
      confirmEventTeamRegistrationPayment,
      getTeamRegistrationPaymentInfo: async () => ({
        event_id: 'ev-9', delegate_user_id: 'user-1', amount_ngn: 50_000, payment_status: 'paid',
      }),
    })
    const alreadyPaid = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-TEAM-PAID', amount: 5_000_000, currency: 'NGN', metadata: teamMeta },
    }, paidStore)
    expect(alreadyPaid.body).toMatchObject({ received: true, updated: false, reason: 'already_paid' })

    const otherEvent = await runWebhook({
      event: 'transfer.success',
      data: { reference: 'PS-TEAM-OTHER', amount: 5_000_000, currency: 'NGN', metadata: teamMeta },
    }, paidStore)
    expect(otherEvent.body).toEqual({ received: true, ignored: true })
    expect(confirmEventTeamRegistrationPayment).not.toHaveBeenCalled()
  })
})

describe('webhook: subscription idempotency claim release', () => {
  it('returns 500 and releases the claim when updateProfile fails', async () => {
    const releaseWebhookEvent = vi.fn(async () => {})
    const updateProfile = vi.fn(async () => 'database unavailable')
    const store = makeStore({
      claimWebhookEvent: async () => true,
      releaseWebhookEvent,
      getProfile: async () => ({ id: 'user-1', subscription_status: 'free' }),
      updateProfile,
    })
    const res = await runWebhook({
      event: 'charge.success',
      data: {
        reference: 'PS-SUB-FAIL',
        amount: 150_000,
        currency: 'NGN',
        paid_at: '2026-12-30T10:00:00.000Z',
        metadata: { user_id: 'user-1', plan_code: 'hooper_pro_monthly' },
      },
    }, store)
    expect(res.status).toBe(500)
    expect(res.body).toMatchObject({ received: false, error: 'database unavailable' })
    expect(releaseWebhookEvent).toHaveBeenCalledWith('charge.success:PS-SUB-FAIL')
  })
})
