import { beforeEach, describe, expect, it } from 'vitest'
import {
  PROMO_MAX_IMPRESSIONS,
  promoImpressions,
  recordPromoImpression,
  shouldShowCompetitionPopup,
  snoozePromo,
  userHasRegistered,
} from './competitionPromo'

describe('competition promo rules', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('stops after 3 impressions', () => {
    const t0 = 1_000_000
    recordPromoImpression(t0)
    recordPromoImpression(t0 + 3000)
    recordPromoImpression(t0 + 6000)
    expect(promoImpressions()).toBe(PROMO_MAX_IMPRESSIONS)
    expect(shouldShowCompetitionPopup({ registered: false, now: t0 + 9000 })).toBe(false)
  })

  it('snoozes for 24 hours after Later', () => {
    const now = 5_000_000
    snoozePromo(now)
    expect(shouldShowCompetitionPopup({ registered: false, now: now + 60_000 })).toBe(false)
    expect(shouldShowCompetitionPopup({ registered: false, now: now + 24 * 60 * 60 * 1000 + 1 })).toBe(true)
  })

  it('never shows after the user has registered', () => {
    const regs = [{ user_id: 'u1', player_name: 'Ada', deleted_at: null, payment_status: 'pending' }]
    expect(userHasRegistered(regs, { userId: 'u1' })).toBe(true)
    expect(userHasRegistered(regs, { userId: 'other', displayName: 'Ada' })).toBe(true)
    expect(shouldShowCompetitionPopup({ registered: true })).toBe(false)
    expect(userHasRegistered(regs, { userId: 'other', displayName: 'Bola' })).toBe(false)
  })
})
