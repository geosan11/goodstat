import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import Dexie from 'dexie'
import { AuthProvider } from '../auth/AuthProvider'
import { Layout } from '../components/Layout'
import { MarketplacePage } from './MarketplacePage'
import { createListingLocal, db, GoodstatDB } from '../db/dexie'
import { pushQueue, pullIncremental, type Remote } from '../lib/sync'

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  localStorage.clear()
})
afterEach(() => cleanup())

function renderMarket() {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/marketplace']}>
        <Routes>
          <Route element={<Layout />}>
            <Route path="marketplace" element={<MarketplacePage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  )
}

/** Progressive disclosure: category chips, sort and Hide sold live inside the Filters panel. */
async function openFilters() {
  if (!screen.queryByTestId('marketplace-filters-panel')) {
    await userEvent.click(screen.getByTestId('marketplace-filters-toggle'))
  }
  return screen.findByTestId('marketplace-filters-panel')
}

/** Progressive disclosure: owner controls live inside the Manage listing toggle. */
async function openManage(detail: HTMLElement) {
  if (!within(detail).queryByTestId('detail-manage-panel')) {
    await userEvent.click(within(detail).getByTestId('detail-manage-toggle'))
  }
  return within(detail).findByTestId('detail-manage-panel')
}

async function postItem(fields: { title: string; price: string; category: string; location: string; phone: string; group?: 'Gym' }) {
  await userEvent.click(screen.getByTestId('marketplace-sell'))
  const modal = await screen.findByTestId('marketplace-post-modal')
  if (fields.group) await userEvent.click(within(modal).getByRole('radio', { name: fields.group }))
  await userEvent.type(within(modal).getByLabelText('Title'), fields.title)
  await userEvent.type(within(modal).getByLabelText('Price (₦)'), fields.price)
  await userEvent.click(within(modal).getByRole('radio', { name: fields.category }))
  await userEvent.type(within(modal).getByLabelText('Location / Court'), fields.location)
  await userEvent.type(within(modal).getByLabelText('WhatsApp / Phone number'), fields.phone)
  await userEvent.click(within(modal).getByRole('button', { name: 'Post item' }))
  await waitFor(() => expect(screen.queryByTestId('marketplace-post-modal')).not.toBeInTheDocument())
}

