import { useEffect, useState } from 'react'
import { SheetModal } from './SheetModal'
import { BackButton } from './BackButton'
import { PlayerAvatar } from './PlayerAvatar'
import {
  buildTelUrl, buildWhatsAppUrl, conditionLabel, formatPriceNgn, groupLabel, isSoldOut, isUsablePhone, listingQuantity, listingVariants, stockLabel, timeAgo,
  MAX_MARKETPLACE_ORDER_QTY, variantStockBadgeLabel,
} from '../lib/marketplace'
import { deleteListingLocal, setListingQuantityLocal, setListingVariantStockLocal, toggleListingSoldLocal, toggleListingVariantSoldOutLocal, type LocalMarketplaceListing } from '../db/dexie'
import { startMarketplaceOrderCheckout } from '../lib/paystack'
import { useAuth } from '../auth/AuthProvider'
import { CategoryPlaceholder } from './MarketplacePlaceholder'

const WhatsAppIcon = () => (
  <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.5l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.3.8 3.2.7a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .1-1.3c0-.1-.2-.2-.5-.3z" />
  </svg>
)
const PhoneIcon = () => (
  <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z" />
  </svg>
)
const PinIcon = () => (
  <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.4" />
  </svg>
)

export const pill = 'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold'

/** Listing detail sheet: photos, price, seller, WhatsApp / Call contact, and owner controls. */
export function MarketplaceDetailSheet({
  listing, viewerId, isOwner, onClose, onEdit, onAddToCart,
}: {
  listing: LocalMarketplaceListing | null
  viewerId: string | null
  isOwner: boolean
  onClose: () => void
  onEdit: (listing: LocalMarketplaceListing) => void
  onAddToCart?: (input: {
    listing: LocalMarketplaceListing
    variantId: string | null
    variantLabel: string | null
    qty: number
  }) => string | null
}) {
  const [photoIdx, setPhotoIdx] = useState(0)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [manageOpen, setManageOpen] = useState(false)
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null)
  const [buyQty, setBuyQty] = useState(1)
  const [buyBusy, setBuyBusy] = useState(false)
  const [buyNotice, setBuyNotice] = useState<string | null>(null)
  const [cartNotice, setCartNotice] = useState<string | null>(null)
  const { session } = useAuth()
  const id = listing?.id ?? null

  useEffect(() => {
    setPhotoIdx(0); setConfirmDelete(false); setBusy(false); setManageOpen(false)
    setSelectedVariantId(null); setBuyQty(1); setBuyBusy(false); setBuyNotice(null); setCartNotice(null)
  }, [id])



  if (!listing) return null
  const photos = listing.photos ?? []
  const qty = listingQuantity(listing)
  const sold = isSoldOut(listing)
  const variants = listingVariants(listing)
  const selectedVariant = variants.find((v) => v.id === selectedVariantId) ?? variants.find((v) => v.stock > 0) ?? variants[0] ?? null
  const selectedStock = variants.length > 0 ? (selectedVariant?.stock ?? 0) : qty
  const stockBadge = variantStockBadgeLabel(listing.status === 'sold' ? 0 : selectedStock, listing.fulfillment_mode)
  const maxBuyQty = Math.max(0, Math.min(selectedStock, MAX_MARKETPLACE_ORDER_QTY))
  const buySoldOut = listing.status === 'sold' || maxBuyQty <= 0
  const phone = listing.whatsapp_phone
  const hasPhone = isUsablePhone(phone)
  const actor = viewerId ?? listing.seller_user_id

  async function toggleSold() {
    if (!listing || busy) return
    setBusy(true)
    try { await toggleListingSoldLocal(listing.id, actor) } finally { setBusy(false) }
  }

  async function changeQuantity(next: number) {
    if (!listing || busy) return
    setBusy(true)
    try { await setListingQuantityLocal(listing.id, next, actor) } finally { setBusy(false) }
  }

  async function changeVariantStock(variantId: string, next: number) {
    if (!listing || busy) return
    setBusy(true)
    try { await setListingVariantStockLocal(listing.id, variantId, next, actor) } finally { setBusy(false) }
  }

  async function toggleVariantSoldOut(variantId: string) {
    if (!listing || busy) return
    setBusy(true)
    try { await toggleListingVariantSoldOutLocal(listing.id, variantId, actor) } finally { setBusy(false) }
  }

  async function handleBuy() {
    if (!listing || buyBusy || buySoldOut) return
    setBuyBusy(true)
    setBuyNotice(null)
    try {
      const res = await startMarketplaceOrderCheckout(session?.access_token ?? null, {
        items: [{
          itemId: listing.id,
          variantId: variants.length > 0 ? (selectedVariant?.id ?? null) : null,
          qty: Math.min(Math.max(1, buyQty), Math.max(1, maxBuyQty)),
        }],
      })
      if (res.ok && res.authorizationUrl) {
        window.location.assign(res.authorizationUrl)
        return
      }
      setBuyNotice(res.error ?? 'Could not start Paystack checkout.')
    } catch (ex) {
      setBuyNotice(ex instanceof Error ? ex.message : 'Could not start checkout.')
    } finally {
      setBuyBusy(false)
    }
  }

  function handleAddToCart() {
    if (!listing || buySoldOut || !onAddToCart) return
    setCartNotice(null)
    const qtyToAdd = Math.min(Math.max(1, buyQty), Math.max(1, maxBuyQty))
    const err = onAddToCart({
      listing,
      variantId: variants.length > 0 ? (selectedVariant?.id ?? null) : null,
      variantLabel: variants.length > 0 ? (selectedVariant?.label ?? null) : null,
      qty: qtyToAdd,
    })
    if (err) setCartNotice(err)
    else setCartNotice('Added to cart — add more items or check out from your cart.')
  }

  async function remove() {
    if (!listing || busy) return
    setBusy(true)
    try {
      await deleteListingLocal(listing.id, actor)
      onClose()
    } finally { setBusy(false) }
  }

  return (
    <SheetModal
      open
      onClose={onClose}
      ariaLabel={listing.title}
      rootTestId="marketplace-detail-root"
      backdropLabel="Close listing"
      testId="marketplace-detail"
      containerClassName="flex items-end justify-center"
      panelClassName="max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-t-3xl border border-b-0 border-[var(--card-line)] bg-bg px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-3 shadow-[0_-12px_32px_rgba(0,0,0,0.22)]"
    >
        <div aria-hidden className="mx-auto mb-2.5 h-1.5 w-10 rounded-full bg-line" />
        <div className="mb-2.5 flex items-center justify-between gap-3">
          <BackButton onClick={onClose} label="Marketplace" aria-label="Back to marketplace" data-testid="marketplace-detail-back" />
          {sold && <span className="rounded-full bg-fg px-2.5 py-1 text-[11px] font-black uppercase tracking-wide text-bg" data-testid="detail-sold-badge">Sold</span>}
        </div>

        <div className="relative aspect-square w-full overflow-hidden rounded-2xl border border-[var(--card-line)] bg-surface-2" data-testid="detail-photo">
          {photos.length > 0
            ? <img src={photos[Math.min(photoIdx, photos.length - 1)]} alt={listing.title} className={'h-full w-full object-cover ' + (sold ? 'opacity-70' : '')} />
            : <CategoryPlaceholder category={listing.category} group={listing.group} large />}
          {sold && (
            <span className="absolute left-3 top-3 rounded-full bg-black/80 px-3 py-1 text-xs font-black uppercase tracking-wider text-white">Sold</span>
          )}
        </div>
        {photos.length > 1 && (
          <div className="no-scrollbar mt-2 flex gap-2 overflow-x-auto" data-testid="detail-thumbs">
            {photos.map((src, i) => (
              <button key={i} type="button" aria-label={'Show photo ' + (i + 1)} aria-pressed={i === photoIdx} onClick={() => setPhotoIdx(i)}
                className={'h-16 w-16 shrink-0 overflow-hidden rounded-xl border-2 ' + (i === photoIdx ? 'border-brand' : 'border-transparent')}>
                <img src={src} alt="" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        )}

        <div className="card mt-3 space-y-2.5 !p-4">
          <div>
            <p className="text-xl font-bold tracking-tight" data-testid="detail-price">{formatPriceNgn(listing.price_ngn)}</p>
            <h2 className="mt-0.5 break-words text-base font-semibold leading-snug" data-testid="detail-title">{listing.title}</h2>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <span className={pill + ' bg-brand-soft text-brand'}>{groupLabel(listing.group)}</span>
            <span className={pill + ' bg-surface-2 text-fg'}>{listing.category}</span>
            <span className={pill + ' bg-surface-2 text-fg'}>{conditionLabel(listing.condition)}</span>
            <span className={pill + ' ' + (sold ? 'bg-fg text-bg' : 'bg-brand-soft text-brand')} data-testid="detail-stock">{stockLabel(listing)}</span>
          </div>
          <p className="flex items-center gap-1.5 text-xs text-muted"><PinIcon /><span className="min-w-0 break-words">{listing.location}</span></p>
          <div className="flex items-center gap-2.5 border-t border-line pt-2.5">
            <PlayerAvatar name={listing.seller_name ?? 'Seller'} avatarUrl={listing.seller_avatar_url} size="md" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-bold">{listing.seller_name ?? 'goodStat player'}{isOwner ? ' (you)' : ''}</p>
              <p className="text-[11px] text-muted">Posted {timeAgo(listing.created_at)}</p>
            </div>
          </div>
          {listing.description && (
            <p className="whitespace-pre-wrap break-words text-xs leading-relaxed" data-testid="detail-description">{listing.description}</p>
          )}
        </div>

        {!isOwner && (
          <div className="card mt-3 space-y-3 !p-4" data-testid="marketplace-buy-card">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-extrabold text-fg">
                {variants.length > 0 ? 'Choose size / variant' : 'Pickup order'}
              </p>
              <span
                data-testid="variant-status-badge"
                className={
                  pill + ' ' +
                  (stockBadge === 'Sold out'
                    ? 'bg-fg text-bg'
                    : stockBadge === 'Pre-order'
                      ? 'bg-warn/15 text-warn'
                      : 'bg-ok/15 text-ok')
                }
              >
                {stockBadge}
              </span>
            </div>
            {variants.length > 0 && (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Size or variant" data-testid="variant-chips">
                {variants.map((v) => {
                  const active = selectedVariant?.id === v.id
                  return (
                    <button
                      key={v.id}
                      type="button"
                      data-testid={'variant-chip-' + v.id}
                      aria-pressed={active}
                      disabled={v.stock <= 0}
                      onClick={() => { setSelectedVariantId(v.id); setBuyQty(1); setBuyNotice(null) }}
                      className={
                        'min-h-10 rounded-full border px-3 text-xs font-bold transition-colors disabled:opacity-45 ' +
                        (active ? 'chip-filter-active border-brand text-brand' : 'border-line bg-surface-2 text-fg') +
                        (v.stock <= 0 ? ' line-through' : '')
                      }
                    >
                      {v.label}{v.stock <= 0 ? ' · Sold out' : ''}
                    </button>
                  )
                })}
              </div>
            )}
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-1.5" data-testid="marketplace-buy-stepper">
                <button
                  type="button"
                  aria-label="Decrease order quantity"
                  data-testid="buy-qty-minus"
                  disabled={buyBusy || buyQty <= 1}
                  onClick={() => setBuyQty((q) => Math.max(1, q - 1))}
                  className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-surface text-base font-black text-fg disabled:opacity-40"
                >
                  −
                </button>
                <span data-testid="buy-qty-value" className="w-7 text-center text-base font-black tabular-nums text-fg">{buyQty}</span>
                <button
                  type="button"
                  aria-label="Increase order quantity"
                  data-testid="buy-qty-plus"
                  disabled={buyBusy || buyQty >= Math.max(1, maxBuyQty)}
                  onClick={() => setBuyQty((q) => Math.min(Math.max(1, maxBuyQty), q + 1))}
                  className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-surface text-base font-black text-fg disabled:opacity-40"
                >
                  +
                </button>
              </div>
              <p className="text-sm font-black tabular-nums text-fg" data-testid="buy-total">
                {formatPriceNgn(listing.price_ngn * buyQty)}
              </p>
            </div>
            <button
              type="button"
              data-testid="marketplace-buy-btn"
              disabled={buyBusy || buySoldOut}
              onClick={() => void handleBuy()}
              className="btn-brand min-h-11 w-full text-sm font-black"
            >
              {buyBusy
                ? 'Opening Paystack…'
                : buySoldOut
                  ? 'Sold out'
                  : (listing.fulfillment_mode === 'preorder' ? 'Pre-order · ' : 'Buy now · ') + formatPriceNgn(listing.price_ngn * buyQty)}
            </button>
            {onAddToCart && (
              <button
                type="button"
                data-testid="marketplace-add-to-cart-btn"
                disabled={buyBusy || buySoldOut}
                onClick={handleAddToCart}
                className="btn-secondary min-h-11 w-full text-sm font-black"
              >
                Add to cart
              </button>
            )}
            {cartNotice && <p role="status" data-testid="marketplace-cart-notice" className="text-xs font-semibold text-muted">{cartNotice}</p>}
            {buyNotice && <p role="alert" className="text-xs font-semibold text-danger">{buyNotice}</p>}
          </div>
        )}

        {hasPhone && (
          <div className="mt-3 grid grid-cols-[1.4fr_1fr] gap-2" data-testid="detail-contact">
            {hasPhone ? (
              <>
                <a href={buildWhatsAppUrl(phone!, listing.title, listing.price_ngn, qty)} target="_blank" rel="noopener noreferrer"
                  data-testid="whatsapp-seller"
                  className="flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-[#25D366] px-3 text-sm font-black text-[#062b14] shadow-sm">
                  <WhatsAppIcon /><span className="truncate">WhatsApp Seller</span>
                </a>
                <a href={buildTelUrl(phone!)} data-testid="call-seller"
                  className="btn flex min-h-11 items-center justify-center gap-2 px-3 py-2 text-sm">
                  <PhoneIcon /><span>Call</span>
                </a>
              </>
            ) : (
              <p className="col-span-2 rounded-2xl border border-line bg-surface px-4 py-3 text-sm text-muted">The seller did not add a contact number.</p>
            )}
          </div>
        )}
        {sold && hasPhone && (
          <p className="mt-2 text-center text-[11px] text-muted">This item is marked sold. Message the seller to check.</p>
        )}

        {isOwner && (
          <div className="mt-3" data-testid="detail-owner-controls">
            <button
              type="button"
              aria-expanded={manageOpen}
              aria-controls="marketplace-manage-panel"
              onClick={() => { setManageOpen((v) => !v); setConfirmDelete(false) }}
              data-testid="detail-manage-toggle"
              className="flex min-h-11 w-full items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 text-xs font-bold"
            >
              <span>Manage listing{sold ? ' · Sold' : ''}</span>
              <svg className={'h-4 w-4 shrink-0 text-muted transition-transform ' + (manageOpen ? 'rotate-180' : '')} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
            {manageOpen && (
              <div id="marketplace-manage-panel" className="card mt-2 space-y-2.5 !rounded-2xl !p-3.5" data-testid="detail-manage-panel">
                {hasPhone && (
                  <p className="text-[11px] text-muted">Buyers reach you on WhatsApp or by phone at {phone}.</p>
                )}
                {variants.length > 0 && (
                  <div className="space-y-2" data-testid="detail-variant-controls">
                    <p className="text-[11px] font-bold text-muted">Variant stock (game day)</p>
                    {variants.map((v) => (
                      <div key={v.id} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2" data-testid={'owner-variant-row-' + v.id}>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-fg">{v.label}</p>
                          <p className="text-[10px] text-muted">{v.stock > 0 ? v.stock + ' in stock' : 'Sold out'}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button type="button" aria-label={'Decrease ' + v.label + ' stock'} disabled={busy || v.stock <= 0} onClick={() => void changeVariantStock(v.id, v.stock - 1)}
                            className="flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-base font-black disabled:opacity-40">−</button>
                          <span className="w-7 text-center text-sm font-bold tabular-nums text-fg">{v.stock}</span>
                          <button type="button" aria-label={'Increase ' + v.label + ' stock'} disabled={busy} onClick={() => void changeVariantStock(v.id, v.stock + 1)}
                            className="flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-base font-black disabled:opacity-40">+</button>
                          <button type="button" data-testid={'owner-variant-toggle-' + v.id} disabled={busy} onClick={() => void toggleVariantSoldOut(v.id)}
                            className="ml-1 min-h-9 rounded-full border border-line bg-surface px-2 text-[10px] font-bold text-fg">
                            {v.stock > 0 ? 'Sold out' : 'Restock'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {variants.length === 0 && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3 py-2" data-testid="detail-quantity-editor">
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold text-muted">Quantity left</p>
                    <p className="text-[10px] text-muted">0 marks it sold out</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button type="button" aria-label="Decrease quantity" disabled={busy || qty <= 0} onClick={() => void changeQuantity(qty - 1)}
                      className="flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-base font-black disabled:opacity-40">−</button>
                    <input
                      aria-label="Quantity left"
                      inputMode="numeric"
                      key={qty}
                      defaultValue={qty}
                      onBlur={(e) => {
                        const v = e.target.value.replace(/[^\d]/g, '')
                        const n = v === '' ? qty : Number(v)
                        if (n !== qty) void changeQuantity(n)
                        else e.target.value = String(qty)
                      }}
                      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                      className="h-9 w-14 rounded-lg border border-line bg-surface-2 text-center text-sm font-bold text-fg"
                    />
                    <button type="button" aria-label="Increase quantity" disabled={busy} onClick={() => void changeQuantity(qty + 1)}
                      className="flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-base font-black disabled:opacity-40">+</button>
                  </div>
                </div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" className="btn min-h-10 px-3 py-2 text-xs" disabled={busy} onClick={() => void toggleSold()}>
                    {sold ? 'Mark Available' : 'Mark as Sold'}
                  </button>
                  <button type="button" className="btn-ghost min-h-10 px-3 py-2 text-xs font-bold" disabled={busy} onClick={() => onEdit(listing)}>Edit</button>
                </div>
                {!confirmDelete ? (
                  <button type="button" className="min-h-10 w-full rounded-xl border border-line px-3 text-xs font-bold text-danger" onClick={() => setConfirmDelete(true)}>Delete listing</button>
                ) : (
                  <div className="rounded-xl border border-line bg-surface-2 p-3" data-testid="detail-delete-confirm">
                    <p className="text-xs font-semibold">Delete this listing? This cannot be undone.</p>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <button type="button" className="btn-ghost min-h-10 px-3 py-2 text-xs" onClick={() => setConfirmDelete(false)}>Keep</button>
                      <button type="button" className="min-h-10 rounded-xl bg-danger px-3 text-xs font-black text-white" disabled={busy} onClick={() => void remove()}>Delete</button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
    </SheetModal>
  )
}