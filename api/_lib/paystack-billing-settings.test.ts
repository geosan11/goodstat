import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  createClient: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  abortSignal: vi.fn(),
  maybeSingle: vi.fn(),
}))

vi.mock('@supabase/supabase-js', () => ({
  createClient: (...args: unknown[]) => {
    mock.createClient(...args)
    const q = {
      select: (...a: unknown[]) => { mock.select(...a); return q },
      eq: (...a: unknown[]) => { mock.eq(...a); return q },
      abortSignal: (...a: unknown[]) => { mock.abortSignal(...a); return q },
      maybeSingle: () => mock.maybeSingle(),
    }
    return {
      from: (...a: unknown[]) => { mock.from(...a); return q },
      auth: { getUser: async () => ({ data: { user: null }, error: null }) },
    }
  },
}))

import {
  loadPaystackPlanCodes,
  processPaystackInitialize,
  processPaystackWebhook,
  resolveWebhookPlanOffer,
  type PaystackEnv,
  type WebhookStore,
} from './paystack.js'

const baseEnv: PaystackEnv = {
  PAYSTACK_SECRET_KEY: 'test-webhook-key',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig',
  APP_URL: 'https://www.goodstat.com.ng',
}
const envPlans: PaystackEnv = {
  ...baseEnv,
  PAYSTACK_PLAN_HOOPER_MONTHLY: 'PLN_ENV_HOOPER',
  PAYSTACK_PLAN_ORGANIZER_MONTHLY: 'PLN_ENV_ORGANIZER',
  PAYSTACK_PLAN_CODE: 'PLN_LEGACY',
}

let warn: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.clearAllMocks()
  mock.maybeSingle.mockReset()
  mock.maybeSingle.mockResolvedValue({ data: { hooper_monthly_plan_code: null, organizer_monthly_plan_code: null }, error: null })
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected network call') }))
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function setDb(hooper: string | null, organizer: string | null) {
  mock.maybeSingle.mockResolvedValue({
    data: { hooper_monthly_plan_code: hooper, organizer_monthly_plan_code: organizer },
    error: null,
  })
}

async function initialize(env: PaystackEnv, plan = 'hooper_pro_monthly') {
  let sent: Record<string, unknown> | undefined
  const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    sent = JSON.parse(String(init?.body)) as Record<string, unknown>
    return new Response(JSON.stringify({
      status: true,
      data: { authorization_url: 'https://checkout.paystack.com/test', reference: 'ref-test' },
    }), { status: 200 })
  })
  const result = await processPaystackInitialize({
    method: 'POST',
    authHeader: 'Bearer test-token',
    body: { plan_code: plan },
    env,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    verifyUser: async () => ({ id: 'u-1', email: 'player@example.com' }),
  })
  expect(result.status).toBe(200)
  expect(sent).toBeDefined()
  return sent!
}

async function webhook(env: PaystackEnv, planCode: string, amount: number) {
  const patches: Record<string, unknown>[] = []
  const store: WebhookStore = {
    claimWebhookEvent: async () => true,
    findUserIdBySubscriptionCode: async () => null,
    findUserIdByCustomerCode: async () => null,
    findUserIdByEmail: async () => 'u-1',
    getProfile: async () => ({ id: 'u-1', subscription_status: 'free' }),
    updateProfile: async (_id, patch) => { patches.push(patch); return null },
    logActivationEvent: async () => {},
  }
  const rawBody = JSON.stringify({
    event: 'charge.success',
    data: {
      reference: 'ref-renewal',
      amount,
      currency: 'NGN',
      customer: { email: 'player@example.com' },
      plan: { plan_code: planCode },
    },
  })
  const signatureHeader = createHmac('sha512', env.PAYSTACK_SECRET_KEY!).update(rawBody).digest('hex')
  const result = await processPaystackWebhook({ method: 'POST', rawBody, signatureHeader, env, store })
  return { result, patches }
}