describe('Marketplace page', () => {
  it('adds Market to the bottom nav and shows a clean empty state with no invented listings', async () => {
    renderMarket()
    const nav = screen.getByRole('navigation', { name: 'Main' })
    for (const name of ['Feed', 'Games', 'Teams', 'Market', 'Profile']) {
      expect(within(nav).getByRole('link', { name })).toBeInTheDocument()
    }
    expect(within(nav).getByRole('link', { name: 'Market' })).toHaveAttribute('href', '/marketplace')
    expect(screen.getByTestId('fab-new-game')).toBeInTheDocument()
    expect(await screen.findByTestId('marketplace-empty')).toHaveTextContent('+ Post your first item')
    expect(screen.queryAllByTestId('marketplace-card')).toHaveLength(0)
    expect(await db.marketplace_listings.count()).toBe(0)
  })

  it('tucks optional condition & description behind + Add condition & description, and saves them', async () => {
    renderMarket()
    await screen.findByTestId('marketplace-empty')
    await userEvent.click(screen.getByTestId('marketplace-sell'))
    const modal = await screen.findByTestId('marketplace-post-modal')
    expect(within(modal).queryByRole('radiogroup', { name: 'Item condition' })).not.toBeInTheDocument()
    expect(within(modal).queryByLabelText(/Description/)).not.toBeInTheDocument()
    await userEvent.click(within(modal).getByTestId('marketplace-more-toggle'))
    await userEvent.click(within(modal).getByRole('radio', { name: 'Like New' }))
    await userEvent.type(within(modal).getByLabelText(/Description/), 'Barely used')
    await userEvent.type(within(modal).getByLabelText('Title'), 'Hoop net')
    await userEvent.type(within(modal).getByLabelText('Price (₦)'), '5000')
    await userEvent.click(within(modal).getByRole('radio', { name: 'Hoops & Nets' }))
    await userEvent.type(within(modal).getByLabelText('Location / Court'), 'Surulere')
    await userEvent.type(within(modal).getByLabelText('WhatsApp / Phone number'), '0803 123 4567')
    await userEvent.click(within(modal).getByRole('button', { name: 'Post item' }))
    await waitFor(() => expect(screen.queryByTestId('marketplace-post-modal')).not.toBeInTheDocument())
    expect((await db.marketplace_listings.toArray())[0]).toMatchObject({ condition: 'like_new', description: 'Barely used' })

    // Editing a listing that already has a description opens the optional section automatically
    await userEvent.click(await screen.findByRole('button', { name: /^Hoop net/ }))
    const detail = await screen.findByTestId('marketplace-detail')
    await openManage(detail)
    await userEvent.click(within(detail).getByRole('button', { name: 'Edit' }))
    const edit = await screen.findByTestId('marketplace-post-modal')
    expect(within(edit).getByTestId('marketplace-more-toggle')).toHaveAttribute('aria-expanded', 'true')
    expect(within(edit).getByLabelText(/Description/)).toHaveValue('Barely used')
  })

  it('resets drawer filters from the Reset link', async () => {
    await createListingLocal({ seller_user_id: 'x', title: 'Ball', price_ngn: 1000, category: 'Basketballs', condition: 'good', location: 'Yaba', whatsapp_phone: '0803 123 4567' })
    renderMarket()
    await screen.findByTestId('marketplace-card')
    await openFilters()
    await userEvent.click(screen.getByRole('switch', { name: 'Hide sold' }))
    await userEvent.click(within(screen.getByTestId('marketplace-categories')).getByRole('button', { name: 'Basketballs' }))
    expect(screen.getByTestId('marketplace-filters-toggle')).toHaveTextContent('Filters · 2')
    await userEvent.click(screen.getByTestId('marketplace-filters-reset'))
    await waitFor(() => expect(screen.getByTestId('marketplace-filters-toggle')).toHaveTextContent(/^Filters$/))
    expect(screen.getByRole('switch', { name: 'Hide sold' })).toHaveAttribute('aria-checked', 'false')
  })

  it('posts single (qty 1) and bulk (qty 200) listings, shows bulk badges and stock, adjusts quantity, and formats bulk WhatsApp messages', async () => {
    renderMarket()
    await screen.findByTestId('marketplace-empty')

    // Single item: quantity defaults to 1
    await userEvent.click(screen.getByTestId('marketplace-sell'))
    let modal = await screen.findByTestId('marketplace-post-modal')
    expect(within(modal).getByLabelText('Quantity')).toHaveValue('1')
    await userEvent.type(within(modal).getByLabelText('Title'), 'Spalding TF-1000 ball')
    await userEvent.type(within(modal).getByLabelText('Price (₦)'), '45000')
    await userEvent.click(within(modal).getByRole('radio', { name: 'Basketballs' }))
    await userEvent.type(within(modal).getByLabelText('Location / Court'), 'Yaba')
    await userEvent.type(within(modal).getByLabelText('WhatsApp / Phone number'), '0803 123 4567')
    await userEvent.click(within(modal).getByRole('button', { name: 'Post item' }))
    await waitFor(() => expect(screen.queryByTestId('marketplace-post-modal')).not.toBeInTheDocument())

    // Bulk: pick the 200 chip
    await userEvent.click(screen.getByTestId('marketplace-sell'))
    modal = await screen.findByTestId('marketplace-post-modal')
    await userEvent.click(within(within(modal).getByTestId('quantity-chips')).getByRole('button', { name: '200' }))
    expect(within(modal).getByLabelText('Quantity')).toHaveValue('200')
    await userEvent.type(within(modal).getByLabelText('Title'), 'Wristbands bulk pack')
    await userEvent.type(within(modal).getByLabelText('Price (₦)'), '1500')
    await userEvent.click(within(modal).getByRole('radio', { name: 'Bags & Accessories' }))
    await userEvent.type(within(modal).getByLabelText('Location / Court'), 'Surulere')
    await userEvent.type(within(modal).getByLabelText('WhatsApp / Phone number'), '0812 000 1111')
    await userEvent.click(within(modal).getByRole('button', { name: 'Post item' }))
    await waitFor(() => expect(screen.queryByTestId('marketplace-post-modal')).not.toBeInTheDocument())

    const stored = await db.marketplace_listings.toArray()
    expect(stored.find((l) => l.title.startsWith('Spalding'))?.quantity).toBe(1)
    expect(stored.find((l) => l.title.startsWith('Wristbands'))?.quantity).toBe(200)

    // Card badge only on the bulk listing
    const badges = await screen.findAllByTestId('card-bulk')
    expect(badges).toHaveLength(1)
    expect(badges[0]).toHaveTextContent('Bulk · 200')
    expect(screen.getByRole('button', { name: /^Wristbands bulk pack/ })).toContainElement(badges[0]!)

    // Single item detail: 1 available, crisp WhatsApp wording
    await userEvent.click(screen.getByRole('button', { name: /^Spalding TF-1000 ball/ }))
    let detail = await screen.findByTestId('marketplace-detail')
    expect(within(detail).getByTestId('detail-stock')).toHaveTextContent('1 available')
    expect(decodeURIComponent(within(detail).getByTestId('whatsapp-seller').getAttribute('href')!)).toContain('Hi, is Spalding TF-1000 ball (₦45,000) on goodStat Marketplace still available?')
    await userEvent.click(within(detail).getByTestId('marketplace-detail-back'))
    await waitFor(() => expect(screen.queryByTestId('marketplace-detail')).not.toBeInTheDocument())

    // Bulk detail: stock label + qty in WhatsApp message
    await userEvent.click(screen.getByRole('button', { name: /^Wristbands bulk pack/ }))
    detail = await screen.findByTestId('marketplace-detail')
    expect(within(detail).getByTestId('detail-stock')).toHaveTextContent('Bulk · 200 available')
    expect(decodeURIComponent(within(detail).getByTestId('whatsapp-seller').getAttribute('href')!)).toContain('Hi, is the Wristbands bulk pack (₦1,500, qty: 200) on goodStat Marketplace still available?')

    // Owner adjusts remaining quantity with - / + and direct edit
    await openManage(detail)
    const qtyInput = within(detail).getByLabelText('Quantity left')
    expect(qtyInput).toHaveValue('200')
    await userEvent.click(within(detail).getByRole('button', { name: 'Decrease quantity' }))
    await waitFor(() => expect(within(detail).getByLabelText('Quantity left')).toHaveValue('199'))
    await userEvent.click(within(detail).getByRole('button', { name: 'Increase quantity' }))
    await waitFor(() => expect(within(detail).getByLabelText('Quantity left')).toHaveValue('200'))
    const edit = within(detail).getByLabelText('Quantity left')
    await userEvent.clear(edit)
    await userEvent.type(edit, '20')
    await userEvent.tab()
    await waitFor(() => expect(within(detail).getByTestId('detail-stock')).toHaveTextContent('Bulk · 20 available'))

    // Reducing to 0 marks sold out
    const zero = within(detail).getByLabelText('Quantity left')
    await userEvent.clear(zero)
    await userEvent.type(zero, '0')
    await userEvent.tab()
    await waitFor(() => expect(within(detail).getByTestId('detail-stock')).toHaveTextContent('Sold out'))
    expect(within(detail).getByTestId('detail-sold-badge')).toBeInTheDocument()
    let bulk = (await db.marketplace_listings.toArray()).find((l) => l.title.startsWith('Wristbands'))
    expect(bulk).toMatchObject({ quantity: 0, status: 'sold' })

    // Marking available again restores 1
    await userEvent.click(within(detail).getByRole('button', { name: 'Mark Available' }))
    await waitFor(() => expect(within(detail).getByTestId('detail-stock')).toHaveTextContent('1 available'))
    bulk = (await db.marketplace_listings.toArray()).find((l) => l.title.startsWith('Wristbands'))
    expect(bulk).toMatchObject({ quantity: 1, status: 'active' })
  })

  it('treats legacy listings saved without quantity as 1', async () => {
    const legacy = await createListingLocal({ seller_user_id: 'x', title: 'Old hoop', price_ngn: 3000, category: 'Hoops & Nets', condition: 'good', location: 'Yaba', whatsapp_phone: '0803 123 4567' })
    await db.marketplace_listings.where('id').equals(legacy.id).modify((row) => { delete (row as { quantity?: number }).quantity })
    renderMarket()
    await userEvent.click(await screen.findByRole('button', { name: /^Old hoop/ }))
    const detail = await screen.findByTestId('marketplace-detail')
    expect(within(detail).getByTestId('detail-stock')).toHaveTextContent('1 available')
    expect(screen.queryByTestId('card-bulk')).not.toBeInTheDocument()
  })

  it('validates required fields before posting', async () => {
    renderMarket()
    await screen.findByTestId('marketplace-empty')
    await userEvent.click(screen.getByTestId('marketplace-empty-cta'))
    const modal = await screen.findByTestId('marketplace-post-modal')
    await userEvent.click(within(modal).getByRole('button', { name: 'Post item' }))
    expect(await within(modal).findByText('Add a title for your item.')).toBeInTheDocument()
    expect(within(modal).getByText('Enter a price above ₦0.')).toBeInTheDocument()
    expect(within(modal).getByText('Pick a category.')).toBeInTheDocument()
    expect(within(modal).getByText('Add a location or court.')).toBeInTheDocument()
    expect(within(modal).getByText('Add a WhatsApp / phone number.')).toBeInTheDocument()
    expect(await db.marketplace_listings.count()).toBe(0)
  })

  it('posts listings offline, filters by group/category/search, links WhatsApp & Call, marks sold, edits and deletes', async () => {
    renderMarket()
    await screen.findByTestId('marketplace-empty')
    await postItem({ title: 'Spalding TF-1000 ball', price: '45,000', category: 'Basketballs', location: 'Rowe Park, Yaba', phone: '0803 123 4567' })
    await postItem({ title: 'Adjustable dumbbells 20kg', price: '60000', category: 'Weights & Dumbbells', location: 'Lekki Phase 1', phone: '0812 000 1111', group: 'Gym' })

    const cards = await screen.findAllByTestId('marketplace-card')
    expect(cards).toHaveLength(2)
    expect(screen.getByText('₦45,000')).toBeInTheDocument()
    const stored = await db.marketplace_listings.toArray()
    expect(stored).toHaveLength(2)
    expect(stored.find((s) => s.title.startsWith('Spalding'))).toMatchObject({ price_ngn: 45000, group: 'basketball', category: 'Basketballs', status: 'active', sync_status: 'pending' })
    expect(await db.sync_queue.where('table').equals('marketplace_listings').count()).toBe(2)
    const queued = await db.sync_queue.where('table').equals('marketplace_listings').first()
    expect(queued!.payload).not.toHaveProperty('sync_status')
    expect(queued!.payload).not.toHaveProperty('_dirty')

    // Group filter
    await userEvent.click(within(screen.getByTestId('marketplace-groups')).getByRole('radio', { name: 'Gym' }))
    await waitFor(() => expect(screen.getAllByTestId('marketplace-card')).toHaveLength(1))
    expect(screen.getByTestId('marketplace-card')).toHaveTextContent('Adjustable dumbbells 20kg')
    await userEvent.click(within(screen.getByTestId('marketplace-groups')).getByRole('radio', { name: 'Basketball' }))
    await waitFor(() => expect(screen.getAllByTestId('marketplace-card')).toHaveLength(1))
    expect(screen.getByTestId('marketplace-card')).toHaveTextContent('Spalding TF-1000 ball')

    // Progressive disclosure: filters are hidden until Filters is tapped
    expect(screen.queryByTestId('marketplace-filters-panel')).not.toBeInTheDocument()
    expect(screen.queryByTestId('marketplace-categories')).not.toBeInTheDocument()
    expect(screen.getByTestId('marketplace-filters-toggle')).toHaveTextContent(/^Filters$/)
    expect(screen.getByPlaceholderText('Search gear or location...')).toBeInTheDocument()
    // Cards no longer show the condition badge
    for (const c of screen.getAllByTestId('marketplace-card')) expect(c).not.toHaveTextContent('Good')

    // Category chip (inside Filters)
    const filters = await openFilters()
    expect(screen.getByTestId('marketplace-filters-toggle')).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(within(screen.getByTestId('marketplace-categories')).getByRole('button', { name: 'Basketballs' }))
    await waitFor(() => expect(screen.getAllByTestId('marketplace-card')).toHaveLength(1))
    await userEvent.click(within(screen.getByTestId('marketplace-groups')).getByRole('radio', { name: 'All' }))

    // Search by location
    await userEvent.type(screen.getByLabelText('Search marketplace'), 'lekki')
    await waitFor(() => expect(screen.getAllByTestId('marketplace-card')).toHaveLength(1))
    expect(screen.getByTestId('marketplace-card')).toHaveTextContent('Adjustable dumbbells 20kg')
    await userEvent.clear(screen.getByLabelText('Search marketplace'))
    await waitFor(() => expect(screen.getAllByTestId('marketplace-card')).toHaveLength(2))

    // Sort price low-high (inside Filters) and the active-filter count badge
    await openFilters()
    await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Sort listings' })).getByRole('radio', { name: 'Price: Low–High' }))
    await waitFor(() => expect(screen.getAllByTestId('marketplace-card')[0]).toHaveTextContent('Spalding'))
    await waitFor(() => expect(screen.getByTestId('marketplace-filters-toggle')).toHaveTextContent('Filters · 1'))
    void filters

    // Detail sheet: WhatsApp + Call
    await userEvent.click(screen.getByRole('button', { name: /^Spalding TF-1000 ball/ }))
    const detail = await screen.findByTestId('marketplace-detail')
    expect(within(detail).getByTestId('detail-price')).toHaveTextContent('₦45,000')
    const wa = within(detail).getByTestId('whatsapp-seller')
    expect(wa.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/2348031234567\?text=/)
    expect(decodeURIComponent(wa.getAttribute('href')!)).toContain('Hi, is Spalding TF-1000 ball (₦45,000) on goodStat Marketplace still available?')
    expect(within(detail).getByTestId('call-seller')).toHaveAttribute('href', 'tel:+2348031234567')
    // Condition & category moved from the card to the detail sheet
    expect(detail).toHaveTextContent('Basketballs')
    expect(detail).toHaveTextContent('Good')

    // Progressive disclosure: owner controls tucked behind Manage listing (closed by default)
    expect(within(detail).getByTestId('detail-manage-toggle')).toHaveAttribute('aria-expanded', 'false')
    expect(within(detail).queryByRole('button', { name: 'Mark as Sold' })).not.toBeInTheDocument()
    await openManage(detail)

    // Mark as sold
    await userEvent.click(within(detail).getByRole('button', { name: 'Mark as Sold' }))
    await waitFor(() => expect(within(detail).getByRole('button', { name: 'Mark Available' })).toBeInTheDocument())
    expect(within(detail).getByTestId('detail-sold-badge')).toBeInTheDocument()
    await userEvent.click(within(detail).getByTestId('marketplace-detail-back'))
    await waitFor(() => expect(screen.queryByTestId('marketplace-detail')).not.toBeInTheDocument())
    expect(screen.getAllByTestId('card-sold')).toHaveLength(1)
    await openFilters()
    await userEvent.click(screen.getByRole('switch', { name: 'Hide sold' }))
    await waitFor(() => expect(screen.getAllByTestId('marketplace-card')).toHaveLength(1))
    await userEvent.click(screen.getByRole('switch', { name: 'Hide sold' }))
    await waitFor(() => expect(screen.getAllByTestId('marketplace-card')).toHaveLength(2))

    // Edit
    await userEvent.click(screen.getByRole('button', { name: /^Spalding TF-1000 ball/ }))
    await openManage(await screen.findByTestId('marketplace-detail'))
    await userEvent.click(within(await screen.findByTestId('marketplace-detail')).getByRole('button', { name: 'Edit' }))
    const editModal = await screen.findByTestId('marketplace-post-modal')
    // Editing a listing without a description keeps optional details collapsed
    expect(within(editModal).getByTestId('marketplace-more-toggle')).toHaveAttribute('aria-expanded', 'false')
    expect(within(editModal).getByLabelText('Title')).toHaveValue('Spalding TF-1000 ball')
    await userEvent.clear(within(editModal).getByLabelText('Price (₦)'))
    await userEvent.type(within(editModal).getByLabelText('Price (₦)'), '40000')
    await userEvent.click(within(editModal).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(screen.queryByTestId('marketplace-post-modal')).not.toBeInTheDocument())
    expect(await screen.findByText('₦40,000')).toBeInTheDocument()

    // Delete with inline confirm
    await userEvent.click(screen.getByRole('button', { name: /^Spalding TF-1000 ball/ }))
    const d2 = await screen.findByTestId('marketplace-detail')
    await openManage(d2)
    await userEvent.click(within(d2).getByRole('button', { name: 'Delete listing' }))
    await userEvent.click(within(await within(d2).findByTestId('detail-delete-confirm')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByTestId('marketplace-detail')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getAllByTestId('marketplace-card')).toHaveLength(1))
    const deleted = (await db.marketplace_listings.toArray()).find((s) => s.title.startsWith('Spalding'))
    expect(deleted?.deleted_at).toBeTruthy()
  })
})

