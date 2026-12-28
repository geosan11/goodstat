import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

const UID = '11111111-1111-4111-8111-111111111111'
const AVATAR = 'data:image/webp;base64,UklGRhIAAABXRUJQVlA4TAYAAAAvAAAAAAfQ//73v/+BiQA='

const server = {
  upserts: [] as { table: string; rows: Record<string, unknown>[] }[],
  failProfileUpsert: false,
  missingFeedPosts: false,
  feedPullGate: null as Promise<void> | null,
  profilePullRows: [] as Record<string, unknown>[],
  profilePullStarted: null as (() => void) | null,
}

vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: true,
  getSupabase: () => ({
    auth: {
      getSession: async () => ({ data: { session: { user: { id: UID, email: 'p@example.com', user_metadata: {} } } } }),
      getUser: async () => ({ data: { user: { id: UID, email: 'p@example.com', user_metadata: {} } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({ error: null }),
    },
    rpc: async () => ({ error: null }),
    from: (table: string) => ({
      upsert: async (rows: Record<string, unknown>[]) => {
        if (table === 'profiles' && server.failProfileUpsert) return { error: { message: 'new row violates row-level security policy' } }
        server.upserts.push({ table, rows })
        return { error: null }
      },
      select: () => ({
        gt: () => ({
          order: () => ({
            limit: async () => {
              if (table === 'feed_posts') {
                if (server.feedPullGate) await server.feedPullGate
                if (server.missingFeedPosts) return { data: null, error: { message: "Could not find the table 'public.feed_posts' in the schema cache" } }
              }
              if (table === 'profiles') {
                server.profilePullStarted?.()
                return { data: server.profilePullRows, error: null }
              }
              return { data: [], error: null }
            },
          }),
        }),
      }),
      insert: async () => ({ error: null }),
    }),
  }),
}))

import { AuthProvider } from '../auth/AuthProvider'
import { ProfilePage, PROFILE_SYNCED_MSG, PROFILE_SYNC_FAILED_MSG } from './ProfilePage'
import { db, saveProfileLocal } from '../db/dexie'
import { syncNow } from '../lib/sync'

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  localStorage.clear()
  server.upserts = []
  server.failProfileUpsert = false
  server.missingFeedPosts = false
  server.feedPullGate = null
  server.profilePullRows = []
  server.profilePullStarted = null
})

function renderProfile() {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/profile']}>
        <ProfilePage />
      </MemoryRouter>
    </AuthProvider>,
  )
}

async function waitSignedIn() {
  await screen.findByText('p@example.com')
}

const ts = () => new Date().toISOString()

