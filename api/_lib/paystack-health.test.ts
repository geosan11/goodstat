import { describe, expect, it, vi } from 'vitest'
import { processPaystackHealth, type PaystackEnv, type PaystackHealthProbeResult } from './paystack.js'

const SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig'
const healthyProbe: PaystackHealthProbeResult = {
  billing_settings_table: true,
  hooper_monthly_plan_code_configured: true,
  organizer_monthly_plan_code_configured: true,
  webhook_events_table: true,
  checkouts_table: true,
}
const goodEnv: PaystackEnv = {
  PAYSTACK_SECRET_KEY: 'sk_live_abc',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY,
  APP_URL: 'https://goodstat.vercel.app',
}

describe('processPaystackHealth', () => {
  it('reports healthy configuration without leaking secret values', async () => {
    const probe = vi.fn(async () => healthyProbe)
    const res = await processPaystackHealth(goodEnv, probe)
    expect(res.status).toBe(200)
    const body = res.body as Record<string, unknown>
    expect(body).toMatchObject({
      ok: true,
      webhook_url: 'https://goodstat.vercel.app/api/paystack/webhook',
      verify_endpoint: 'https://goodstat.vercel.app/api/paystack/verify',
      callback_origins: ['https://goodstat.vercel.app'],
      problems: [],
      checks: {
        paystack_secret_key: true,
        paystack_secret_key_mode: 'live',
        supabase_url: true,
        supabase_service_role_key: true,
        supabase_service_role_key_valid: true,
        app_url: true,
        billing_settings_table: true,
        webhook_events_table: true,
        checkouts_table: true,
        hooper_monthly_plan_code_configured: true,
        organizer_monthly_plan_code_configured: true,
      },
    })
    expect(probe).toHaveBeenCalledWith('https://example.supabase.co', SERVICE_ROLE_KEY)
    const serialized = JSON.stringify(body)
    expect(serialized).not.toContain('sk_live_abc')
    expect(serialized).not.toContain(SERVICE_ROLE_KEY)
  })

  it('flags missing keys, anon service key, and missing tables', async () => {
    const res = await processPaystackHealth({
      VERCEL_URL: 'goodstat-abc.vercel.app',
    })
    const body = res.body as { ok: boolean; checks: Record<string, unknown>; problems: string[]; callback_origins: string[] }
    expect(body.ok).toBe(false)
    expect(body.checks.paystack_secret_key_mode).toBe('missing')
    expect(body.checks.supabase_service_role_key_valid).toBe(false)
    expect(body.checks.billing_settings_table).toBeNull()
    expect(body.problems.join(' ')).toMatch(/PAYSTACK_SECRET_KEY/)
    expect(body.problems.join(' ')).toMatch(/SUPABASE_SERVICE_ROLE_KEY/)
    expect(body.callback_origins).toEqual(['https://goodstat-abc.vercel.app'])

    const anonRes = await processPaystackHealth({
      ...goodEnv,
      SUPABASE_SERVICE_ROLE_KEY: 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.sig',
    })
    const anonBody = anonRes.body as { ok: boolean; problems: string[]; checks: Record<string, unknown> }
    expect(anonBody.ok).toBe(false)
    expect(anonBody.checks.supabase_service_role_key_valid).toBe(false)
    expect(anonBody.problems.join(' ')).toMatch(/not a service-role key/)
  })

  it('reports missing tables and missing plan codes from the probe', async () => {
    const res = await processPaystackHealth(goodEnv, async () => ({
      billing_settings_table: false,
      hooper_monthly_plan_code_configured: false,
      organizer_monthly_plan_code_configured: false,
      webhook_events_table: false,
      checkouts_table: false,
    }))
    const body = res.body as { ok: boolean; problems: string[] }
    expect(body.ok).toBe(false)
    expect(body.problems.join(' ')).toMatch(/billing_settings table is missing/)
    expect(body.problems.join(' ')).toMatch(/paystack_webhook_events table is missing/)
    expect(body.problems.join(' ')).toMatch(/paystack_checkouts table is missing/)
    expect(body.problems.join(' ')).toMatch(/Hooper Pro monthly plan code/)
    expect(body.problems.join(' ')).toMatch(/Organizer Pro monthly plan code/)
  })

  it('treats env plan codes as configured when the DB row is empty', async () => {
    const env = { ...goodEnv, PAYSTACK_PLAN_HOOPER_MONTHLY: 'PLN_H', PAYSTACK_PLAN_ORGANIZER_MONTHLY: 'PLN_O' }
    const res = await processPaystackHealth(env, async () => ({
      ...healthyProbe,
      hooper_monthly_plan_code_configured: false,
      organizer_monthly_plan_code_configured: false,
    }))
    const body = res.body as { ok: boolean; problems: string[]; checks: Record<string, unknown> }
    expect(body.ok).toBe(true)
    expect(body.problems).toEqual([])
    expect(body.checks.hooper_monthly_plan_code_configured).toBe(true)
    expect(body.checks.organizer_monthly_plan_code_configured).toBe(true)
  })
})
