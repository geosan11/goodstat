import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getLocalUserId, getMeta, type LocalMarketplaceListing } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { MarketplacePostModal, type MarketplaceSeller } from '../components/MarketplacePostModal'
import { MarketplaceDetailSheet } from '../components/MarketplaceDetailSheet'
import { CategoryPlaceholder } from '../components/MarketplacePlaceholder'
import {
  MARKETPLACE_CATEGORIES, filterListings, formatPriceNgn, listingQuantity,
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
  const sold = listing.status === 'sold'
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
export function MarketplacePage() {
  const { user } = useAuth()
  const [uid, setUid] = useState<string | null>(null)
  const [localId, setLocalId] = useState<string | null>(null)
  useEffect(() => {
    void getLocalUserId(user?.id ?? null).then(setUid)
    void getMeta('local_user_id').then(setLocalId)
  }, [user?.id])
  const profile = useLiveQuery(() => (uid ? db.profiles.get(uid) : undefined), [uid])
  const listings = useLiveQuery(() => db.marketplace_listings.orderBy('created_at').reverse().toArray(), [], [] as LocalMarketplaceListing[])

  const [search, setSearch] = useState('')
  const [group, setGroup] = useState<'all' | MarketplaceGroup>('all')
  const [category, setCategory] = useState<string | null>(null)
  const [sort, setSort] = useState<MarketplaceSort>('newest')
  const [hideSold, setHideSold] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [postOpen, setPostOpen] = useState(false)
  const [editing, setEditing] = useState<LocalMarketplaceListing | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const live = useMemo(() => listings.filter((l) => !l.deleted_at), [listings])
  const visible = useMemo(
    () => filterListings(live, { group, category, search, sort, hideSold }),
    [live, group, category, search, sort, hideSold],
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
  const filtersActive = Boolean(search.trim() || category || group !== 'all' || hideSold)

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
              onClick={() => { setSearch(''); setCategory(null); setGroup('all'); setHideSold(false); setSort('newest') }}>
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" data-testid="marketplace-grid">
          {visible.map((l) => <ListingCard key={l.id} listing={l} onOpen={() => setSelectedId(l.id)} />)}
        </div>
      )}

      <MarketplaceDetailSheet
        listing={selected}
        viewerId={uid}
        isOwner={selected ? isOwner(selected) : false}
        onClose={() => setSelectedId(null)}
        onEdit={(l) => { setSelectedId(null); setEditing(l); setPostOpen(true) }}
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
