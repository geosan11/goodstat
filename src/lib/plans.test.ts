import { describe, expect, it, vi } from 'vitest'
import { db, saveProfileLocal } from '../db/dexie'
import {
  canCreateGame,
  getPlanOffer,
  isHooperProActive,
  isOrganizerActive,
  isProActive,
  partitionGameHistory,
  PAYSTACK_CURRENCY,
  PAYSTACK_PLAN_AMOUNT_KOBO,
  PLAN_OFFERS,
  planSummaryLabel,
  startPlanCheckout,
} from './plans'

describe('Freemium tiers (Free + Hooper Pro + Organizer Pass) & Paystack catalog', () => {
  it('defines all 5 NGN offers with exact kobo amounts and billing modes', () => {
    expect(PAYSTACK_CURRENCY).toBe('NGN')
    expect(PAYSTACK_PLAN_AMOUNT_KOBO).toBe(150_000)
    expect(PLAN_OFFERS).toHaveLength(5)
    expect(getPlanOffer('hooper_pro_monthly')).toMatchObject({ amountKobo: 150_000, billingMode: 'recurring', durationDays: 30 })
    expect(getPlanOffer('hooper_pro_quarterly')).toMatchObject({ amountKobo: 400_000, billingMode: 'one_time', durationDays: 90 })
    expect(getPlanOffer('hooper_pro_yearly')).toMatchObject({ amountKobo: 1_200_000, billingMode: 'one_time', durationDays: 365 })
    expect(getPlanOffer('organizer_event_pass')).toMatchObject({ amountKobo: 1_000_000, billingMode: 'one_time', durationDays: null })
    expect(getPlanOffer('organizer_pro_monthly')).toMatchObject({ amountKobo: 1_500_000, billingMode: 'recurring', durationDays: 30 })
  })

  it('keeps game creation and full game history unlimited & free forever', () => {
    const games = ['g1', 'g2', 'g3', 'g4', 'g5', 'g6']
    expect(canCreateGame(0, null)).toBe(true)
    expect(canCreateGame(25, { subscription_status: 'free' })).toBe(true)
    expect(partitionGameHistory(games, { subscription_status: 'free' })).toEqual({
      visible: games,
      lockedCount: 0,
    })
    expect(partitionGameHistory(games, null)).toEqual({
      visible: games,
      lockedCount: 0,
    })
  })

  it('checks Hooper Pro active status including one-time pass expiry', () => {
    const now = Date.parse('2026-12-26T10:00:00.000Z')
    expect(isHooperProActive({ subscription_status: 'active' }, now)).toBe(true)
    expect(isProActive({ subscription_status: 'active' }, now)).toBe(true)
    expect(isHooperProActive({ subscription_status: 'free', pro_expires_at: '2027-03-26T10:00:00.000Z' }, now)).toBe(true)
    expect(isHooperProActive({ subscription_status: 'active', pro_expires_at: '2026-12-01T10:00:00.000Z' }, now)).toBe(false)
    expect(isHooperProActive({ subscription_status: 'free' }, now)).toBe(false)
  })

  it('checks Organizer Pass credits and Organizer Pro expiry cleanly', () => {
    const now = Date.parse('2026-12-26T10:00:00.000Z')
    expect(isOrganizerActive({ organizer_status: 'free', organizer_event_credits: 0 }, now)).toBe(false)
    expect(isOrganizerActive({ organizer_status: 'free', organizer_event_credits: 1 }, now)).toBe(true)
    expect(isOrganizerActive({ organizer_status: 'active', organizer_expires_at: '2027-01-25T10:00:00.000Z' }, now)).toBe(true)
    expect(isOrganizerActive({ organizer_status: 'active', organizer_expires_at: '2026-12-01T10:00:00.000Z' }, now)).toBe(false)

    expect(planSummaryLabel({ subscription_status: 'free', organizer_status: 'free', organizer_event_credits: 0 }, now)).toBe('Free')
    expect(planSummaryLabel({ subscription_status: 'free', organizer_status: 'free', organizer_event_credits: 1 }, now)).toBe('Organizer Pass (1 credit)')
    expect(planSummaryLabel({ subscription_status: 'active', organizer_status: 'active' }, now)).toBe('Hooper Pro · Organizer')
  })

  it('posts plan_code to /api/paystack/initialize and flags 503 PAYSTACK_NOT_CONFIGURED gracefully', async () => {
    expect(await startPlanCheckout(null, 'hooper_pro_quarterly')).toMatchObject({ ok: false })

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 'PAYSTACK_NOT_CONFIGURED', error: 'Not configured' }), { status: 503 }),
    )
    const res503 = await startPlanCheckout('jwt-123', 'organizer_event_pass')
    expect(res503).toMatchObject({ ok: false, notConfigured: true })
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/paystack/initialize',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"plan_code":"organizer_event_pass"'),
      }),
    )
    fetchSpy.mockRestore()
  })

  it('saveProfileLocal strips all 10 server-managed billing columns from sync_queue while preserving them locally', async () => {
    await db.delete()
    await db.open()
    await saveProfileLocal({
      id: 'u-billing-strip',
      handle: 'hooper',
      display_name: 'Sanni',
      position: 'SG',
      height_cm: 185,
      jersey_number: 7,
      bio: null,
      avatar_url: null,
      plan_tier: 'pro',
      subscription_status: 'active',
      paystack_customer_code: 'CUS_1',
      paystack_subscription_code: 'SUB_1',
      subscription_updated_at: '2026-12-26T10:00:00.000Z',
      plan_code: 'hooper_pro_yearly',
      pro_expires_at: '2027-12-26T10:00:00.000Z',
      organizer_status: 'active',
      organizer_expires_at: '2027-01-25T10:00:00.000Z',
      organizer_event_credits: 2,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-26T10:00:00.000Z',
    })
    const local = await db.profiles.get('u-billing-strip')
    expect(local?.plan_code).toBe('hooper_pro_yearly')
    expect(local?.organizer_event_credits).toBe(2)

    const queued = await db.sync_queue.where('table').equals('profiles').toArray()
    expect(queued).toHaveLength(1)
    const payload = queued[0].payload as Record<string, unknown>
    for (const col of [
      'plan_tier', 'subscription_status', 'paystack_customer_code', 'paystack_subscription_code', 'subscription_updated_at',
      'plan_code', 'pro_expires_at', 'organizer_status', 'organizer_expires_at', 'organizer_event_credits',
    ]) {
      expect(payload).not.toHaveProperty(col)
    }
  })
})
