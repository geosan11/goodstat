import { describe, expect, it } from 'vitest'
import {
  buildTelUrl, buildWhatsAppUrl, buildPickupCode, catalogCategoryOf, filterListings, formatPriceNgn, groupForCategory, normalizePhone, parsePriceInput,
  whatsAppMessage, listingQuantity, stockLabel, listingTotalStock, isSoldOut, normalizeMarketplaceVariants, variantStockBadgeLabel, pickupLine, pickupLinesForOrder, localOrderItems,
  type MarketplaceListing,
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

describe('merch variants, browse categories and pickup fulfillment', () => {
  const tee: MarketplaceListing = {
    id: 'tee', seller_user_id: 's', seller_name: null, seller_avatar_url: null, title: 'goodStat Launch Tee',
    description: null, price_ngn: 7500, category: 'Jerseys & Apparel', group: 'basketball', condition: 'new',
    location: 'Yaba', whatsapp_phone: '0803', photos: [], status: 'active', quantity: 7,
    catalog_category: 'merch', fulfillment_mode: 'preorder',
    variants: [
      { id: 'size-s', label: 'Size S', stock: 2 },
      { id: 'size-m', label: 'Size M', stock: 5 },
      { id: 'size-l', label: 'Size L', stock: 0 },
    ],
    created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', deleted_at: null, sync_status: 'pending',
  }
  const food: MarketplaceListing = {
    ...tee, id: 'food', title: 'Chapman & Small Chops', category: 'Bags & Accessories', catalog_category: 'food',
    variants: [], quantity: 20, fulfillment_mode: 'instant_pickup',
  }

  it('filters by Food & Drinks and Merch browse pills (with legacy inference)', () => {
    const legacyFood: MarketplaceListing = { ...food, id: 'legacy-food', catalog_category: null, title: 'Zobo drink', category: 'Bags & Accessories' }
    const legacyMerch: MarketplaceListing = { ...tee, id: 'legacy-merch', catalog_category: null, variants: [], title: 'Retro jersey', category: 'Jerseys & Apparel' }
    const rows = [tee, food, legacyFood, legacyMerch]
    expect(filterListings(rows, { browse: 'merch' }).map((r) => r.id).sort()).toEqual(['legacy-merch', 'tee'])
    expect(filterListings(rows, { browse: 'food' }).map((r) => r.id).sort()).toEqual(['food', 'legacy-food'])
    expect(filterListings(rows, { browse: 'all' })).toHaveLength(4)
    expect(catalogCategoryOf(legacyMerch)).toBe('merch')
    expect(catalogCategoryOf(legacyFood)).toBe('food')
  })

  it('computes total stock, sold-out state and per-selected-variant badges', () => {
    expect(listingTotalStock(tee)).toBe(7)
    expect(stockLabel(tee)).toBe('7 in stock · 3 variants')
    expect(isSoldOut(tee)).toBe(false)
    const allOut: MarketplaceListing = { ...tee, variants: [{ id: 'size-s', label: 'Size S', stock: 0 }] }
    expect(isSoldOut(allOut)).toBe(true)
    expect(variantStockBadgeLabel(3, 'instant_pickup')).toBe('In stock')
    expect(variantStockBadgeLabel(3, 'preorder')).toBe('Pre-order')
    expect(variantStockBadgeLabel(0, 'preorder')).toBe('Sold out')
  })

  it('normalises malformed variant arrays safely', () => {
    expect(normalizeMarketplaceVariants([
      { id: 'size-l', size: 'L', stock: 3 },
      { id: 'size-l', size: 'L', stock: 9 },
      { id: '', label: 'x', stock: 1 },
      { id: 'black', colorway: 'Black', label: 'Size M · Black', stock: -2 },
      null,
    ])).toEqual([
      { id: 'size-l', label: 'Size L', size: 'L', colorway: null, stock: 3 },
      { id: 'black', label: 'Size M · Black', size: null, colorway: 'Black', stock: 0 },
    ])
  })

  it('formats pickup QR lines with exact variant/size and builds the pickup code', () => {
    expect(pickupLine(1, 'goodStat Launch Tee', 'Size L')).toBe('1× goodStat Launch Tee — Size L')
    expect(pickupLine(2, 'goodStat Launch Tee', null)).toBe('2× goodStat Launch Tee')
    expect(buildPickupCode('order-uuid', 'gs_ref')).toBe('GSM|order-uuid|gs_ref')
  })

  it('renders every item line with exact variant/size for multi-item pickup passes', () => {
    const order = {
      listing_id: 'l1', listing_title: 'Tee', variant_id: 'm', variant_label: 'Size M', qty: 2,
      unit_price_ngn: 7500, fulfillment_mode: 'instant_pickup' as const,
      items: [
        { listing_id: 'l1', listing_title: 'goodStat Launch Tee', variant_id: 'm', variant_label: 'Size M', qty: 1, unit_price_ngn: 7500 },
        { listing_id: 'l2', listing_title: 'Small Chops', variant_id: null, variant_label: null, qty: 3, unit_price_ngn: 2000 },
      ],
    }
    expect(pickupLinesForOrder(order)).toEqual(['1× goodStat Launch Tee — Size M', '3× Small Chops'])
    expect(localOrderItems({ ...order, items: undefined })).toHaveLength(1)
  })
})
