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
    getEvent: async (id) => ({ id, status: 'open', event_date: future, deleted_at: null, ticket_price_reg_ngn: 1000, ticket_price_vip_ngn: 2500, ticket_price_snack_ngn: 2000, max_tickets_per_order: 10 }),
    getEventRegistration: async () => null,
    getTeamRegistration: async () => null,
    checkTeamCheckoutEligibility: async () => ({ eligible: true, block_reason: null, amount_ngn: 50_000 }),
    reserveTicketOrder: async () => ({ ok: true }),
    completeTicketOrder: async () => ({ ok: true }),
    getDivisionEntryFee: async () => null,
    getEventTicketOrderByReference: async () => null,
    listTicketsByOrderId: async () => [],
    issueVerifiedEventTicket: async () => ({ ticket_id: 'tk-' + crypto.randomUUID() }),
    confirmEventTeamRegistrationPayment: async () => ({ ok: true }),
    updateEventRegistrationFreePaid: async () => ({ ok: true }),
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
    getEventTicketPrices: async () => ({ ticket_price_reg_ngn: 1000, ticket_price_vip_ngn: 2500, ticket_price_snack_ngn: 2000 }),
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
    const prices = EVENT_TICKET_PRICES_KOBO
    expect(resolveEventTicketAmountKobo('SPECTATOR_REG', false, prices)).toBe(100_000)
    expect(resolveEventTicketAmountKobo('SPECTATOR_REG', true, prices)).toBe(100_000 + EVENT_SNACK_PACK_ADDON_KOBO)
    expect(resolveEventTicketAmountKobo('SPECTATOR_VIP', true, prices)).toBe(250_000 + EVENT_SNACK_PACK_ADDON_KOBO)
    expect(resolveEventTicketAmountKobo('SNACK_PACK', false, prices)).toBe(200_000)
    expect(resolveEventTicketAmountKobo('SNACK_PACK', true, prices)).toBe(200_000)
    expect(resolveEventTicketAmountKobo('TEAM', false, prices)).toBeNull()
    expect(resolveEventTicketAmountKobo('FREE', false, prices)).toBeNull()
    expect(EVENT_TICKET_PRICES_KOBO.SPECTATOR_REG).toBe(100_000)
  })
})

