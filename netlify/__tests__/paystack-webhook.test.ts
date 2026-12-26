import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { config, handleNetlifyPaystackWebhook } from '../functions/paystack-webhook.js'
import type { WebhookProfileRow, WebhookStore } from '../../api/_lib/paystack.js'

const SECRET = 'sk_test_webhook_secret'

function sign(raw: string): string {
  return createHmac('sha512', SECRET).update(raw).digest('hex')
}

function makeMemoryStore(initial: WebhookProfileRow): { store: WebhookStore; patches: Record<string, unknown>[]; activations: number } {
  const row: Record<string, unknown> = { ...initial }
  const patches: Record<string, unknown>[] = []
  const state = { activations: 0 }
  const claimedKeys = new Set<string>()
  const store: WebhookStore = {
    async claimWebhookEvent(entry) {
      if (claimedKeys.has(entry.event_key)) return false
      claimedKeys.add(entry.event_key)
      return true
    },
    async findUserIdBySubscriptionCode() { return null },
    async findUserIdByCustomerCode() { return null },
    async findUserIdByEmail() { return null },
    async getProfile(id) { return id === initial.id ? (row as unknown as WebhookProfileRow) : null },
    async updateProfile(_id, patch) {
      patches.push(patch)
      Object.assign(row, patch)
      return null
    },
    async logActivationEvent() { state.activations++ },
  }
  return { store, patches, get activations() { return state.activations } }
}

