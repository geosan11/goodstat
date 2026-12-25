import { describe, expect, it } from 'vitest'
import {
  buildTelUrl, buildWhatsAppUrl, filterListings, formatPriceNgn, groupForCategory, normalizePhone, parsePriceInput,
  whatsAppMessage, listingQuantity, stockLabel, type MarketplaceListing,
} from './marketplace'

describe('marketplace helpers', () => {
  it('formats naira prices', () => {
    expect(formatPriceNgn(45000)).toBe('₦45,000')
    expect(formatPriceNgn(1250000)).toBe('₦1,250,000')
    expect(parsePriceInput('₦45,000')).toBe(45000)
    expect(Number.isNaN(parsePriceInput(''))).toBe(true)
  })

  it('normalises Nigerian and international phone numbers', () => {
    expect(normalizePhone('0803 123 4567')).toBe('2348031234567')
    expect(normalizePhone('0812-345-6789')).toBe('2348123456789')
    expect(normalizePhone('(090) 1234 5678')).toBe('2349012345678')
    expect(normalizePhone('0703.123.4567')).toBe('2347031234567')
    expect(normalizePhone('+234 803 123 4567')).toBe('2348031234567')
    expect(normalizePhone('00234 803 123 4567')).toBe('2348031234567')
    expect(normalizePhone('2348031234567')).toBe('2348031234567')
  })

  it('builds WhatsApp and tel links with a pre-filled message', () => {
    const url = buildWhatsAppUrl('0803 123 4567', 'Spalding ball', 45000)
    expect(url.startsWith('https://wa.me/2348031234567?text=')).toBe(true)
    expect(decodeURIComponent(url.split('?text=')[1]!)).toBe('Hi, is Spalding ball (₦45,000) on goodStat Marketplace still available?')
    expect(whatsAppMessage(' Spalding ball ', 45000)).toBe('Hi, is Spalding ball (₦45,000) on goodStat Marketplace still available?')
    expect(buildTelUrl('0803 123 4567')).toBe('tel:+2348031234567')
    expect(buildTelUrl('+44 7700 900123')).toBe('tel:+447700900123')
  })

  it('mentions quantity in WhatsApp messages only for bulk listings', () => {
    const bulk = buildWhatsAppUrl('0803 123 4567', 'Spalding ball', 45000, 200)
    expect(decodeURIComponent(bulk.split('?text=')[1]!)).toBe('Hi, is the Spalding ball (₦45,000, qty: 200) on goodStat Marketplace still available?')
    expect(whatsAppMessage('Spalding ball', 45000, 1)).toBe('Hi, is Spalding ball (₦45,000) on goodStat Marketplace still available?')
    expect(whatsAppMessage('Spalding ball', 45000, undefined)).toBe('Hi, is Spalding ball (₦45,000) on goodStat Marketplace still available?')
  })

  it('treats legacy listings without quantity as 1 and labels stock', () => {
    expect(listingQuantity({})).toBe(1)
    expect(listingQuantity({ quantity: 200 })).toBe(200)
    expect(stockLabel({ status: 'active' })).toBe('1 available')
    expect(stockLabel({ status: 'active', quantity: 200 })).toBe('Bulk · 200 available')
    expect(stockLabel({ status: 'sold', quantity: 5 })).toBe('Sold out')
    expect(stockLabel({ status: 'active', quantity: 0 })).toBe('Sold out')
  })

  it('maps categories to basketball or gym only', () => {
    expect(groupForCategory('Shoes & Sneakers')).toBe('basketball')
    expect(groupForCategory('Weights & Dumbbells')).toBe('gym')
    expect(groupForCategory('Cars')).toBeNull()
  })

  it('filters by group, category, search, sold and sort', () => {
    const base: MarketplaceListing = {
      id: '1', seller_user_id: 'u', seller_name: null, seller_avatar_url: null, title: 'Ball', description: null,
      price_ngn: 1000, category: 'Basketballs', group: 'basketball', condition: 'good', location: 'Yaba',
      whatsapp_phone: '0803', photos: [], status: 'active', created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z', deleted_at: null, sync_status: 'pending',
    }
    const rows: MarketplaceListing[] = [
      base,
      { ...base, id: '2', title: 'Dumbbells', category: 'Weights & Dumbbells', group: 'gym', price_ngn: 5000, location: 'Lekki', created_at: '2026-01-02T00:00:00.000Z' },
      { ...base, id: '3', title: 'Old shoes', category: 'Shoes & Sneakers', price_ngn: 3000, status: 'sold', created_at: '2026-01-03T00:00:00.000Z' },
      { ...base, id: '4', title: 'Deleted', deleted_at: '2026-01-04T00:00:00.000Z' },
    ]
    expect(filterListings(rows, {}).map((r) => r.id)).toEqual(['3', '2', '1'])
    expect(filterListings(rows, { group: 'gym' }).map((r) => r.id)).toEqual(['2'])
    expect(filterListings(rows, { category: 'Shoes & Sneakers' }).map((r) => r.id)).toEqual(['3'])
    expect(filterListings(rows, { search: 'lekki' }).map((r) => r.id)).toEqual(['2'])
    expect(filterListings(rows, { hideSold: true }).map((r) => r.id)).toEqual(['2', '1'])
    expect(filterListings(rows, { sort: 'price_asc' }).map((r) => r.id)).toEqual(['1', '3', '2'])
    expect(filterListings(rows, { sort: 'price_desc' }).map((r) => r.id)).toEqual(['2', '3', '1'])
  })
})
