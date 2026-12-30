import { describe, expect, it } from 'vitest'
import { eventTicketTierPrices, eventTicketStockCaps } from './tickets'

describe('eventTicketTierPrices', () => {
  it('falls back to shipped defaults when an event has no explicit prices', () => {
    expect(eventTicketTierPrices({})).toEqual({
      SPECTATOR_REG: 1000,
      SPECTATOR_VIP: 2500,
      SNACK_PACK: 2000,
    })
  })

  it('uses the editable per-event prices when set', () => {
    expect(eventTicketTierPrices({
      ticket_price_reg_ngn: 1500,
      ticket_price_vip_ngn: 4000,
      ticket_price_snack_ngn: 2500,
    })).toEqual({
      SPECTATOR_REG: 1500,
      SPECTATOR_VIP: 4000,
      SNACK_PACK: 2500,
    })
  })

  it('falls back per tier for invalid or non-positive values', () => {
    expect(eventTicketTierPrices({
      ticket_price_reg_ngn: 0,
      ticket_price_vip_ngn: -100,
      ticket_price_snack_ngn: null,
    })).toEqual({
      SPECTATOR_REG: 1000,
      SPECTATOR_VIP: 2500,
      SNACK_PACK: 2000,
    })
  })
})

describe('eventTicketStockCaps', () => {
  it('uses editable per-event stock caps with defaults', () => {
    expect(eventTicketStockCaps({ ticket_cap_reg: 25, ticket_cap_vip: 0, ticket_cap_snack: 300 })).toEqual({
      SPECTATOR_REG: 25,
      SPECTATOR_VIP: 0,
      SNACK_PACK: 300,
    })
    expect(eventTicketStockCaps({})).toEqual({
      SPECTATOR_REG: 100,
      SPECTATOR_VIP: 50,
      SNACK_PACK: 100,
    })
  })
})