describe('ProfilePage save syncs to Supabase immediately', () => {
  it('signed-in save with an avatar data URL pushes the profile and shows the synced confirmation', async () => {
    await db.profiles.put({
      id: UID, handle: null, display_name: null, position: null, height_cm: null, jersey_number: null, bio: null,
      avatar_url: AVATAR, plan_tier: 'free', subscription_status: 'free', paystack_customer_code: null,
      paystack_subscription_code: null, subscription_updated_at: null, created_at: ts(), updated_at: ts(), _dirty: 0,
    })
    renderProfile()
    await waitSignedIn()
    await waitFor(() => expect(screen.getByAltText('Profile photo')).toHaveAttribute('src', AVATAR))
    await userEvent.type(screen.getByPlaceholderText('e.g. fadeaway_g'), 'fadeaway_g')
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    expect(await screen.findByText(PROFILE_SYNCED_MSG)).toBeInTheDocument()
    const pushed = server.upserts.filter((u) => u.table === 'profiles').flatMap((u) => u.rows)
    expect(pushed.some((r) => r.handle === 'fadeaway_g' && r.avatar_url === AVATAR)).toBe(true)
    expect(await db.sync_queue.where('table').equals('profiles').count()).toBe(0)
  })

  it('still confirms synced when the profile pushed but a later pull table (feed_posts) is missing', async () => {
    server.missingFeedPosts = true
    renderProfile()
    await waitSignedIn()
    await userEvent.type(screen.getByLabelText('Display name'), 'George')
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))
    expect(await screen.findByText(PROFILE_SYNCED_MSG)).toBeInTheDocument()
    expect(server.upserts.some((u) => u.table === 'profiles' && u.rows[0]?.display_name === 'George')).toBe(true)
  })

  it('shows the failure message with the server error when the profile push fails', async () => {
    server.failProfileUpsert = true
    renderProfile()
    await waitSignedIn()
    await userEvent.type(screen.getByLabelText('Display name'), 'George')
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))
    const status = await screen.findByText(new RegExp(PROFILE_SYNC_FAILED_MSG.slice(0, 20)))
    expect(status.textContent).toContain(PROFILE_SYNC_FAILED_MSG)
    expect(status.textContent).toContain('row-level security')
    expect((await db.profiles.get(UID))?.display_name).toBe('George')
  })

  it('hydrates fields when the server profile is pulled after the page mounted with an empty local profile', async () => {
    await db.profiles.put({
      id: UID, handle: null, display_name: null, position: null, height_cm: null, jersey_number: null, bio: null,
      avatar_url: null, plan_tier: 'free', subscription_status: 'free', paystack_customer_code: null,
      paystack_subscription_code: null, subscription_updated_at: null, created_at: ts(), updated_at: '2026-01-01T00:00:00.000Z', _dirty: 0,
    })
    let release!: () => void
    server.feedPullGate = new Promise<void>((r) => { release = r })
    server.profilePullRows = [{
      id: UID, handle: 'server_handle', display_name: 'Server Name', position: 'PG', height_cm: 190, jersey_number: 7, bio: null,
      avatar_url: AVATAR, plan_tier: 'free', created_at: ts(), updated_at: '2026-06-01T00:00:00.000Z',
    }]
    renderProfile()
    await waitSignedIn()
    await screen.findByRole('heading', { name: 'Set up your player profile' })
    release()
    await waitFor(() => expect(screen.getByPlaceholderText('e.g. fadeaway_g')).toHaveValue('server_handle'))
    expect(screen.getByLabelText('Display name')).toHaveValue('Server Name')
    expect(screen.getByAltText('Profile photo')).toHaveAttribute('src', AVATAR)
  })
})

describe('sync push survives a failing pull table', () => {
  it('pushes and drains the profile even when feed_posts pull fails, and still pulls later tables', async () => {
    server.missingFeedPosts = true
    await saveProfileLocal({
      id: UID, handle: 'george', display_name: 'George', position: 'SG', height_cm: 185, jersey_number: 23, bio: null,
      avatar_url: AVATAR, plan_tier: 'free', subscription_status: 'free', paystack_customer_code: null,
      paystack_subscription_code: null, subscription_updated_at: null, created_at: ts(), updated_at: ts(),
    })
    await expect(syncNow(undefined, { userId: UID })).rejects.toThrow('feed_posts')
    expect(server.upserts.some((u) => u.table === 'profiles' && u.rows[0]?.avatar_url === AVATAR)).toBe(true)
    expect(await db.sync_queue.count()).toBe(0)
    expect((await db.profiles.get(UID))?._dirty).toBe(0)
  })

  it('a sync requested while another is in flight runs again so a write queued mid-sync is pushed', async () => {
    let release!: () => void
    server.feedPullGate = new Promise<void>((r) => { release = r })
    const first = syncNow(undefined, { userId: UID })
    await new Promise((r) => setTimeout(r, 20))
    await saveProfileLocal({
      id: UID, handle: 'late_save', display_name: null, position: null, height_cm: null, jersey_number: null, bio: null,
      avatar_url: null, plan_tier: 'free', subscription_status: 'free', paystack_customer_code: null,
      paystack_subscription_code: null, subscription_updated_at: null, created_at: ts(), updated_at: ts(),
    })
    const second = syncNow(undefined, { userId: UID })
    release()
    await first
    const res = await second
    expect(res?.push.failed).toBe(0)
    expect(server.upserts.some((u) => u.table === 'profiles' && u.rows[0]?.handle === 'late_save')).toBe(true)
    expect(await db.sync_queue.count()).toBe(0)
  })
})
