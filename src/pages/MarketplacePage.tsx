import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getLocalUserId, getMeta, type LocalMarketplaceListing } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { MarketplacePostModal, type MarketplaceSeller } from '../components/MarketplacePostModal'
import { MarketplaceDetailSheet } from '../components/MarketplaceDetailSheet'
import { CategoryPlaceholder } from '../components/MarketplacePlaceholder'
import {
  MARKETPLACE_CATEGORIES, conditionLabel, filterListings, formatPriceNgn,
  type MarketplaceGroup, type MarketplaceSort,
} from '../lib/marketplace'

const SearchIcon = () => (
  <svg className="h-5 w-5 shrink-0 text-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
    <circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" />
  </svg>
)
const PinIcon = () => (
  <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.4" />
  </svg>
)
const BagIcon = () => (
  <svg className="h-9 w-9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M5 8h14l-1 11.2a1.5 1.5 0 0 1-1.5 1.3h-9A1.5 1.5 0 0 1 6 19.2z" /><path d="M9 10V6.5a3 3 0 0 1 6 0V10" />
  </svg>
)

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
      <div className="relative aspect-square w-full overflow-hidden bg-surface-2">
        {photo
          ? <img src={photo} alt="" loading="lazy" className={'h-full w-full object-cover ' + (sold ? 'opacity-60' : '')} />
          : <CategoryPlaceholder category={listing.category} group={listing.group} />}
        {sold && (
          <span className="absolute left-2 top-2 rounded-full bg-black/80 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-white" data-testid="card-sold">Sold</span>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1 px-3 pb-3 pt-2.5">
        <p className="truncate text-base font-black tracking-tight">{formatPriceNgn(listing.price_ngn)}</p>
        <p className="line-clamp-2 min-h-[2.4em] break-words text-[13px] font-semibold leading-[1.2]">{listing.title}</p>
        <div className="mt-0.5 flex min-w-0">
          <span className="inline-flex max-w-full truncate rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-bold text-brand">{conditionLabel(listing.condition)}</span>
        </div>
        <p className="flex min-w-0 items-center gap-1 text-[11px] text-muted"><PinIcon /><span className="truncate">{listing.location}</span></p>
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

  const filtersActive = Boolean(search.trim() || category || group !== 'all' || hideSold)

  function openPost() { setEditing(null); setPostOpen(true) }

  const segBtn = (value: 'all' | MarketplaceGroup, label: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={group === value}
      onClick={() => { setGroup(value); setCategory(null) }}
      className={'min-h-10 flex-1 rounded-full px-3 text-sm font-bold transition-colors ' + (group === value ? 'bg-brand text-white shadow-sm' : 'text-fg/80')}
    >
      {label}
    </button>
  )

  return (
    <section className="space-y-4" data-testid="marketplace-page">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="page-title">Marketplace</h1>
          <p className="mt-1 text-sm text-muted">Basketball gear & gym equipment</p>
        </div>
        <button type="button" onClick={openPost} data-testid="marketplace-sell"
          className="btn flex min-h-11 shrink-0 items-center gap-1 rounded-full px-4 text-sm">
          <span aria-hidden className="text-lg leading-none">+</span> Sell
        </button>
      </div>

      <label className="flex min-h-12 items-center gap-2 rounded-2xl border border-line bg-surface px-3.5 shadow-sm focus-within:outline-2 focus-within:outline-brand">
        <SearchIcon />
        <input
          type="search"
          aria-label="Search marketplace"
          placeholder="Search shoes, balls, dumbbells, location..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="min-w-0 flex-1 bg-transparent py-3 text-[15px] outline-none placeholder:text-[12.5px] placeholder:text-muted"
        />
      </label>

      <div className="flex rounded-full border border-line bg-surface p-1" role="radiogroup" aria-label="Marketplace group" data-testid="marketplace-groups">
        {segBtn('all', 'All')}
        {segBtn('basketball', 'Basketball')}
        {segBtn('gym', 'Gym')}
      </div>

      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5" role="group" aria-label="Categories" data-testid="marketplace-categories">
        <button type="button" aria-pressed={category === null} onClick={() => setCategory(null)}
          className={'min-h-9 shrink-0 whitespace-nowrap rounded-full border px-3.5 text-xs font-bold ' + (category === null ? 'border-fg bg-fg text-bg' : 'border-line bg-surface')}>
          All categories
        </button>
        {chips.map((c) => (
          <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(category === c ? null : c)}
            className={'min-h-9 shrink-0 whitespace-nowrap rounded-full border px-3.5 text-xs font-bold ' + (category === c ? 'border-fg bg-fg text-bg' : 'border-line bg-surface')}>
            {c}
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 truncate text-xs font-semibold text-muted" data-testid="marketplace-count">
          {visible.length} {visible.length === 1 ? 'item' : 'items'}
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" role="switch" aria-checked={hideSold} onClick={() => setHideSold((v) => !v)}
            className={'min-h-9 rounded-full border px-3 text-xs font-bold ' + (hideSold ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-surface')}>
            Hide sold
          </button>
          <select aria-label="Sort listings" value={sort} onChange={(e) => setSort(e.target.value as MarketplaceSort)}
            className="min-h-9 max-w-[9.5rem] rounded-full border border-line bg-surface px-2.5 text-xs font-bold text-fg">
            <option value="newest">Newest</option>
            <option value="price_asc">Price: Low–High</option>
            <option value="price_desc">Price: High–Low</option>
          </select>
        </div>
      </div>

      {live.length === 0 ? (
        <div className="card flex flex-col items-center px-6 py-10 text-center" data-testid="marketplace-empty">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-brand-soft text-brand"><BagIcon /></span>
          <h2 className="mt-4 text-lg font-black tracking-tight">No listings yet</h2>
          <p className="mt-1.5 max-w-xs text-sm leading-relaxed text-muted">
            Sell basketball gear and gym equipment to players near your court. Buyers reach you on WhatsApp or by phone.
          </p>
          <button type="button" onClick={openPost} className="btn-brand mt-5 min-h-12 rounded-full px-6 text-sm" data-testid="marketplace-empty-cta">
            + Post your first item
          </button>
        </div>
      ) : visible.length === 0 ? (
        <div className="card px-6 py-8 text-center" data-testid="marketplace-no-results">
          <p className="text-base font-bold">No items match</p>
          <p className="mt-1 text-sm text-muted">Try another search, group or category.</p>
          {filtersActive && (
            <button type="button" className="btn-ghost mt-4 min-h-11 px-4 text-sm"
              onClick={() => { setSearch(''); setCategory(null); setGroup('all'); setHideSold(false) }}>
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