describe('Marketplace storage & sync', () => {
  it('upgrades an existing v6 database to v7 without losing rows', async () => {
    const name = 'goodstat-upgrade-test'
    await Dexie.delete(name)
    const old = new Dexie(name)
    old.version(6).stores({
      profiles: 'id, handle, updated_at, _dirty',
      feed_posts: 'id, author_id, created_at, updated_at, _dirty',
      sync_meta: 'key',
    })
    await old.open()
    await old.table('feed_posts').add({ id: 'p1', author_id: 'u', body: 'kept', created_at: 'x', updated_at: 'x' })
    old.close()
    const upgraded = new GoodstatDB(name)
    await upgraded.open()
    expect(upgraded.verno).toBeGreaterThanOrEqual(7)
    expect(await upgraded.feed_posts.count()).toBe(1)
    expect(upgraded.tables.map((t) => t.name)).toContain('marketplace_listings')
    upgraded.close()
    await Dexie.delete(name)
  })

  it('keeps listings queued silently when the server table is missing, and syncs once it exists', async () => {
    await createListingLocal({
      seller_user_id: 'local-1', title: 'Hoop net', price_ngn: 5000, category: 'Hoops & Nets', condition: 'new',
      location: 'Surulere', whatsapp_phone: '0803 123 4567',
    })
    let missing = true
    const pushed: Record<string, unknown>[][] = []
    const remote: Remote = {
      async upsert(table, rows) {
        if (table === 'marketplace_listings') {
          if (missing) throw new Error("Could not find the table 'public.marketplace_listings' in the schema cache")
          pushed.push(rows)
        }
      },
      async rpc() {},
      async remove() {},
      async pull(table) {
        if (table === 'marketplace_listings' && missing) throw new Error('relation "public.marketplace_listings" does not exist')
        return []
      },
    }
    const r1 = await pushQueue(remote, 200, true, 'auth-user')
    expect(r1.failed).toBe(0)
    const pull1 = await pullIncremental(remote)
    expect(pull1.errors ?? []).toHaveLength(0)
    expect(await db.sync_queue.where('table').equals('marketplace_listings').count()).toBe(1)

    missing = false
    const r2 = await pushQueue(remote, 200, true, 'auth-user')
    expect(r2.failed).toBe(0)
    expect(pushed).toHaveLength(1)
    expect(pushed[0]![0]).toMatchObject({ seller_user_id: 'auth-user', title: 'Hoop net' })
    expect(await db.sync_queue.where('table').equals('marketplace_listings').count()).toBe(0)
    expect((await db.marketplace_listings.toArray())[0]).toMatchObject({ _dirty: 0, sync_status: 'synced' })
  })
})