describe('Netlify Function: paystack-webhook', () => {
  const env = { PAYSTACK_SECRET_KEY: SECRET }

  it('rejects invalid HMAC-SHA512 signature with 401', async () => {
    const raw = JSON.stringify({ event: 'charge.success', data: { amount: 150_000, currency: 'NGN' } })
    const req = new Request('https://goodstat.netlify.app/api/paystack/webhook', {
      method: 'POST',
      headers: { 'x-paystack-signature': 'deadbeef' },
      body: raw,
    })
    const res = await handleNetlifyPaystackWebhook(req, env)
    expect(res.status).toBe(401)
  })

  it('activates Hooper Pro Yearly with 365-day pro_expires_at on valid charge.success', async () => {
    const mem = makeMemoryStore({ id: 'u-1', subscription_status: 'free' })
    const raw = JSON.stringify({
      event: 'charge.success',
      data: {
        amount: 1_200_000,
        currency: 'NGN',
        paid_at: '2026-12-26T10:00:00.000Z',
        customer: { customer_code: 'CUS_99' },
        metadata: { user_id: 'u-1', plan_code: 'hooper_pro_yearly' },
      },
    })
    const req = new Request('https://goodstat.netlify.app/api/paystack/webhook', {
      method: 'POST',
      headers: { 'x-paystack-signature': sign(raw) },
      body: raw,
    })
    const res = await handleNetlifyPaystackWebhook(req, env, mem.store)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ received: true, updated: true, plan_code: 'hooper_pro_yearly' })
    expect(mem.patches[0]).toMatchObject({
      subscription_status: 'active',
      plan_tier: 'pro',
      plan_code: 'hooper_pro_yearly',
      pro_expires_at: '2027-12-26T10:00:00.000Z',
    })
  })

  it('increments organizer_event_credits by 1 on organizer_event_pass charge.success and deduplicates exact replays', async () => {
    const mem = makeMemoryStore({ id: 'u-org', subscription_status: 'free', organizer_event_credits: 1 })
    const raw = JSON.stringify({
      event: 'charge.success',
      data: {
        amount: 1_000_000,
        currency: 'NGN',
        paid_at: '2026-12-26T12:00:00.000Z',
        metadata: { user_id: 'u-org', plan_code: 'organizer_event_pass' },
      },
    })
    const makeReq = () => new Request('https://goodstat.netlify.app/api/paystack/webhook', {
      method: 'POST',
      headers: { 'x-paystack-signature': sign(raw) },
      body: raw,
    })

    const res1 = await handleNetlifyPaystackWebhook(makeReq(), env, mem.store)
    expect(res1.status).toBe(200)
    expect(mem.patches[0]).toMatchObject({ organizer_event_credits: 2 })

    // Duplicate replay with identical timestamp is ignored
    const res2 = await handleNetlifyPaystackWebhook(makeReq(), env, mem.store)
    expect(res2.status).toBe(200)
    expect(await res2.json()).toMatchObject({ duplicate: true, updated: false })
    expect(mem.patches).toHaveLength(1)
  })

  it('never double-credits organizer_event_credits across retries even with Postgres +00:00 vs JS .000Z timestamp format', async () => {
    const mem = makeMemoryStore({
      id: 'u-org',
      subscription_status: 'free',
      organizer_event_credits: 0,
      subscription_updated_at: '2026-12-26T12:00:00+00:00',
    })
    const raw = JSON.stringify({
      event: 'charge.success',
      data: {
        reference: 'ref_org_pass_1',
        amount: 1_000_000,
        currency: 'NGN',
        paid_at: '2026-12-26T12:00:00.000Z',
        metadata: { user_id: 'u-org', plan_code: 'organizer_event_pass' },
      },
    })
    const req = new Request('https://goodstat.netlify.app/api/paystack/webhook', {
      method: 'POST',
      headers: { 'x-paystack-signature': sign(raw) },
      body: raw,
    })
    const res = await handleNetlifyPaystackWebhook(req, env, mem.store)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ duplicate: true, updated: false })
    expect(mem.patches).toHaveLength(0)
  })

  it('clears stale pro_expires_at when activating recurring hooper_pro_monthly and stacks one-time pass renewals', async () => {
    // 1. Recurring monthly clears previously expired one-time pro_expires_at
    const memRec = makeMemoryStore({
      id: 'u-rec',
      subscription_status: 'free',
      pro_expires_at: '2026-11-01T00:00:00.000Z',
    })
    const rawRec = JSON.stringify({
      event: 'charge.success',
      data: {
        reference: 'ref_rec_1',
        amount: 150_000,
        currency: 'NGN',
        paid_at: '2026-12-26T10:00:00.000Z',
        metadata: { user_id: 'u-rec', plan_code: 'hooper_pro_monthly' },
      },
    })
    const resRec = await handleNetlifyPaystackWebhook(
      new Request('https://goodstat.netlify.app/api/paystack/webhook', {
        method: 'POST',
        headers: { 'x-paystack-signature': sign(rawRec) },
        body: rawRec,
      }),
      env,
      memRec.store,
    )
    expect(resRec.status).toBe(200)
    expect(memRec.patches[0]).toMatchObject({ subscription_status: 'active', plan_tier: 'pro', pro_expires_at: null })

    // 2. One-time quarterly renewal stacks +90 days onto remaining active pass
    const memStack = makeMemoryStore({
      id: 'u-stack',
      subscription_status: 'active',
      plan_code: 'hooper_pro_quarterly',
      pro_expires_at: '2027-01-25T10:00:00.000Z',
      subscription_updated_at: '2026-10-27T10:00:00.000Z',
    })
    const rawStack = JSON.stringify({
      event: 'charge.success',
      data: {
        reference: 'ref_stack_2',
        amount: 400_000,
        currency: 'NGN',
        paid_at: '2026-12-26T10:00:00.000Z',
        metadata: { user_id: 'u-stack', plan_code: 'hooper_pro_quarterly' },
      },
    })
    const resStack = await handleNetlifyPaystackWebhook(
      new Request('https://goodstat.netlify.app/api/paystack/webhook', {
        method: 'POST',
        headers: { 'x-paystack-signature': sign(rawStack) },
        body: rawStack,
      }),
      env,
      memStack.store,
    )
    expect(resStack.status).toBe(200)
    // 2027-01-25 + 90 days = 2027-04-25T10:00:00.000Z
    expect(memStack.patches[0]?.pro_expires_at).toBe('2027-04-25T10:00:00.000Z')
  })
})

describe('Netlify Paystack Webhook v2 config', () => {
  it('exports the /api/paystack/webhook path', () => {
    expect(config.path).toBe('/api/paystack/webhook')
  })
})
