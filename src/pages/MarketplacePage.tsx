import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getLocalUserId, getMeta, type LocalMarketplaceListing } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { useSearchParams } from 'react-router-dom'
import { startMarketplaceOrderCheckout, verifyPaystackPayment } from '../lib/paystack'
import { getSupabase, isSupabaseConfigured } from '../lib/supabase'
import { MarketplacePostModal, type MarketplaceSeller } from '../components/MarketplacePostModal'
import { MarketplaceDetailSheet } from '../components/MarketplaceDetailSheet'
import { CategoryPlaceholder } from '../components/MarketplacePlaceholder'
import {
  MARKETPLACE_BROWSE_CATEGORIES, MARKETPLACE_CATEGORIES, MAX_MARKETPLACE_ORDER_QTY, buildPickupCode, filterListings, formatPriceNgn,
  isSoldOut, listingQuantity, listingVariants, pickupLine, pickupLinesForOrder,
  type LocalMarketplaceOrder, type LocalMarketplaceOrderItem, type MarketplaceCatalogCategory, type MarketplaceFulfillmentMode,
  type MarketplaceGroup, type MarketplaceSort,
} from '../lib/marketplace'

const SearchIcon = () => (
  <svg className="h-4 w-4 shrink-0 text-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
    <circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" />
  </svg>
)
const FilterIcon = () => (
  <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
    <path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" />
  </svg>
)
const PinIcon = () => (
  <svg className="h-3 w-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.4" />
  </svg>
)
const BagIcon = () => (
  <svg className="h-8 w-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M5 8h14l-1 11.2a1.5 1.5 0 0 1-1.5 1.3h-9A1.5 1.5 0 0 1 6 19.2z" /><path d="M9 10V6.5a3 3 0 0 1 6 0V10" />
  </svg>
)

const SORTS: { value: MarketplaceSort; label: string }[] = [
  { value: 'newest', label: 'Newest' },
  { value: 'price_asc', label: 'Price: Low–High' },
  { value: 'price_desc', label: 'Price: High–Low' },
]

/** Facebook Marketplace-style card: photo, price, 2-line title, location. Condition/category live in the detail sheet. */
function ListingCard({ listing, onOpen }: { listing: LocalMarketplaceListing; onOpen: () => void }) {
  const sold = isSoldOut(listing)
  const photo = listing.photos?.[0]
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="marketplace-card"
      aria-label={listing.title + ', ' + formatPriceNgn(listing.price_ngn) + (sold ? ', sold' : '')}
      className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[var(--card-line)] bg-surface text-left shadow-[var(--card-shadow)] transition-transform active:scale-[0.98]"
    >
      <div className={'relative w-full overflow-hidden bg-surface-2 ' + (photo ? 'aspect-square' : 'h-24')} data-testid={photo ? 'card-photo-box' : 'card-placeholder-box'}>
        {photo
          ? <img src={photo} alt="" loading="lazy" className={'h-full w-full object-cover ' + (sold ? 'opacity-60' : '')} />
          : <CategoryPlaceholder category={listing.category} group={listing.group} />}
        {sold && (
          <span className="absolute left-2 top-2 rounded-full bg-black/80 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-white" data-testid="card-sold">Sold</span>
        )}
        {!sold && listingQuantity(listing) > 1 && (
          <span className="absolute right-2 top-2 rounded-full bg-surface/90 px-2 py-0.5 text-[10px] font-bold text-brand shadow-sm backdrop-blur-sm" data-testid="card-bulk">
            Bulk · {listingQuantity(listing).toLocaleString('en-US')}
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 px-2.5 pb-2.5 pt-2">
        <p className="truncate text-sm font-bold tracking-tight">{formatPriceNgn(listing.price_ngn)}</p>
        <p className="line-clamp-2 break-words text-xs font-medium leading-snug">{listing.title}</p>
        <p className="mt-0.5 flex min-w-0 items-center gap-1 text-[11px] text-muted"><PinIcon /><span className="truncate">{listing.location}</span></p>
      </div>
    </button>
  )
}

/** goodStat Marketplace: basketball gear & gym equipment, offline-first via Dexie. No sample listings. */
interface SellerOrderRow {
  id: string
  reference: string
  listing_id: string
  variant_label: string | null
  qty: number
  unit_price_ngn: number
  total_kobo: number
  fulfillment_mode: 'instant_pickup' | 'preorder'
  status: string
  created_at: string
  items?: LocalMarketplaceOrderItem[] | null
  pickup_note?: string | null
}

interface CartLine {
  key: string
  listing_id: string
  seller_user_id: string
  title: string
  price_ngn: number
  variant_id: string | null
  variant_label: string | null
  qty: number
  max_qty: number
  fulfillment_mode: MarketplaceFulfillmentMode
}

function pickupLinesFromRpc(row: Record<string, unknown>): string[] {
  const rawItems = Array.isArray(row.items) ? row.items : []
  const lines = rawItems
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null
      const item = entry as Record<string, unknown>
      const title = typeof item.listing_title === 'string' ? item.listing_title : ''
      if (!title) return null
      const qty = Number(item.qty ?? 1)
      const variant = typeof item.variant_label === 'string' ? item.variant_label : null
      return pickupLine(Number.isFinite(qty) && qty > 0 ? qty : 1, title, variant)
    })
    .filter((line): line is string => Boolean(line))
  if (lines.length > 0) return lines
  if (typeof row.listing_title === 'string' && row.listing_title) {
    const qty = Number(row.qty ?? 1)
    return [pickupLine(Number.isFinite(qty) && qty > 0 ? qty : 1, row.listing_title, typeof row.variant_label === 'string' ? row.variant_label : null)]
  }
  return []
}