describe('database Paystack plan codes', () => {
  it('prefers database values over environment variables for both monthly plans', async () => {
    setDb('PLN_DB_HOOPER', 'PLN_DB_ORGANIZER')
    const hooper = await initialize(envPlans)
    const organizer = await initialize(envPlans, 'organizer_pro_monthly')
    expect(hooper).toMatchObject({ plan: 'PLN_DB_HOOPER', amount: 150_000, callback_url: 'https://www.goodstat.com.ng/profile?billing=callback' })
    expect(organizer).toMatchObject({ plan: 'PLN_DB_ORGANIZER', amount: 1_500_000 })
    expect(mock.createClient).toHaveBeenCalledWith(baseEnv.SUPABASE_URL, baseEnv.SUPABASE_SERVICE_ROLE_KEY, expect.anything())
    expect(mock.from).toHaveBeenCalledWith('billing_settings')
    expect(mock.eq).toHaveBeenCalledWith('id', 1)
  })

  it('reads changed database values on the next request', async () => {
    setDb('PLN_FIRST', null)
    expect((await initialize(baseEnv)).plan).toBe('PLN_FIRST')
    setDb('PLN_SECOND', null)
    expect((await initialize(baseEnv)).plan).toBe('PLN_SECOND')
    expect(mock.maybeSingle).toHaveBeenCalledTimes(2)
  })

  it('falls back independently for each null or empty database value', async () => {
    setDb(null, 'PLN_DB_ORGANIZER')
    expect((await initialize(envPlans)).plan).toBe('PLN_ENV_HOOPER')
    expect((await initialize(envPlans, 'organizer_pro_monthly')).plan).toBe('PLN_DB_ORGANIZER')

    setDb('', '   ')
    expect((await initialize(envPlans)).plan).toBe('PLN_ENV_HOOPER')
    expect((await initialize(envPlans, 'organizer_pro_monthly')).plan).toBe('PLN_ENV_ORGANIZER')
  })

  it('uses the legacy environment plan code only for Hooper when no other code exists', async () => {
    const env = { ...baseEnv, PAYSTACK_PLAN_CODE: 'PLN_LEGACY' }
    expect((await initialize(env)).plan).toBe('PLN_LEGACY')
    expect(await initialize(env, 'organizer_pro_monthly')).not.toHaveProperty('plan')
  })

  for (const code of ['42P01', 'PGRST205', 'XX000']) {
    it(`falls back to environment variables on database error ${code}`, async () => {
      mock.maybeSingle.mockResolvedValue({ data: null, error: { code, message: 'database unavailable' } })
      expect((await initialize(envPlans)).plan).toBe('PLN_ENV_HOOPER')
      expect((await initialize(envPlans, 'organizer_pro_monthly')).plan).toBe('PLN_ENV_ORGANIZER')
      expect(warn).toHaveBeenCalled()
    })
  }

  it('falls back to environment variables when the database request throws', async () => {
    mock.maybeSingle.mockRejectedValue(new Error('offline'))
    expect((await initialize(envPlans)).plan).toBe('PLN_ENV_HOOPER')
    expect(warn).toHaveBeenCalled()
  })

  it('falls back to environment variables after a 3 second timeout', async () => {
    vi.useFakeTimers()
    mock.maybeSingle.mockReturnValue(new Promise(() => {}))
    const pending = loadPaystackPlanCodes(envPlans)
    await vi.advanceTimersByTimeAsync(2_999)
    expect(warn).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(await pending).toMatchObject({
      PAYSTACK_PLAN_HOOPER_MONTHLY: 'PLN_ENV_HOOPER',
      PAYSTACK_PLAN_ORGANIZER_MONTHLY: 'PLN_ENV_ORGANIZER',
    })
    expect(warn).toHaveBeenCalled()
    const signal = mock.abortSignal.mock.calls[0]![0] as AbortSignal
    expect(signal.aborted).toBe(true)
  })

  for (const key of [undefined, '']) {
    it(`refuses initialize without a service-role key instead of falling back to anon (${JSON.stringify(key)})`, async () => {
      const env = { ...envPlans, SUPABASE_SERVICE_ROLE_KEY: key, VITE_SUPABASE_ANON_KEY: 'test-anon' }
      expect((await loadPaystackPlanCodes(env)).PAYSTACK_PLAN_HOOPER_MONTHLY).toBe('PLN_ENV_HOOPER')
      const fetchImpl = vi.fn(() => { throw new Error('Unexpected network call') })
      const result = await processPaystackInitialize({
        method: 'POST',
        authHeader: 'Bearer test-token',
        body: { plan_code: 'hooper_pro_monthly' },
        env,
        fetchImpl: fetchImpl as unknown as typeof fetch,
        verifyUser: async () => ({ id: 'u-1', email: 'player@example.com' }),
      })
      expect(result).toMatchObject({ status: 503, body: { code: 'SUPABASE_NOT_CONFIGURED' } })
      expect(fetchImpl).not.toHaveBeenCalled()
      expect(mock.createClient).not.toHaveBeenCalled()
      expect(mock.from).not.toHaveBeenCalled()
    })
  }

  it('refuses initialize when SUPABASE_SERVICE_ROLE_KEY is an anon key', async () => {
    const env = { ...envPlans, SUPABASE_SERVICE_ROLE_KEY: 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.sig' }
    const fetchImpl = vi.fn(() => { throw new Error('Unexpected network call') })
    const result = await processPaystackInitialize({
      method: 'POST',
      authHeader: 'Bearer test-token',
      body: { plan_code: 'hooper_pro_monthly' },
      env,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      verifyUser: async () => ({ id: 'u-1', email: 'player@example.com' }),
    })
    expect(result).toMatchObject({ status: 503, body: { code: 'SUPABASE_SERVICE_ROLE_KEY_INVALID' } })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('refuses webhook store creation when service-role key is missing or anon', async () => {
    for (const badKey of [undefined, 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.sig']) {
      const env = { ...envPlans, SUPABASE_SERVICE_ROLE_KEY: badKey }
      const rawBody = JSON.stringify({
        event: 'charge.success',
        data: { reference: 'ref-x', amount: 150_000, currency: 'NGN', metadata: { user_id: 'u-1', plan_code: 'hooper_pro_monthly' } },
      })
      const signatureHeader = createHmac('sha512', env.PAYSTACK_SECRET_KEY!).update(rawBody).digest('hex')
      const result = await processPaystackWebhook({ method: 'POST', rawBody, signatureHeader, env })
      expect(result.status).toBe(503)
      expect(['SUPABASE_NOT_CONFIGURED', 'SUPABASE_SERVICE_ROLE_KEY_INVALID']).toContain((result.body as { code?: string }).code)
    }
  })

  for (const plan of ['hooper_pro_monthly', 'organizer_pro_monthly']) {
    it(`creates a one-time charge when both database and environment are empty for ${plan}`, async () => {
      expect(await initialize(baseEnv, plan)).not.toHaveProperty('plan')
    })
  }

  it('does not attach a recurring plan to a one-time offer', async () => {
    setDb('PLN_DB_HOOPER', 'PLN_DB_ORGANIZER')
    expect(await initialize(envPlans, 'hooper_pro_quarterly')).not.toHaveProperty('plan')
  })

  for (const [code, offer, amount] of [
    ['PLN_DB_HOOPER', 'hooper_pro_monthly', 150_000],
    ['PLN_DB_ORGANIZER', 'organizer_pro_monthly', 1_500_000],
  ] as const) {
    it(`maps webhook database plan ${code} to ${offer}`, async () => {
      setDb('PLN_DB_HOOPER', 'PLN_DB_ORGANIZER')
      const plans = await loadPaystackPlanCodes(baseEnv)
      expect(resolveWebhookPlanOffer(undefined, code, plans)?.code).toBe(offer)
      const { result, patches } = await webhook(baseEnv, code, amount)
      expect(result.status).toBe(200)
      expect(result.body).toMatchObject({ received: true, updated: true, plan_code: offer })
      expect(patches).toHaveLength(1)
    })
  }

  it('resolves webhooks from environment variables when the database read fails', async () => {
    mock.maybeSingle.mockResolvedValue({ data: null, error: { code: 'PGRST205' } })
    const { result } = await webhook(envPlans, 'PLN_ENV_ORGANIZER', 1_500_000)
    expect(result.body).toMatchObject({ received: true, updated: true, plan_code: 'organizer_pro_monthly' })
  })
})
