import { describe, expect, it, vi } from 'vitest'
import { PAYSTACK_REQUEST_TIMEOUT_MS, processPaystackInitialize, type PaystackEnv } from './paystack.js'

const SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig'
const baseEnv: PaystackEnv = {
  PAYSTACK_SECRET_KEY: 'sk_test_timeout',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY,
  APP_URL: 'https://goodstat.vercel.app',
}

describe('Paystack initialize network hardening', () => {
  it('aborts the Paystack request after the timeout and returns 504 PAYSTACK_TIMEOUT', async () => {
    vi.useFakeTimers()
    try {
      const fetchImpl = vi.fn((_url: string | URL | Request, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      }))
      const pending = processPaystackInitialize({
        method: 'POST',
        authHeader: 'Bearer token',
        body: { plan_code: 'hooper_pro_quarterly' },
        env: baseEnv,
        fetchImpl: fetchImpl as unknown as typeof fetch,
        verifyUser: async () => ({ id: 'u-1', email: 'baller@example.com' }),
        recordCheckout: async () => {},
      })
      await vi.advanceTimersByTimeAsync(PAYSTACK_REQUEST_TIMEOUT_MS)
      const res = await pending
      expect(res).toMatchObject({ status: 504, body: { code: 'PAYSTACK_TIMEOUT' } })
    } finally {
      vi.useRealTimers()
    }
  })

  it('returns 502 PAYSTACK_UNREACHABLE when fetch throws immediately', async () => {
    const fetchImpl = vi.fn(async () => { throw new TypeError('fetch failed') })
    const res = await processPaystackInitialize({
      method: 'POST',
      authHeader: 'Bearer token',
      body: { plan_code: 'hooper_pro_quarterly' },
      env: baseEnv,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      verifyUser: async () => ({ id: 'u-1', email: 'baller@example.com' }),
      recordCheckout: async () => {},
    })
    expect(res).toMatchObject({ status: 502, body: { code: 'PAYSTACK_UNREACHABLE' } })
  })
})
