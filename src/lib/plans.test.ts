import { describe, expect, it } from 'vitest'
import {
  canCreateGame,
  FREE_GAME_LIMIT,
  isProActive,
  partitionGameHistory,
  PAYSTACK_CURRENCY,
  PAYSTACK_PLAN_AMOUNT_KOBO,
} from './plans'

describe('Free tier vs Pro gating & Paystack plan constants', () => {
  it('uses ₦2,000/month (200,000 kobo) NGN plan config', () => {
    expect(PAYSTACK_PLAN_AMOUNT_KOBO).toBe(200_000)
    expect(PAYSTACK_CURRENCY).toBe('NGN')
    expect(FREE_GAME_LIMIT).toBe(2)
  })

  it('never blocks game creation, even past 2 games on the free tier', () => {
    expect(canCreateGame(0, null)).toBe(true)
    expect(canCreateGame(1, { subscription_status: 'free' })).toBe(true)
    expect(canCreateGame(2, { subscription_status: 'free' })).toBe(true)
    expect(canCreateGame(3, { subscription_status: 'free' })).toBe(true)
    expect(canCreateGame(10, { subscription_status: 'free' })).toBe(true)
    expect(canCreateGame(2, { subscription_status: 'canceled' })).toBe(true)
    expect(canCreateGame(2, { subscription_status: 'past_due' })).toBe(true)
  })

  it('unlocks unlimited games when subscription_status is active', () => {
    expect(isProActive({ subscription_status: 'active' })).toBe(true)
    expect(canCreateGame(50, { subscription_status: 'active' })).toBe(true)
  })

  it('gates full game history behind active subscription', () => {
    const games = ['g1', 'g2', 'g3', 'g4']
    expect(partitionGameHistory(games, { subscription_status: 'free' })).toEqual({
      visible: ['g1', 'g2'],
      lockedCount: 2,
    })
    expect(partitionGameHistory(games, { subscription_status: 'active' })).toEqual({
      visible: ['g1', 'g2', 'g3', 'g4'],
      lockedCount: 0,
    })
  })
})
