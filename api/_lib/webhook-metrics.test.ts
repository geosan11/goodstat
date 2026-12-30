import { createHmac } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface State {
  profile: Record<string, unknown> | null
  activations: Record<string, unknown>[]
  inserts: { table: string; row: Record<string, unknown> }[]
}
const state: State = { profile: null, activations: [], inserts: [] }

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table: string) {
      const q: Record<string, unknown> = {}
      const chain = () => q
      Object.assign(q, {
        select: chain, eq: chain, limit: chain,
        maybeSingle: async () => ({ data: table === 'profiles' ? state.profile : null }),
        update: () => ({ eq: async () => ({ error: null }) }),
        insert: async (row: Record<string, unknown>) => {
          state.inserts.push({ table, row })
          if (table === 'analytics_events') state.activations.push(row)
          return { error: null }
        },
        then: (resolve: (v: unknown) => void) =>
          resolve({ data: table === 'analytics_events' ? state.activations : [] }),
      })
      return q
    },
    auth: { admin: { listUsers: async () => ({ data: { users: [] } }) } },
  }),
}))

const { default: handler } = await import('../paystack/webhook.js')

const secret = 'sk_test_metrics'
function makeReq(body: unknown, sign = true) {
  const raw = JSON.stringify(body)
  const sig = createHmac('sha512', secret).update(raw).digest('hex')
  return {
    method: 'POST',
    headers: { 'x-paystack-signature': sign ? sig : 'bad' },
    body: raw,
    async *[Symbol.asyncIterator]() { /* body provided */ },
  } as never
}
function makeRes() {
  const res = { statusCode: 0, body: '', setHeader() {}, end(b: string) { res.body = b } }
  return res as never as { statusCode: number; body: string }
}

const charge = {
  event: 'charge.success',
  data: {
    amount: 200_000, currency: 'NGN', created_at: '2026-12-22T12:00:00Z',
    customer: { email: 'h@test.com', customer_code: 'CUS_1' },
    metadata: { user_id: '11111111-1111-1111-1111-111111111111', plan_code: 'hooper_pro_monthly' },
  },
}

beforeEach(() => {
  process.env.PAYSTACK_SECRET_KEY = secret
  process.env.SUPABASE_URL = 'https://example.supabase.co'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig'
  state.profile = { subscription_status: 'free', subscription_updated_at: null, paystack_customer_code: null, paystack_subscription_code: null }
  state.activations = []
  state.inserts = []
})

describe('Paystack webhook subscription_activated analytics', () => {
  it('logs subscription_activated once on a verified transition to active', async () => {
    const res = makeRes()
    await handler(makeReq(charge), res as never)
    expect(res.statusCode).toBe(200)
    const acts = state.inserts.filter((i) => i.table === 'analytics_events')
    expect(acts).toHaveLength(1)
    expect(acts[0].row.event_name).toBe('subscription_activated')
    expect(acts[0].row.user_id).toBe('11111111-1111-1111-1111-111111111111')
  })

  it('does not log again when the user is already active (renewal / redelivery)', async () => {
    state.profile = { ...state.profile, subscription_status: 'active' }
    await handler(makeReq(charge), makeRes() as never)
    expect(state.inserts.filter((i) => i.table === 'analytics_events')).toHaveLength(0)
  })

  it('does not log on an invalid signature', async () => {
    const res = makeRes()
    await handler(makeReq(charge, false), res as never)
    expect(res.statusCode).toBe(401)
    expect(state.inserts).toHaveLength(0)
  })

  it('does not log activation for cancellation events', async () => {
    await handler(makeReq({ event: 'subscription.disable', data: { subscription_code: 'SUB_1', customer: { customer_code: 'CUS_1' }, metadata: { user_id: '11111111-1111-1111-1111-111111111111' } } }), makeRes() as never)
    expect(state.inserts.filter((i) => i.table === 'analytics_events')).toHaveLength(0)
  })
})
