import { describe, expect, it } from 'vitest'
import { eventTicketTierPrices, eventTicketStockCaps } from './tickets'

describe('eventTicketTierPrices', () => {
  it('returns null when the event row has no explicit prices (no stale fallback)', () => {
    expect(eventTicketTierPrices({})).toBeNull()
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

  it('returns null when any tier is missing/invalid (negative or null); 0 is a valid free price', () => {
    expect(eventTicketTierPrices({
      ticket_price_reg_ngn: 0,
      ticket_price_vip_ngn: 2500,
      ticket_price_snack_ngn: 2000,
    })).toEqual({ SPECTATOR_REG: 0, SPECTATOR_VIP: 2500, SNACK_PACK: 2000 })
    expect(eventTicketTierPrices({
      ticket_price_reg_ngn: null,
      ticket_price_vip_ngn: 2500,
      ticket_price_snack_ngn: 2000,
    })).toBeNull()
    expect(eventTicketTierPrices({
      ticket_price_reg_ngn: 1000,
      ticket_price_vip_ngn: -100,
      ticket_price_snack_ngn: 2000,
    })).toBeNull()
    expect(eventTicketTierPrices({
      ticket_price_reg_ngn: 1000,
      ticket_price_vip_ngn: 2500,
      ticket_price_snack_ngn: null,
    })).toBeNull()
  })
})

describe('eventTicketStockCaps', () => {
  it('uses explicit per-event stock caps including zero', () => {
    expect(eventTicketStockCaps({ ticket_cap_reg: 25, ticket_cap_vip: 0, ticket_cap_snack: 300 })).toEqual({
      SPECTATOR_REG: 25,
      SPECTATOR_VIP: 0,
      SNACK_PACK: 300,
    })
  })

  it('treats missing or invalid caps as 0 (sold out), never a shipped default', () => {
    expect(eventTicketStockCaps({})).toEqual({
      SPECTATOR_REG: 0,
      SPECTATOR_VIP: 0,
      SNACK_PACK: 0,
    })
    expect(eventTicketStockCaps({ ticket_cap_reg: -1, ticket_cap_vip: null, ticket_cap_snack: Number.NaN })).toEqual({
      SPECTATOR_REG: 0,
      SPECTATOR_VIP: 0,
      SNACK_PACK: 0,
    })
  })
})
