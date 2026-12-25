import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  CONDITIONS, MARKETPLACE_CATEGORIES, MAX_LISTING_PHOTOS, LISTING_DESCRIPTION_MAX, LISTING_TITLE_MAX, LISTING_LOCATION_MAX,
  BULK_QUANTITY_CHIPS, MAX_LISTING_QUANTITY, compressListingPhoto, groupForCategory, isUsablePhone, listingQuantity, parsePriceInput,
  type MarketplaceCondition, type MarketplaceGroup,
} from '../lib/marketplace'
import { createListingLocal, updateListingLocal, type LocalMarketplaceListing } from '../db/dexie'

export interface MarketplaceSeller {
  id: string
  name: string | null
  avatarUrl: string | null
}

/** Post / edit a marketplace listing (basketball gear & gym equipment only). Writes to Dexie first. */
export function MarketplacePostModal({
  open, seller, listing, onClose, onSaved,
}: {
  open: boolean
  seller: MarketplaceSeller | null
  /** When set, the form edits this listing instead of creating a new one. */
  listing?: LocalMarketplaceListing | null
  onClose: () => void
  onSaved?: (listing: LocalMarketplaceListing) => void
}) {
  const editing = Boolean(listing)
  const [title, setTitle] = useState('')
  const [price, setPrice] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [group, setGroup] = useState<MarketplaceGroup>('basketball')
  const [category, setCategory] = useState('')
  const [condition, setCondition] = useState<MarketplaceCondition>('good')
  const [location, setLocation] = useState('')
  const [phone, setPhone] = useState('')
  const [description, setDescription] = useState('')
  const [photos, setPhotos] = useState<string[]>([])
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setTitle(listing?.title ?? '')
    setPrice(listing ? String(listing.price_ngn) : '')
    setQuantity(listing ? String(listingQuantity(listing)) : '1')
    setGroup(listing?.group ?? 'basketball')
    setCategory(listing?.category ?? '')
    setCondition(listing?.condition ?? 'good')
    setLocation(listing?.location ?? '')
    setPhone(listing?.whatsapp_phone ?? '')
    setDescription(listing?.description ?? '')
    setPhotos(listing?.photos ?? [])
    setErrors({})
    setBusy(false)
    // Optional details stay tucked away unless this listing already has a description.
    setMoreOpen(Boolean(listing?.description?.trim()))
  }, [open, listing])

  if (!open) return null

  async function onPickPhotos(files: FileList | null) {
    if (!files || files.length === 0) return
    const room = MAX_LISTING_PHOTOS - photos.length
    const picked = Array.from(files).filter((f) => f.type.startsWith('image/')).slice(0, Math.max(0, room))
    if (picked.length === 0) return
    setPhotoBusy(true)
    try {
      const compressed = await Promise.all(picked.map((f) => compressListingPhoto(f)))
      setPhotos((prev) => [...prev, ...compressed].slice(0, MAX_LISTING_PHOTOS))
    } finally {
      setPhotoBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  function validate() {
    const e: Record<string, string> = {}
    if (!title.trim()) e.title = 'Add a title for your item.'
    const p = parsePriceInput(price)
    if (!Number.isFinite(p) || p <= 0) e.price = 'Enter a price above ₦0.'
    const q = Number(quantity)
    if (!quantity.trim() || !Number.isInteger(q) || q < 0 || q > MAX_LISTING_QUANTITY) e.quantity = 'Enter a whole-number quantity.'
    else if (!editing && q < 1) e.quantity = 'Quantity must be at least 1.'
    if (!category || groupForCategory(category) !== group) e.category = 'Pick a category.'
    if (!location.trim()) e.location = 'Add a location or court.'
    if (!phone.trim()) e.phone = 'Add a WhatsApp / phone number.'
    else if (!isUsablePhone(phone)) e.phone = 'Enter a valid phone number, e.g. 0803 123 4567.'
    setErrors(e)
    return Object.keys(e).length === 0
  }

  async function submit(ev: FormEvent) {
    ev.preventDefault()
    if (busy || !seller) return
    if (!validate()) return
    setBusy(true)
    try {
      const fields = {
        title, price_ngn: parsePriceInput(price), quantity: Number(quantity), category, group, condition, location,
        whatsapp_phone: phone, description, photos,
        seller_name: seller.name, seller_avatar_url: seller.avatarUrl,
      }
      const saved = listing
        ? await updateListingLocal(listing.id, fields, seller.id)
        : await createListingLocal({ ...fields, seller_user_id: seller.id })
      if (saved) onSaved?.(saved)
      onClose()
    } catch (err) {
      setErrors({ form: err instanceof Error ? err.message : 'Could not save this listing.' })
    } finally {
      setBusy(false)
    }
  }

  const err = (k: string) => errors[k] ? <p className="mt-1 text-[11px] font-semibold text-live" role="alert">{errors[k]}</p> : null
  const label = 'block text-[11px] font-bold text-muted'
  const field = 'input !mt-1 !min-h-10 !rounded-xl !px-3 !py-2 !text-sm'

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center" onClick={onClose} data-testid="marketplace-post-backdrop">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={editing ? 'Edit listing' : 'Post an item'}
        data-testid="marketplace-post-modal"
        className="sheet-panel max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-line bg-bg px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-bold tracking-tight">{editing ? 'Edit listing' : 'Sell an item'}</h2>
            <p className="mt-0.5 text-[11px] text-muted">Basketball gear & gym equipment only</p>
          </div>
          <button type="button" aria-label="Close listing form" onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-base font-black">×</button>
        </div>

        <form onSubmit={(e) => void submit(e)} className="mt-3 space-y-3" noValidate aria-label={editing ? 'Edit listing form' : 'New listing form'}>
          <div>
            <span className={label}>Photos <span className="font-semibold">({photos.length}/{MAX_LISTING_PHOTOS})</span></span>
            <div className="mt-1 grid grid-cols-4 gap-2" data-testid="listing-photos">
              {photos.map((src, i) => (
                <div key={i} className="relative aspect-square overflow-hidden rounded-xl border border-line bg-surface-2">
                  <img src={src} alt={'Photo ' + (i + 1)} className="h-full w-full object-cover" />
                  <button type="button" aria-label={'Remove photo ' + (i + 1)} onClick={() => setPhotos((prev) => prev.filter((_, j) => j !== i))}
                    className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-sm font-black text-white">×</button>
                </div>
              ))}
              {photos.length < MAX_LISTING_PHOTOS && (
                <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border border-dashed border-line bg-surface text-brand">
                  <span aria-hidden className="text-xl font-black leading-none">+</span>
                  <span className="text-[10px] font-bold">{photoBusy ? 'Adding…' : 'Add photo'}</span>
                  <input ref={fileRef} type="file" accept="image/*" multiple className="sr-only" aria-label="Add photos"
                    onChange={(e) => void onPickPhotos(e.target.files)} />
                </label>
              )}
            </div>
          </div>

          <div>
            <label className={label} htmlFor="mk-title">Title</label>
            <input id="mk-title" className={field} maxLength={LISTING_TITLE_MAX} placeholder="e.g. Nike LeBron 20, size 44" value={title}
              onChange={(e) => setTitle(e.target.value)} aria-invalid={Boolean(errors.title)} />
            {err('title')}
          </div>

          <div>
            <div className="grid grid-cols-[1.5fr_1fr] gap-2.5">
              <div className="min-w-0">
                <label className={label} htmlFor="mk-price">Price (₦)</label>
                <input id="mk-price" className={field} inputMode="numeric" placeholder="e.g. 45,000" value={price}
                  onChange={(e) => setPrice(e.target.value)} aria-invalid={Boolean(errors.price)} />
              </div>
              <div className="min-w-0">
                <label className={label} htmlFor="mk-qty">Quantity</label>
                <input id="mk-qty" className={field} inputMode="numeric" placeholder="1" value={quantity}
                  onChange={(e) => setQuantity(e.target.value.replace(/[^\d]/g, ''))} aria-invalid={Boolean(errors.quantity)} />
              </div>
            </div>
            {err('price')}
            {err('quantity')}
            <div className="no-scrollbar mt-1.5 flex items-center gap-1.5 overflow-x-auto" role="group" aria-label="Quick quantity" data-testid="quantity-chips">
              {BULK_QUANTITY_CHIPS.map((q) => (
                <button key={q} type="button" aria-pressed={Number(quantity) === q} onClick={() => setQuantity(String(q))}
                  className={'min-h-7 shrink-0 rounded-full border px-2.5 text-[11px] font-bold ' + (Number(quantity) === q ? 'border-fg bg-fg text-bg' : 'border-line bg-surface')}>
                  {q}
                </button>
              ))}
            </div>
            <p className="mt-1 text-[10px] text-muted">1 for a single item, or enter bulk qty (e.g. 20, 100, 200)</p>
          </div>

          <div>
            <span className={label}>Group</span>
            <div className="mt-1 grid grid-cols-2 gap-2" role="radiogroup" aria-label="Listing group">
              {(['basketball', 'gym'] as const).map((g) => (
                <button key={g} type="button" role="radio" aria-checked={group === g}
                  onClick={() => { if (g !== group) { setGroup(g); setCategory('') } }}
                  className={'min-h-10 rounded-xl border px-3 text-xs font-bold ' + (group === g ? 'border-brand bg-brand text-white' : 'border-line bg-surface')}>
                  {g === 'gym' ? 'Gym' : 'Basketball'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className={label}>Category</span>
            <div className="mt-1 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Listing category">
              {MARKETPLACE_CATEGORIES[group].map((c) => (
                <button key={c} type="button" role="radio" aria-checked={category === c} onClick={() => setCategory(c)}
                  className={'min-h-8 rounded-full border px-3 text-[11px] font-bold ' + (category === c ? 'border-fg bg-fg text-bg' : 'border-line bg-surface')}>
                  {c}
                </button>
              ))}
            </div>
            {err('category')}
          </div>

          <div>
            <label className={label} htmlFor="mk-location">Location / Court</label>
            <input id="mk-location" className={field} maxLength={LISTING_LOCATION_MAX} placeholder="e.g. Rowe Park, Yaba" value={location}
              onChange={(e) => setLocation(e.target.value)} aria-invalid={Boolean(errors.location)} />
            {err('location')}
          </div>

          <div>
            <label className={label} htmlFor="mk-phone">WhatsApp / Phone number</label>
            <input id="mk-phone" className={field} type="tel" inputMode="tel" placeholder="e.g. 0803 123 4567" value={phone}
              onChange={(e) => setPhone(e.target.value)} aria-invalid={Boolean(errors.phone)} />
            {err('phone')}
          </div>

          <div>
            <button
              type="button"
              aria-expanded={moreOpen}
              aria-controls="mk-more-details"
              onClick={() => setMoreOpen((v) => !v)}
              data-testid="marketplace-more-toggle"
              className="flex min-h-10 w-full items-center justify-between gap-3 rounded-xl border border-dashed border-line bg-surface px-3 text-xs font-bold text-brand"
            >
              <span>{moreOpen ? 'Condition & description' : '+ Add condition & description'}</span>
              <svg className={'h-4 w-4 shrink-0 transition-transform ' + (moreOpen ? 'rotate-180' : '')} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
            {moreOpen && (
              <div id="mk-more-details" className="mt-2 space-y-3 rounded-xl border border-line bg-surface/60 p-3" data-testid="marketplace-more-panel">
                <div>
              <span className={label}>Condition</span>
              <div className="mt-1 grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Item condition">
                {CONDITIONS.map((c) => (
                  <button key={c.value} type="button" role="radio" aria-checked={condition === c.value} onClick={() => setCondition(c.value)}
                    className={'min-h-8 rounded-xl border px-1 text-[11px] font-bold ' + (condition === c.value ? 'border-fg bg-fg text-bg' : 'border-line bg-surface')}>
                    {c.label}
                  </button>
                ))}
              </div>
          </div>

                <div>
              <label className={label} htmlFor="mk-desc">Description <span className="font-semibold">(optional)</span></label>
              <textarea id="mk-desc" className={field + ' min-h-20 resize-y'} maxLength={LISTING_DESCRIPTION_MAX} placeholder="Size, brand, how long you've used it…"
                value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>

              </div>
            )}
          </div>

          {errors.form && <p className="text-sm font-semibold text-live" role="alert">{errors.form}</p>}

          <div className="flex gap-2.5 pt-1">
            <button type="button" className="btn-ghost min-h-11 shrink-0 px-4 py-2 text-sm font-bold" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn min-h-11 min-w-0 flex-1 py-2 text-sm" disabled={busy || photoBusy}>
              {busy ? 'Saving…' : editing ? 'Save changes' : 'Post item'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
