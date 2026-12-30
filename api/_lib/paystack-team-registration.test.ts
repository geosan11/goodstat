import { createHmac } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { processPaystackWebhook, type WebhookStore } from './paystack.js'

const SECRET = 'sk_test_team_reg_secret'

function sign(raw: string): string {
  return createHmac('sha512', SECRET).update(raw).digest('hex')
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

describe('Paystack webhook: event_team_registration confirmation', () => {
  it('confirms a paid team registration via server-side RPC callback', async () => {
    const confirmEventTeamRegistrationPayment = vi.fn(async () => ({ ok: true }))
    const claimWebhookEvent = vi.fn(async () => true)
    const raw = JSON.stringify({
      event: 'charge.success',
      data: {
        reference: 'PS-TEAM-123',
        amount: 5000000,
        currency: 'NGN',
        metadata: {
          product: 'event_team_registration',
          registration_id: 'reg-uuid-1',
          user_id: 'user-uuid-1',
        },
      },
    })

    const res = await processPaystackWebhook({
      method: 'POST',
      signatureHeader: sign(raw),
      rawBody: raw,
      env: { PAYSTACK_SECRET_KEY: SECRET },
      store: makeStore({ claimWebhookEvent, confirmEventTeamRegistrationPayment }),
    })

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ received: true, updated: true, registration_id: 'reg-uuid-1' })
    expect(confirmEventTeamRegistrationPayment).toHaveBeenCalledWith({
      registration_id: 'reg-uuid-1',
      payment_reference: 'PS-TEAM-123',
      amount_ngn: 50000,
    })
  })

  it('reports division_full when cap fills before payment confirmation completes', async () => {
    const confirmEventTeamRegistrationPayment = vi.fn(async () => ({ ok: false, error: 'division_full' }))
    const raw = JSON.stringify({
      event: 'charge.success',
      data: {
        reference: 'PS-TEAM-FULL',
        amount: 5000000,
        currency: 'NGN',
        metadata: {
          product: 'event_team_registration',
          registration_id: 'reg-uuid-2',
        },
      },
    })

    const res = await processPaystackWebhook({
      method: 'POST',
      signatureHeader: sign(raw),
      rawBody: raw,
      env: { PAYSTACK_SECRET_KEY: SECRET },
      store: makeStore({ confirmEventTeamRegistrationPayment }),
    })

    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      received: true,
      updated: false,
      reason: 'division_full',
      registration_id: 'reg-uuid-2',
    })
  })

  it('deduplicates replayed webhook deliveries for the same team payment reference', async () => {
    const confirmEventTeamRegistrationPayment = vi.fn(async () => ({ ok: true }))
    const claimWebhookEvent = vi.fn(async () => false)
    const raw = JSON.stringify({
      event: 'charge.success',
      data: {
        reference: 'PS-TEAM-DUP',
        amount: 5000000,
        currency: 'NGN',
        metadata: {
          product: 'event_team_registration',
          registration_id: 'reg-uuid-3',
        },
      },
    })

    const res = await processPaystackWebhook({
      method: 'POST',
      signatureHeader: sign(raw),
      rawBody: raw,
      env: { PAYSTACK_SECRET_KEY: SECRET },
      store: makeStore({ claimWebhookEvent, confirmEventTeamRegistrationPayment }),
    })

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ received: true, updated: false, duplicate: true })
    expect(confirmEventTeamRegistrationPayment).not.toHaveBeenCalled()
  })
})