export function MarketplacePage() {
  const { user, session } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const [uid, setUid] = useState<string | null>(null)
  const [localId, setLocalId] = useState<string | null>(null)
  useEffect(() => {
    void getLocalUserId(user?.id ?? null).then(setUid)
    void getMeta('local_user_id').then(setLocalId)
  }, [user?.id])
  const profile = useLiveQuery(() => (uid ? db.profiles.get(uid) : undefined), [uid])
  const listings = useLiveQuery(() => db.marketplace_listings.orderBy('created_at').reverse().toArray(), [], [] as LocalMarketplaceListing[])
  const localOrders = useLiveQuery(() => db.marketplace_orders.orderBy('created_at').reverse().toArray(), [], [] as LocalMarketplaceOrder[])

  const [search, setSearch] = useState('')
  const [group, setGroup] = useState<'all' | MarketplaceGroup>('all')
  const [browse, setBrowse] = useState<'all' | MarketplaceCatalogCategory>('all')
  const [paymentNotice, setPaymentNotice] = useState<string | null>(null)
  const [sellerOrders, setSellerOrders] = useState<SellerOrderRow[]>([])
  const [sellerRefresh, setSellerRefresh] = useState(0)
  const [pickupCodeInput, setPickupCodeInput] = useState('')
  const [pickupMsg, setPickupMsg] = useState<string | null>(null)
  const [pickupErr, setPickupErr] = useState<string | null>(null)
  const [pickupBusy, setPickupBusy] = useState(false)
  const [category, setCategory] = useState<string | null>(null)
  const [sort, setSort] = useState<MarketplaceSort>('newest')
  const [hideSold, setHideSold] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [postOpen, setPostOpen] = useState(false)
  const [editing, setEditing] = useState<LocalMarketplaceListing | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [cart, setCart] = useState<CartLine[]>([])
  const [cartBuyerName, setCartBuyerName] = useState('')
  const [cartPickupNote, setCartPickupNote] = useState('')
  const [cartBusy, setCartBusy] = useState(false)
  const [cartNotice, setCartNotice] = useState<string | null>(null)

  const live = useMemo(() => listings.filter((l) => !l.deleted_at), [listings])
  const visible = useMemo(
    () => filterListings(live, { group, category, browse, search, sort, hideSold }),
    [live, group, category, browse, search, sort, hideSold],
  )
  const selected = selectedId ? live.find((l) => l.id === selectedId) ?? null : null
  const chips = group === 'all'
    ? [...MARKETPLACE_CATEGORIES.basketball, ...MARKETPLACE_CATEGORIES.gym]
    : MARKETPLACE_CATEGORIES[group]

  const seller: MarketplaceSeller | null = uid
    ? {
        id: uid,
        name: profile?.display_name?.trim() || (profile?.handle ? '@' + profile.handle : null),
        avatarUrl: profile?.avatar_url?.trim() || null,
      }
    : null

  const isOwner = (l: LocalMarketplaceListing) =>
    Boolean((uid && l.seller_user_id === uid) || (localId && l.seller_user_id === localId))

  // Filters tucked in the drawer: category, sort, hide sold.
  const drawerCount = (category ? 1 : 0) + (sort !== 'newest' ? 1 : 0) + (hideSold ? 1 : 0)
  const filtersActive = Boolean(search.trim() || category || group !== 'all' || browse !== 'all' || hideSold)

  // Paystack return: verify server-side, then keep the paid order's Pickup QR pass locally.
  useEffect(() => {
    if (searchParams.get('payment') !== 'callback') return
    const reference = searchParams.get('reference') || searchParams.get('trxref')
    const next = new URLSearchParams(searchParams)
    next.delete('payment')
    next.delete('reference')
    next.delete('trxref')
    setSearchParams(next, { replace: true })
    setPaymentNotice('Confirming your marketplace payment with Paystack…')
    let alive = true
    void (async () => {
      if (!reference || !user) {
        if (alive) setPaymentNotice('Missing payment reference. Sign in and try again.')
        return
      }
      const res = await verifyPaystackPayment(session?.access_token ?? null, reference)
      if (!alive) return
      const order = res.marketplaceOrder
      if (res.ok && res.paid !== false && order) {
        const items: LocalMarketplaceOrderItem[] = order.items.map((item) => ({
          listing_id: item.listing_id,
          listing_title: item.listing_title,
          variant_id: item.variant_id,
          variant_label: item.variant_label,
          qty: item.qty,
          unit_price_ngn: item.unit_price_ngn,
          fulfillment_mode: item.fulfillment_mode,
        }))
        const row: LocalMarketplaceOrder = {
          id: order.order_id,
          reference: order.reference || reference,
          listing_id: order.listing_id,
          listing_title: order.listing_title,
          variant_id: order.variant_id,
          variant_label: order.variant_label,
          qty: order.qty,
          unit_price_ngn: order.unit_price_ngn,
          total_kobo: order.total_kobo,
          fulfillment_mode: order.fulfillment_mode,
          status: order.status === 'picked_up' ? 'picked_up' : 'paid',
          pickup_code: buildPickupCode(order.order_id, order.reference || reference),
          created_at: new Date().toISOString(),
          items,
          event_id: order.event_id,
          pickup_note: order.pickup_note,
        }
        try { await db.marketplace_orders.put(row) } catch { /* local persistence best-effort */ }
        if (alive) setPaymentNotice('Payment confirmed — your Pickup QR pass is ready below.')
      } else if (res.ok && res.paid === false) {
        setPaymentNotice('Paystack has not confirmed this payment yet. If you paid, it will update shortly.')
      } else if (res.ok && res.reason === 'amount_mismatch') {
        setPaymentNotice('Paystack flagged this payment for review. Contact the seller with reference ' + reference + '.')
      } else if (res.ok && res.reason === 'already_paid') {
        setPaymentNotice('This order is already marked paid.')
      } else {
        setPaymentNotice(res.error ?? 'Could not verify this payment yet.')
      }
    })()
    return () => { alive = false }
  }, [searchParams, setSearchParams, user, session])

  // Seller paid/picked-up orders for the pickup scanner panel.
  useEffect(() => {
    let alive = true
    async function load() {
      if (!uid || !isSupabaseConfigured) { if (alive) setSellerOrders([]); return }
      try {
        const sb = getSupabase()
        if (!sb) return
        const { data, error } = await sb
          .from('marketplace_orders')
          .select('*')
          .eq('seller_user_id', uid)
          .in('status', ['paid', 'picked_up'])
          .order('created_at', { ascending: false })
          .limit(20)
        if (!error && alive) setSellerOrders((data ?? []) as SellerOrderRow[])
      } catch { /* offline: scanner still works once online */ }
    }
    void load()
    return () => { alive = false }
  }, [uid, sellerRefresh])

  async function handleRedeemPickup(e: FormEvent) {
    e.preventDefault()
    setPickupMsg(null)
    setPickupErr(null)
    const code = pickupCodeInput.trim()
    if (!code) return
    setPickupBusy(true)
    try {
      const sb = getSupabase()
      if (!sb) { setPickupErr('Sign in to redeem pickups.'); return }
      const { data, error } = await sb.rpc('redeem_marketplace_order', { p_payload: code })
      if (error) { setPickupErr(error.message); return }
      const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null
      if (row?.ok === true) {
        const lines = pickupLinesFromRpc(row)
        setPickupMsg('Picked up: ' + (lines.length ? lines.join(', ') : 'Order items') + ' · ' + String(row.reference ?? ''))
        setPickupCodeInput('')
        setSellerRefresh((n) => n + 1)
      } else {
        const reason = String(row?.reason ?? 'invalid_pickup_code').replace(/_/g, ' ')
        const lines = row ? pickupLinesFromRpc(row) : []
        const details = lines.length ? ' (' + lines.join(', ') + ')' : ''
        setPickupErr('Pickup failed: ' + reason + details)
      }
    } catch (ex) {
      setPickupErr(ex instanceof Error ? ex.message : 'Could not redeem pickup.')
    } finally {
      setPickupBusy(false)
    }
  }

  function addToCart(input: {
    listing: LocalMarketplaceListing
    variantId: string | null
    variantLabel: string | null
    qty: number
  }): string | null {
    const { listing, variantId, variantLabel, qty } = input
    if (cart.length > 0 && cart[0].seller_user_id !== listing.seller_user_id) {
      return 'Your cart has items from another seller. Check out or clear your cart first.'
    }
    const variants = listingVariants(listing)
    const variant = variantId ? variants.find((v) => v.id === variantId) ?? null : null
    const available = variants.length > 0
      ? (variant?.stock ?? 0)
      : listingQuantity(listing)
    const maxQty = Math.max(0, Math.min(available, MAX_MARKETPLACE_ORDER_QTY))
    const key = listing.id + '|' + (variantId ?? '')
    const existing = cart.find((line) => line.key === key)
    const nextQty = (existing?.qty ?? 0) + qty
    if (maxQty <= 0 || nextQty > maxQty) {
      return maxQty <= 0
        ? 'That selection is sold out.'
        : 'Only ' + maxQty + ' available' + (existing ? ' (you already have ' + existing.qty + ' in your cart).' : '.')
    }
    setCartNotice(null)
    setCart((prev) => {
      if (existing) {
        return prev.map((line) => line.key === key ? { ...line, qty: nextQty, max_qty: maxQty } : line)
      }
      return [...prev, {
        key,
        listing_id: listing.id,
        seller_user_id: listing.seller_user_id,
        title: listing.title,
        price_ngn: listing.price_ngn,
        variant_id: variantId,
        variant_label: variantLabel ?? variant?.label ?? null,
        qty,
        max_qty: maxQty,
        fulfillment_mode: listing.fulfillment_mode === 'preorder' ? 'preorder' : 'instant_pickup',
      }]
    })
    return null
  }

  function changeCartQty(key: string, next: number) {
    setCart((prev) => prev.map((line) => line.key === key
      ? { ...line, qty: Math.min(Math.max(1, Math.min(line.max_qty, next)), Math.max(1, line.max_qty)) }
      : line))
  }

  async function handleCartCheckout() {
    if (cart.length === 0 || cartBusy) return
    setCartBusy(true)
    setCartNotice(null)
    try {
      const res = await startMarketplaceOrderCheckout(session?.access_token ?? null, {
        items: cart.map((line) => ({ itemId: line.listing_id, variantId: line.variant_id, qty: line.qty })),
        buyerName: cartBuyerName.trim() || undefined,
        pickupNote: cartPickupNote.trim() || undefined,
      })
      if (res.ok && res.authorizationUrl) {
        window.location.assign(res.authorizationUrl)
        return
      }
      setCartNotice(res.error ?? 'Could not start Paystack checkout.')
    } catch (ex) {
      setCartNotice(ex instanceof Error ? ex.message : 'Could not start checkout.')
    } finally {
      setCartBusy(false)
    }
  }

  function resetDrawer() { setCategory(null); setSort('newest'); setHideSold(false) }
  function openPost() { setEditing(null); setPostOpen(true) }

  const segBtn = (value: 'all' | MarketplaceGroup, label: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={group === value}
      onClick={() => { setGroup(value); setCategory(null) }}
      className={'h-9 flex-1 rounded-full px-3 text-xs font-bold transition-colors ' + (group === value ? 'bg-brand-fill text-white shadow-sm' : 'text-fg/80')}
    >
      {label}
    </button>
  )

  const chipCls = (active: boolean) =>
    'min-h-10 shrink-0 whitespace-nowrap rounded-full border px-3 text-xs font-bold ' + (active ? 'border-fg bg-fg text-bg' : 'border-line bg-surface')

  return (
    <section className="space-y-3" data-testid="marketplace-page">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-bold tracking-tight">Marketplace</h1>
          <p className="text-xs text-muted">Basketball gear & gym equipment</p>
        </div>
        <button type="button" onClick={openPost} data-testid="marketplace-sell"
          className="btn-brand flex h-9 min-h-0 shrink-0 items-center gap-1 !rounded-full px-3.5 text-xs">
          <span aria-hidden className="text-base leading-none">+</span> Sell
        </button>
      </div>

      <div className="flex items-center gap-2">
        <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full border border-line bg-surface px-3 shadow-sm focus-within:outline-2 focus-within:outline-brand">
          <SearchIcon />
          <input
            type="search"
            aria-label="Search marketplace"
            placeholder="Search gear or location..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="min-w-0 flex-1 bg-transparent py-2.5 text-sm outline-none placeholder:text-xs placeholder:text-muted"
          />
        </label>
        <button
          type="button"
          aria-expanded={filtersOpen}
          aria-controls="marketplace-filters"
          onClick={() => setFiltersOpen((v) => !v)}
          data-testid="marketplace-filters-toggle"
          className={'flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-bold ' + (filtersOpen || drawerCount ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-surface')}
        >
          <FilterIcon />
          <span>Filters{drawerCount ? ' · ' + drawerCount : ''}</span>
        </button>
      </div>

      <div className="flex rounded-full border border-line bg-surface p-0.5" role="radiogroup" aria-label="Marketplace group" data-testid="marketplace-groups">
        {segBtn('all', 'All')}
        {segBtn('basketball', 'Basketball')}
        {segBtn('gym', 'Gym')}
      </div>

      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Browse categories" data-testid="marketplace-browse-pills">
        {MARKETPLACE_BROWSE_CATEGORIES.map((c) => (
          <button
            key={c.value}
            type="button"
            role="tab"
            aria-selected={browse === c.value}
            data-testid={'marketplace-browse-' + c.value}
            onClick={() => setBrowse(c.value)}
            className={chipCls(browse === c.value)}
          >
            {c.label}
          </button>
        ))}
      </div>

      {paymentNotice && (
        <div role="status" data-testid="marketplace-payment-notice" className="rounded-2xl border border-brand/30 bg-brand-soft px-3.5 py-2.5 text-xs font-semibold text-fg">
          {paymentNotice}
        </div>
      )}

      {cart.length > 0 && (
        <div className="card space-y-3" data-testid="marketplace-cart">
          <div className="flex items-center justify-between gap-2">
            <h2 className="type-section text-fg">Your Cart</h2>
            <button type="button" data-testid="cart-clear-btn" disabled={cartBusy} onClick={() => { setCart([]); setCartNotice(null) }}
              className="link-quiet text-xs text-brand">Clear cart</button>
          </div>
          <div className="space-y-2">
            {cart.map((line) => (
              <div key={line.key} data-testid="cart-item" className="flex items-start justify-between gap-2 rounded-xl border border-line bg-surface-2/60 p-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-extrabold text-fg">{line.title}</p>
                  {line.variant_label && <p className="text-[11px] font-bold text-muted">{line.variant_label}</p>}
                  <p className="text-[10px] text-muted tabular-nums">{formatPriceNgn(line.price_ngn)} each</p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <p className="text-xs font-black tabular-nums text-fg">{formatPriceNgn(line.price_ngn * line.qty)}</p>
                  <div className="flex items-center gap-1">
                    <button type="button" aria-label={'Decrease ' + line.title} disabled={cartBusy || line.qty <= 1}
                      onClick={() => changeCartQty(line.key, line.qty - 1)}
                      className="flex h-8 w-8 items-center justify-center rounded-full border border-line bg-surface text-sm font-black disabled:opacity-40">−</button>
                    <span className="w-6 text-center text-xs font-black tabular-nums text-fg" data-testid="cart-item-qty">{line.qty}</span>
                    <button type="button" aria-label={'Increase ' + line.title} disabled={cartBusy || line.qty >= line.max_qty}
                      onClick={() => changeCartQty(line.key, line.qty + 1)}
                      className="flex h-8 w-8 items-center justify-center rounded-full border border-line bg-surface text-sm font-black disabled:opacity-40">+</button>
                    <button type="button" aria-label={'Remove ' + line.title} disabled={cartBusy}
                      onClick={() => setCart((prev) => prev.filter((l) => l.key !== line.key))}
                      className="link-quiet ml-1 text-[11px] font-bold text-danger">Remove</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-line pt-2.5">
            <span className="text-xs font-bold text-muted">Total</span>
            <span className="text-base font-black tabular-nums text-fg" data-testid="cart-total">
              {formatPriceNgn(cart.reduce((sum, line) => sum + line.price_ngn * line.qty, 0))}
            </span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block text-[11px] font-bold text-muted">
              Name for pickup (optional)
              <input data-testid="cart-buyer-name" className="input mt-1 min-h-10 text-sm font-normal" value={cartBuyerName}
                maxLength={80} placeholder="Your name" onChange={(e) => setCartBuyerName(e.target.value)} />
            </label>
            <label className="block text-[11px] font-bold text-muted">
              Pickup note (optional)
              <input data-testid="cart-pickup-note" className="input mt-1 min-h-10 text-sm font-normal" value={cartPickupNote}
                maxLength={300} placeholder="e.g. collect at Gate 2 after game" onChange={(e) => setCartPickupNote(e.target.value)} />
            </label>
          </div>
          <button type="button" data-testid="cart-checkout-btn" disabled={cartBusy} onClick={() => void handleCartCheckout()}
            className="btn-brand min-h-11 w-full text-sm font-black">
            {cartBusy ? 'Opening Paystack…' : 'Pay with Paystack · ' + formatPriceNgn(cart.reduce((sum, line) => sum + line.price_ngn * line.qty, 0))}
          </button>
          {cartNotice && <p role="alert" data-testid="cart-notice" className="text-xs font-semibold text-danger">{cartNotice}</p>}
        </div>
      )}

      {localOrders.length > 0 && (
        <div className="card space-y-2.5" data-testid="marketplace-pickup-passes">
          <h2 className="type-section text-fg">Your Pickup Passes</h2>
          {localOrders.map((o) => (
            <div key={o.id} data-testid="pickup-pass-card" className="space-y-1.5 rounded-xl border border-line bg-surface-2/60 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-0.5" data-testid="pickup-pass-line">
                  {pickupLinesForOrder(o).map((line, i) => (
                    <p key={i} className="text-xs font-extrabold text-fg">{line}</p>
                  ))}
                  {o.pickup_note && <p className="text-[10px] font-semibold text-muted">Note: {o.pickup_note}</p>}
                </div>
                <span className="shrink-0 rounded-full bg-ok/15 px-2 py-0.5 text-[10px] font-bold uppercase text-ok">
                  {o.status === 'picked_up' ? 'Picked up' : o.fulfillment_mode === 'preorder' ? 'Pre-order paid' : 'Paid'}
                </span>
              </div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted">Pickup QR code — show at pickup</p>
              <p className="break-all rounded-lg border border-line bg-surface px-2 py-1.5 font-mono text-[11px] font-bold text-fg" data-testid="pickup-pass-code">
                {o.pickup_code}
              </p>
            </div>
          ))}
        </div>
      )}

      {filtersOpen && (
        <div id="marketplace-filters" className="card space-y-3 !rounded-2xl !p-3.5" data-testid="marketplace-filters-panel">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs font-bold">Filters</p>
            {drawerCount > 0 && (
              <button type="button" onClick={resetDrawer} className="link-quiet text-xs text-brand" data-testid="marketplace-filters-reset">Reset</button>
            )}
          </div>
          <div>
            <p className="mb-1.5 text-[11px] font-bold text-muted">Category</p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Categories" data-testid="marketplace-categories">
              <button type="button" aria-pressed={category === null} onClick={() => setCategory(null)} className={chipCls(category === null)}>
                All categories
              </button>
              {chips.map((c) => (
                <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(category === c ? null : c)} className={chipCls(category === c)}>
                  {c}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-1.5 text-[11px] font-bold text-muted">Sort by</p>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Sort listings">
              {SORTS.map((s) => (
                <button key={s.value} type="button" role="radio" aria-checked={sort === s.value} onClick={() => setSort(s.value)} className={chipCls(sort === s.value)}>
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
            <span className="text-xs font-semibold">Hide sold items</span>
            <button type="button" role="switch" aria-checked={hideSold} aria-label="Hide sold" onClick={() => setHideSold((v) => !v)}
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full px-1">
              <span className={'relative inline-flex h-7 w-12 items-center rounded-full border transition-colors ' + (hideSold ? 'border-brand-fill bg-brand-fill' : 'border-line bg-surface-2')}>
                <span aria-hidden className={'h-5 w-5 rounded-full bg-white shadow transition-transform duration-150 ease-out ' + (hideSold ? 'translate-x-5' : 'translate-x-0.5')} />
              </span>
            </button>
          </div>
        </div>
      )}

      {live.length > 0 && (
        <p className="text-[11px] font-semibold text-muted" data-testid="marketplace-count">
          {visible.length} {visible.length === 1 ? 'item' : 'items'}
          {category ? ' · ' + category : ''}
        </p>
      )}

      {live.length === 0 ? (
        <div className="card flex flex-col items-center px-5 py-8 text-center" data-testid="marketplace-empty">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-soft text-brand"><BagIcon /></span>
          <h2 className="mt-3 text-base font-bold tracking-tight">No listings yet</h2>
          <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted">
            Sell basketball gear and gym equipment to players near your court. Buyers reach you on WhatsApp or by phone.
          </p>
          <button type="button" onClick={openPost} className="btn-brand mt-3 h-10 min-h-0 rounded-full px-4 text-xs" data-testid="marketplace-empty-cta">
            + Post your first item
          </button>
        </div>
      ) : visible.length === 0 ? (
        <div className="card px-5 py-7 text-center" data-testid="marketplace-no-results">
          <p className="text-sm font-bold">No items match</p>
          <p className="mt-1 text-xs text-muted">Try another search, group or category.</p>
          {filtersActive && (
            <button type="button" className="btn-ghost mt-3 min-h-10 px-4 text-xs"
              onClick={() => { setSearch(''); setCategory(null); setGroup('all'); setBrowse('all'); setHideSold(false); setSort('newest') }}>
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" data-testid="marketplace-grid">
          {visible.map((l) => <ListingCard key={l.id} listing={l} onOpen={() => setSelectedId(l.id)} />)}
        </div>
      )}

      {uid && (
        <div className="card space-y-3" data-testid="marketplace-pickup-scanner">
          <div>
            <h2 className="type-section text-fg">Pickup Scanner &amp; Orders</h2>
            <p className="text-[11px] text-muted">
              Scan or paste a buyer's Pickup QR code. The exact variant and size are shown before hand-off.
            </p>
          </div>
          <form onSubmit={(e) => void handleRedeemPickup(e)} className="flex gap-2">
            <input
              data-testid="pickup-scan-input"
              className="input min-h-11 flex-1 font-mono text-xs"
              placeholder="GSM|orderId|reference"
              value={pickupCodeInput}
              onChange={(e) => setPickupCodeInput(e.target.value)}
              required
            />
            <button type="submit" data-testid="pickup-scan-submit" disabled={pickupBusy} className="btn-strong min-h-11 px-4 text-xs">
              {pickupBusy ? 'Checking…' : 'Verify Pickup'}
            </button>
          </form>
          {pickupMsg && (
            <p role="status" data-testid="pickup-scan-result" className="rounded-xl bg-ok/10 px-3 py-2 text-xs font-bold text-ok">{pickupMsg}</p>
          )}
          {pickupErr && (
            <p role="alert" data-testid="pickup-scan-error" className="rounded-xl bg-danger/10 px-3 py-2 text-xs font-bold text-danger">{pickupErr}</p>
          )}
          {sellerOrders.length > 0 && (
            <div className="space-y-1.5" data-testid="seller-orders-list">
              <p className="text-[11px] font-bold text-muted">Recent paid orders</p>
              {sellerOrders.map((o) => {
                const title = live.find((l) => l.id === o.listing_id)?.title ?? 'Item'
                const orderLines = pickupLinesForOrder({ ...o, listing_title: title })
                return (
                  <div key={o.id} data-testid="seller-order-row" className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-2/50 px-3 py-2">
                    <div className="min-w-0">
                      <div data-testid="seller-order-line">
                        {orderLines.map((line, i) => (
                          <p key={i} className="truncate text-xs font-bold text-fg">{line}</p>
                        ))}
                      </div>
                      <p className="text-[10px] text-muted tabular-nums">
                        {formatPriceNgn(Math.round(o.total_kobo / 100))} · {o.fulfillment_mode === 'preorder' ? 'Pre-order' : 'Pickup'}
                      </p>
                      {o.pickup_note && <p className="truncate text-[10px] text-muted">Note: {o.pickup_note}</p>}
                    </div>
                    <span className={'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ' + (o.status === 'picked_up' ? 'bg-ok/15 text-ok' : 'bg-brand-soft text-brand')}>
                      {o.status === 'picked_up' ? 'Picked up' : 'Paid'}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      <MarketplaceDetailSheet
        listing={selected}
        viewerId={uid}
        isOwner={selected ? isOwner(selected) : false}
        onClose={() => setSelectedId(null)}
        onEdit={(l) => { setSelectedId(null); setEditing(l); setPostOpen(true) }}
        onAddToCart={addToCart}
      />
      <MarketplacePostModal
        open={postOpen}
        seller={seller}
        listing={editing}
        onClose={() => { setPostOpen(false); setEditing(null) }}
      />
    </section>
  )
}