describe('initialize: event_ticket', () => {
  it('charges the server catalog total for multi-ticket items, ignores client amounts, and attaches order metadata', async () => {
    const reserveTicketOrder = vi.fn(async () => ({ ok: true }))
    const { result, sent } = await runInitialize({
      product: 'event_ticket',
      event_id: 'ev-1',
      attendee_name: 'Tunde',
      items: [
        { tier: 'SPECTATOR_VIP', qty: 1 },
        { tier: 'SNACK_PACK', qty: 1 },
      ],
      attendee_names: ['Tunde', 'Ada'],
      amount: 1,
      amount_kobo: 1,
      callback_url: 'https://evil.example/phish',
    }, { lookups: makeLookups({ reserveTicketOrder }) })

    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({ product: 'event_ticket', kind: 'order', event_id: 'ev-1', total_items: 2 })
    const reference = String(sent?.reference)
    expect(reference).toMatch(/^gs_[a-f0-9]{32}$/)
    expect(result.body.order_id).toBe(reference)
    expect(sent).toMatchObject({
      email: 'baller@example.com',
      amount: 250_000 + 200_000,
      currency: 'NGN',
      reference,
      // Untrusted callback origin falls back to the allowlisted Vercel origin + event path.
      callback_url: 'https://goodstat.vercel.app/events/ev-1?payment=callback',
      metadata: {
        product: 'event_ticket',
        kind: 'order',
        event_id: 'ev-1',
        order_id: reference,
        buyer_name: 'Tunde',
        attendee_email: 'baller@example.com',
        items: [
          { tier: 'SPECTATOR_VIP', qty: 1, unit_kobo: 250_000, amount_kobo: 250_000 },
          { tier: 'SNACK_PACK', qty: 1, unit_kobo: 200_000, amount_kobo: 200_000 },
        ],
        attendee_names: ['Tunde', 'Ada'],
        total_items: 2,
        amount_ngn: 4500,
        user_id: 'user-1',
      },
    })
    expect(sent).not.toHaveProperty('plan')
    expect(reserveTicketOrder).toHaveBeenCalledWith({
      reference,
      order_id: reference,
      event_id: 'ev-1',
      user_id: 'user-1',
      items: [{ tier: 'SPECTATOR_VIP', qty: 1 }, { tier: 'SNACK_PACK', qty: 1 }],
      total_kobo: 450_000,
    })
  })

  it('uses editable per-event ticket prices for totals, metadata and stock reservation', async () => {
    const reserveTicketOrder = vi.fn(async () => ({ ok: true }))
    const { result, sent } = await runInitialize({
      product: 'event_ticket',
      event_id: 'ev-custom',
      attendee_name: 'Tunde',
      items: [
        { tier: 'SPECTATOR_REG', qty: 2 },
        { tier: 'SPECTATOR_VIP', qty: 1 },
      ],
    }, {
      lookups: makeLookups({
        getEvent: async (id) => ({
          id,
          status: 'open',
          event_date: future,
          deleted_at: null,
          ticket_price_reg_ngn: 1500,
          ticket_price_vip_ngn: 4000,
          ticket_price_snack_ngn: 2500,
        }),
        reserveTicketOrder,
      }),
    })
    expect(result.status).toBe(200)
    expect(sent?.amount).toBe(1500 * 2 * 100 + 4000 * 100)
    expect(sent?.metadata).toMatchObject({
      amount_ngn: 7000,
      items: [
        { tier: 'SPECTATOR_REG', qty: 2, unit_kobo: 150_000, amount_kobo: 300_000 },
        { tier: 'SPECTATOR_VIP', qty: 1, unit_kobo: 400_000, amount_kobo: 400_000 },
      ],
    })
    expect(reserveTicketOrder).toHaveBeenCalledWith(expect.objectContaining({ total_kobo: 700_000 }))
  })

  it('falls back to the buyer name for missing attendee_names entries', async () => {
    const { sent } = await runInitialize({
      product: 'event_ticket',
      event_id: 'ev-1',
      attendee_name: 'Tunde',
      items: [{ tier: 'SPECTATOR_REG', qty: 3 }],
      attendee_names: ['Ada'],
    }, { lookups: makeLookups() })
    expect(sent?.amount).toBe(300_000)
    expect((sent?.metadata as { attendee_names: string[] }).attendee_names).toEqual(['Ada', 'Tunde', 'Tunde'])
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
    expect((sent?.metadata as Record<string, unknown>).kind).toBe('order')
  })

  it('enforces per-order max 10 per tier and maps atomic stock refusal to 409', async () => {
    const tooMany = await runInitialize({
      product: 'event_ticket',
      event_id: 'ev-1',
      attendee_name: 'Ada',
      items: [{ tier: 'SPECTATOR_REG', qty: 11 }],
    }, { lookups: makeLookups() })
    expect(tooMany.result).toMatchObject({ status: 400, body: { code: 'INVALID_TICKET_ITEMS' } })

    const noStock = await runInitialize({
      product: 'event_ticket',
      event_id: 'ev-1',
      attendee_name: 'Ada',
      items: [{ tier: 'SPECTATOR_VIP', qty: 2 }],
    }, { lookups: makeLookups({ reserveTicketOrder: async () => ({ ok: false, error: 'insufficient_stock:SPECTATOR_VIP' }) }) })
    expect(noStock.result).toMatchObject({ status: 409, body: { code: 'INSUFFICIENT_TICKET_STOCK' } })
    expect(String((noStock.result.body as { error?: string }).error)).toContain('VIP')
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

  it('rejects spectator checkout when the event has no published ticket prices', async () => {
    const noPrices = await runInitialize({ product: 'event_ticket', ticket_type: 'SPECTATOR_REG', event_id: 'ev-1', attendee_name: 'Ada' }, {
      lookups: makeLookups({ getEvent: async (id) => ({ id, status: 'open', event_date: future, deleted_at: null }) }),
    })
    expect(noPrices.result).toMatchObject({ status: 409, body: { code: 'EVENT_PRICING_UNAVAILABLE' } })
  })

  it('rejects spectator checkout with an invalid buyer email', async () => {
    const badEmail = await runInitialize({ product: 'event_ticket', ticket_type: 'SPECTATOR_REG', event_id: 'ev-1', attendee_name: 'Ada', buyer_email: 'not-an-email' }, { lookups: makeLookups() })
    expect(badEmail.result).toMatchObject({ status: 400, body: { code: 'INVALID_EMAIL' } })
  })

  it('prices TEAM registration passes from the DB row and enforces ownership/state', async () => {
    const reg = { id: 'reg-1', event_id: 'ev-1', user_id: 'user-1', amount_ngn: 30000, payment_status: 'pending' }
    const { result, sent } = await runInitialize({
      product: 'event_ticket',
      ticket_type: 'TEAM',
      registration_id: 'reg-1',
      attendee_name: 'Tunde',
      amount: 1,
    }, { lookups: makeLookups({ getEventRegistration: async () => reg }) })
    expect(result.status).toBe(200)
    expect(sent?.amount).toBe(3_000_000)
    expect(sent?.metadata).toMatchObject({
      product: 'event_ticket',
      event_id: 'ev-1',
      ticket_type: 'TEAM',
      registration_id: 'reg-1',
      amount_ngn: 30000,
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
          id: 'team-reg-1', event_id: 'ev-9', division: 'male', delegate_user_id: 'user-1', amount_ngn: 50_000, payment_status: 'pending',
          captain_email: 'captain@example.com', captain_phone: '08031234567',
        }),
        getEvent: async () => ({ id: 'ev-9', status: 'open', event_date: future, deleted_at: null, ticket_price_reg_ngn: 1000, ticket_price_vip_ngn: 2500, ticket_price_snack_ngn: 2000, max_tickets_per_order: 10 }),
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

  it('allows team checkout without captain contact (optional) and validates contact only when provided', async () => {
    const noContact = await runInitialize({ product: 'event_team_registration', registration_id: 'team-reg-1' }, {
      lookups: makeLookups({
        getTeamRegistration: async () => ({
          id: 'team-reg-1', event_id: 'ev-9', division: 'male', delegate_user_id: 'user-1', amount_ngn: 50_000, payment_status: 'pending',
        }),
        getEvent: async () => ({ id: 'ev-9', status: 'open', event_date: future, deleted_at: null }),
      }),
    })
    expect(noContact.result.status).toBe(200)
    // Paystack requires a non-empty customer email; fall back to the verified account email.
    expect(noContact.sent).toMatchObject({ email: 'baller@example.com' })

    const badPhone = await runInitialize({ product: 'event_team_registration', registration_id: 'team-reg-1', captain_email: 'captain@example.com', captain_phone: 'not-a-phone' }, {
      lookups: makeLookups({
        getTeamRegistration: async () => ({
          id: 'team-reg-1', event_id: 'ev-9', division: 'male', delegate_user_id: 'user-1', amount_ngn: 50_000, payment_status: 'pending',
          captain_email: 'captain@example.com', captain_phone: 'not-a-phone',
        }),
        getEvent: async () => ({ id: 'ev-9', status: 'open', event_date: future, deleted_at: null }),
      }),
    })
    expect(badPhone.result).toMatchObject({ status: 409, body: { code: 'CAPTAIN_PHONE_INVALID' } })
  })

  it('blocks checkout when the division is full, not the delegate, or already paid', async () => {
    const base = { product: 'event_team_registration', registration_id: 'team-reg-1' }
    const teamReg = { id: 'team-reg-1', event_id: 'ev-9', division: 'male', delegate_user_id: 'user-1', amount_ngn: 50_000, payment_status: 'pending', captain_email: 'captain@example.com', captain_phone: '08031234567' }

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

  it('blocks team checkout with a clear message when the division fee is not configured (null)', async () => {
    const noFee = await runInitialize({ product: 'event_team_registration', registration_id: 'team-reg-1' }, {
      lookups: makeLookups({
        getTeamRegistration: async () => ({
          id: 'team-reg-1', event_id: 'ev-9', division: 'male', delegate_user_id: 'user-1', amount_ngn: null, payment_status: 'pending',
          captain_email: 'captain@example.com', captain_phone: '08031234567',
        }),
        getEvent: async () => ({ id: 'ev-9', status: 'open', event_date: future, deleted_at: null }),
      }),
    })
    expect(noFee.result).toMatchObject({ status: 400, body: { code: 'FEE_NOT_CONFIGURED' } })
    expect(String((noFee.result.body as { error?: string }).error)).toMatch(/entry fee/i)
  })

  it('accepts free team checkout when the division fee is 0', async () => {
    const free = await runInitialize({ product: 'event_team_registration', registration_id: 'team-reg-1' }, {
      lookups: makeLookups({
        getTeamRegistration: async () => ({
          id: 'team-reg-1', event_id: 'ev-9', division: 'male', delegate_user_id: 'user-1', amount_ngn: 0, payment_status: 'pending',
          captain_email: 'captain@example.com', captain_phone: '08031234567',
        }),
        getEvent: async () => ({ id: 'ev-9', status: 'open', event_date: future, deleted_at: null }),
      }),
    })
    expect(free.result.status).toBe(200)
    expect(free.result.body).toMatchObject({ ok: true, free: true, amount_kobo: 0 })
  })

  it('charges the current division fee when the registration snapshot is null (null → priced)', async () => {
    const { result, sent } = await runInitialize({
      product: 'event_team_registration',
      registration_id: 'team-reg-1',
      callback_url: 'https://goodstat.vercel.app/events/ev-9?payment=callback',
    }, {
      lookups: makeLookups({
        getTeamRegistration: async () => ({
          id: 'team-reg-1', event_id: 'ev-9', division: 'male', delegate_user_id: 'user-1', amount_ngn: null, payment_status: 'pending',
          captain_email: 'captain@example.com', captain_phone: '08031234567',
        }),
        getEvent: async () => ({ id: 'ev-9', status: 'open', event_date: future, deleted_at: null }),
        getDivisionEntryFee: async () => 50_000,
        checkTeamCheckoutEligibility: async () => ({ eligible: true, block_reason: null, amount_ngn: 50_000 }),
      }),
    })
    expect(result.status).toBe(200)
    expect(sent).toMatchObject({ amount: 5_000_000 }) // ₦50,000 current division fee
  })

  it('charges the snapshotted fee even when the division fee changed (priced snapshot preserved)', async () => {
    const { result, sent } = await runInitialize({
      product: 'event_team_registration',
      registration_id: 'team-reg-1',
      callback_url: 'https://goodstat.vercel.app/events/ev-9?payment=callback',
    }, {
      lookups: makeLookups({
        getTeamRegistration: async () => ({
          id: 'team-reg-1', event_id: 'ev-9', division: 'male', delegate_user_id: 'user-1', amount_ngn: 30_000, payment_status: 'pending',
          captain_email: 'captain@example.com', captain_phone: '08031234567',
        }),
        getEvent: async () => ({ id: 'ev-9', status: 'open', event_date: future, deleted_at: null }),
        getDivisionEntryFee: async () => 50_000, // division fee changed after registration; must NOT override snapshot
        checkTeamCheckoutEligibility: async () => ({ eligible: true, block_reason: null, amount_ngn: 30_000 }),
      }),
    })
    expect(result.status).toBe(200)
    expect(sent).toMatchObject({ amount: 3_000_000 }) // ₦30,000 snapshot, not ₦50,000 current division fee
  })

  it('defaults the per-order ticket max to 100 when the event has no max_tickets_per_order', async () => {
    const { result, sent } = await runInitialize({
      product: 'event_ticket',
      event_id: 'ev-1',
      attendee_name: 'Tunde',
      items: [
        { tier: 'SPECTATOR_REG', qty: 50 },
        { tier: 'SPECTATOR_VIP', qty: 50 },
      ],
    }, {
      lookups: makeLookups({
        getEvent: async () => ({
          id: 'ev-1', status: 'open', event_date: future, deleted_at: null,
          ticket_price_reg_ngn: 1000, ticket_price_vip_ngn: 2500, ticket_price_snack_ngn: 2000,
          // no max_tickets_per_order → falls back to MAX_TICKETS_PER_TIER_PER_ORDER = 100
        }),
        reserveTicketOrder: async () => ({ ok: true }),
      }),
    })
    expect(result.status).toBe(200)
    expect(sent).toMatchObject({ amount: (1000 * 50 + 2500 * 50) * 100 })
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

  const snapshotMeta = {
    ...baseTicketMeta,
    // Locked checkout snapshot: unit prices recorded at checkout time.
    items: [
      { tier: 'SPECTATOR_VIP', qty: 1, unit_kobo: 250_000, amount_kobo: 250_000 },
      { tier: 'SNACK_PACK', qty: 1, unit_kobo: 200_000, amount_kobo: 200_000 },
    ],
    total_items: 2,
    amount_ngn: 4500,
  }

  it('issues a verified ticket at the charged amount with claim idempotency', async () => {
    const claimWebhookEvent = vi.fn(async () => true)
    const issueVerifiedEventTicket = vi.fn(async (input: { ticket_id?: string }) => ({ ticket_id: input.ticket_id! }))
    const res = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-TKT-1', amount: 450_000, currency: 'NGN', metadata: snapshotMeta },
    }, makeStore({ claimWebhookEvent, issueVerifiedEventTicket }))

    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ received: true, updated: true, order_id: 'PS-TKT-1', total_items: 2 })
    expect(claimWebhookEvent).toHaveBeenCalledWith({
      event_key: 'charge.success:PS-TKT-1:event_ticket',
      reference: 'PS-TKT-1',
      event: 'charge.success',
      user_id: 'user-1',
    })
    const calls = issueVerifiedEventTicket.mock.calls.map((c) => c[0] as Record<string, unknown>)
    expect(calls.map((c) => [c.ticket_type, c.amount_ngn])).toEqual([
      ['SPECTATOR_VIP', 2500],
      ['SNACK_PACK', 2000],
    ])
  })

  it('rejects wrong currency, underpayment, and invalid metadata', async () => {
    const issueVerifiedEventTicket = vi.fn(async () => ({ ticket_id: 'tkt-x' }))
    const store = makeStore({ claimWebhookEvent: async () => true, issueVerifiedEventTicket })

    const usd = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-USD', amount: 450_000, currency: 'USD', metadata: snapshotMeta },
    }, store)
    expect(usd.body).toMatchObject({ received: true, updated: false, reason: 'unsupported_currency' })

    const underpaid = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-UNDER', amount: 250_000, currency: 'NGN', metadata: snapshotMeta },
    }, store)
    expect(underpaid.body).toMatchObject({ received: true, updated: false, reason: 'amount_mismatch' })

    const badType = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-BAD', amount: 450_000, currency: 'NGN', metadata: { ...snapshotMeta, items: [{ tier: 'FREE', qty: 1, unit_kobo: 100_000, amount_kobo: 100_000 }] } },
    }, store)
    expect(badType.body).toMatchObject({ received: true, updated: false, reason: 'invalid_ticket_metadata' })

    expect(issueVerifiedEventTicket).not.toHaveBeenCalled()
  })

  it('deduplicates replayed event ticket deliveries', async () => {
    const issueVerifiedEventTicket = vi.fn(async (input: { ticket_id?: string }) => ({ ticket_id: input.ticket_id! }))
    const res = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-DUP', amount: 450_000, currency: 'NGN', metadata: snapshotMeta },
    }, makeStore({ claimWebhookEvent: async () => false, issueVerifiedEventTicket }))
    expect(res.body).toEqual({ received: true, updated: false, duplicate: true })
    expect(issueVerifiedEventTicket).not.toHaveBeenCalled()
  })

  it('releases the claim and returns 500 when ticket issuance transiently fails', async () => {
    const releaseWebhookEvent = vi.fn(async () => {})
    const issueVerifiedEventTicket = vi.fn(async () => null)
    const res = await runWebhook({
      event: 'charge.success',
      data: { reference: 'PS-TKT-FAIL', amount: 450_000, currency: 'NGN', metadata: snapshotMeta },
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
        event_id: 'ev-1', user_id: 'user-1', amount_ngn: 30000, payment_status: 'pending',
      }),
    })
    const res = await runWebhook({
      event: 'charge.success',
      data: {
        reference: 'PS-TEAM-MARKFAIL',
        amount: 3_000_000,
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
      event_id: 'ev-1', user_id: 'user-1', amount_ngn: 30000, payment_status: 'pending',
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
      data: { reference: 'PS-TEAM-TKT', amount: 3_000_000, currency: 'NGN', metadata: meta },
    }, store)
    expect(ok.body).toEqual({ received: true, updated: true, ticket_id: 'tkt-team' })
    expect(issueVerifiedEventTicket).toHaveBeenCalledWith(expect.objectContaining({
      ticket_type: 'TEAM',
      registration_id: 'reg-1',
      amount_ngn: 30000,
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

describe('webhook: multi-ticket order (event_ticket kind=order)', () => {
  const orderMeta = {
    product: 'event_ticket',
    kind: 'order',
    event_id: 'ev-1',
    order_id: 'gs_order_abc123',
    buyer_name: 'Tunde',
    attendee_email: 'tunde@example.com',
    items: [
      { tier: 'SPECTATOR_REG', qty: 2, unit_kobo: 100_000, amount_kobo: 200_000 },
      { tier: 'SPECTATOR_VIP', qty: 1, unit_kobo: 250_000, amount_kobo: 250_000 },
    ],
    attendee_names: ['Tunde', 'Ada', 'Bola'],
    total_items: 3,
    amount_ngn: 4500,
    user_id: 'user-1',
  }

  it('confirms the order and issues one deterministic ticket per unit grouped by order_id', async () => {
    const claimWebhookEvent = vi.fn(async () => true)
    const completeTicketOrder = vi.fn(async () => ({ ok: true }))
    const markCheckoutCompleted = vi.fn(async () => {})
    const issueVerifiedEventTicket = vi.fn(async (input: { ticket_id?: string }) => ({ ticket_id: input.ticket_id! }))
    const store = makeStore({
      claimWebhookEvent,
      completeTicketOrder,
      markCheckoutCompleted,
      issueVerifiedEventTicket,
    })
    const res = await runWebhook({
      event: 'charge.success',
      data: { reference: 'gs_order_abc123', amount: 450_000, currency: 'NGN', metadata: orderMeta },
    }, store)

    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      received: true,
      updated: true,
      order_id: 'gs_order_abc123',
      total_items: 3,
    })
    const body = res.body as { ticket_ids: string[]; tickets: { tier: string; attendee_name: string }[] }
    expect(body.ticket_ids).toHaveLength(3)
    expect(new Set(body.ticket_ids).size).toBe(3)
    expect(body.tickets.map((t) => [t.tier, t.attendee_name])).toEqual([
      ['SPECTATOR_REG', 'Tunde'],
      ['SPECTATOR_REG', 'Ada'],
      ['SPECTATOR_VIP', 'Bola'],
    ])
    expect(completeTicketOrder).toHaveBeenCalledWith({ reference: 'gs_order_abc123' })
    expect(issueVerifiedEventTicket).toHaveBeenCalledTimes(3)
    const firstCall = issueVerifiedEventTicket.mock.calls[0]?.[0] as Record<string, unknown>
    expect(firstCall).toMatchObject({
      event_id: 'ev-1',
      ticket_type: 'SPECTATOR_REG',
      attendee_name: 'Tunde',
      amount_ngn: 1000,
      order_id: 'gs_order_abc123',
      ticket_id: body.ticket_ids[0],
      paystack_reference: 'gs_order_abc123',
    })
    expect(issueVerifiedEventTicket.mock.calls[2]?.[0]).toMatchObject({ ticket_type: 'SPECTATOR_VIP', amount_ngn: 2500, attendee_name: 'Bola' })
    expect(markCheckoutCompleted).toHaveBeenCalledWith('gs_order_abc123')
  })

  it('verifies at locked snapshot unit prices, not current event prices (edited after checkout)', async () => {
    const issueVerifiedEventTicket = vi.fn(async (input: { ticket_id?: string }) => ({ ticket_id: input.ticket_id! }))
    const store = makeStore({
      claimWebhookEvent: async () => true,
      completeTicketOrder: async () => ({ ok: true }),
      issueVerifiedEventTicket,
      // Current event prices have been EDITED since checkout; they must NOT be used.
      getEventTicketPrices: async () => ({
        ticket_price_reg_ngn: 1500,
        ticket_price_vip_ngn: 4000,
        ticket_price_snack_ngn: 2500,
      }),
    })
    // orderMeta is snapshot-locked at REG 1000 / VIP 2500.
    const meta = { ...orderMeta, order_id: 'gs_order_custom' }
    const res = await runWebhook({
      event: 'charge.success',
      data: { reference: 'gs_order_custom', amount: 450_000, currency: 'NGN', metadata: meta },
    }, store)
    expect(res.body).toMatchObject({ received: true, updated: true, total_items: 3 })
    const calls = issueVerifiedEventTicket.mock.calls.map((c) => c[0] as Record<string, unknown>)
    expect(calls.map((c) => [c.ticket_type, c.amount_ngn])).toEqual([
      ['SPECTATOR_REG', 1000],
      ['SPECTATOR_REG', 1000],
      ['SPECTATOR_VIP', 2500],
    ])
  })

  it('reports snapshot missing when metadata has no locked unit prices', async () => {
    const issueVerifiedEventTicket = vi.fn(async () => ({ ticket_id: 'x' }))
    const store = makeStore({
      claimWebhookEvent: async () => true,
      completeTicketOrder: async () => ({ ok: true }),
      issueVerifiedEventTicket,
      getEventTicketPrices: async () => ({
        ticket_price_reg_ngn: 1500,
        ticket_price_vip_ngn: 4000,
        ticket_price_snack_ngn: 2500,
      }),
    })
    const meta = { ...orderMeta, items: [{ tier: 'SPECTATOR_REG', qty: 2 }], order_id: 'gs_order_nosnap' }
    const res = await runWebhook({
      event: 'charge.success',
      data: { reference: 'gs_order_nosnap', amount: 200_000, currency: 'NGN', metadata: meta },
    }, store)
    expect(res.body).toMatchObject({ received: true, updated: false, reason: 'ticket_snapshot_missing' })
    expect(issueVerifiedEventTicket).not.toHaveBeenCalled()
  })

  it('rejects underpaid multi-ticket orders without reserving/issuing passes', async () => {
    const logPaymentAnomaly = vi.fn(async () => {})
    const completeTicketOrder = vi.fn(async () => ({ ok: true }))
    const issueVerifiedEventTicket = vi.fn(async () => ({ ticket_id: 'x' }))
    const res = await runWebhook({
      event: 'charge.success',
      data: { reference: 'gs_order_low', amount: 300_000, currency: 'NGN', metadata: { ...orderMeta, order_id: 'gs_order_low' } },
    }, makeStore({ claimWebhookEvent: async () => true, logPaymentAnomaly, completeTicketOrder, issueVerifiedEventTicket }))
    expect(res.body).toMatchObject({ received: true, updated: false, reason: 'amount_mismatch' })
    expect(logPaymentAnomaly).toHaveBeenCalledWith(expect.objectContaining({
      reference: 'gs_order_low', product: 'event_ticket', reason: 'amount_mismatch', amount_kobo: 300_000,
    }))
    expect(completeTicketOrder).not.toHaveBeenCalled()
    expect(issueVerifiedEventTicket).not.toHaveBeenCalled()
  })

  it('flags refund-required when stock ran out before confirmation', async () => {
    const logPaymentAnomaly = vi.fn(async () => {})
    const issueVerifiedEventTicket = vi.fn(async () => ({ ticket_id: 'x' }))
    const res = await runWebhook({
      event: 'charge.success',
      data: { reference: 'gs_order_nostock', amount: 450_000, currency: 'NGN', metadata: { ...orderMeta, order_id: 'gs_order_nostock' } },
    }, makeStore({
      claimWebhookEvent: async () => true,
      logPaymentAnomaly,
      issueVerifiedEventTicket,
      completeTicketOrder: async () => ({ ok: false, reason: 'insufficient_stock:SPECTATOR_VIP' }),
    }))
    expect(res.body).toMatchObject({
      received: true, updated: false, reason: 'ticket_stock_exhausted_refund_required', order_id: 'gs_order_nostock',
    })
    expect(logPaymentAnomaly).toHaveBeenCalledWith(expect.objectContaining({
      reference: 'gs_order_nostock', reason: 'ticket_stock_exhausted_refund_required',
    }))
    expect(issueVerifiedEventTicket).not.toHaveBeenCalled()
  })

  it('releases the claim and returns 500 on transient order-confirmation failure', async () => {
    const releaseWebhookEvent = vi.fn(async () => {})
    const res = await runWebhook({
      event: 'charge.success',
      data: { reference: 'gs_order_flaky', amount: 450_000, currency: 'NGN', metadata: { ...orderMeta, order_id: 'gs_order_flaky' } },
    }, makeStore({
      claimWebhookEvent: async () => true,
      releaseWebhookEvent,
      completeTicketOrder: async () => ({ ok: false, reason: 'connection reset' }),
      issueVerifiedEventTicket: async () => ({ ticket_id: 'x' }),
    }))
    expect(res.status).toBe(500)
    expect(res.body).toMatchObject({ received: false, error: 'ticket_order_confirmation_failed' })
    expect(releaseWebhookEvent).toHaveBeenCalledWith('charge.success:gs_order_flaky:event_ticket')
  })

  it('deduplicates replayed multi-ticket deliveries', async () => {
    const issueVerifiedEventTicket = vi.fn(async () => ({ ticket_id: 'x' }))
    const res = await runWebhook({
      event: 'charge.success',
      data: { reference: 'gs_order_dup', amount: 450_000, currency: 'NGN', metadata: { ...orderMeta, order_id: 'gs_order_dup' } },
    }, makeStore({ claimWebhookEvent: async () => false, issueVerifiedEventTicket }))
    expect(res.body).toEqual({ received: true, updated: false, duplicate: true })
    expect(issueVerifiedEventTicket).not.toHaveBeenCalled()
  })
})
