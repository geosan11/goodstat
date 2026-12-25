import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { FeedPage } from './FeedPage'
import { createGameLocal, db } from '../db/dexie'
import { chooseCustomOption } from '../test/customSelect'

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  localStorage.clear()
})

// Unmount before the next test closes Dexie so live queries don't reject.
afterEach(() => cleanup())

function renderFeed() {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/feed']}>
        <FeedPage />
      </MemoryRouter>
    </AuthProvider>,
  )
}

describe('Feed page (offline-first posts)', () => {
  it('shows an inviting empty state with no invented posts', async () => {
    renderFeed()
    expect(await screen.findByTestId('feed-empty')).toHaveTextContent('Be the first to post')
    expect(screen.queryAllByTestId('feed-post')).toHaveLength(0)
  })

  it('posts offline to Dexie, queues the post for batched sync, links a real local game, and deletes own posts', async () => {
    const game = await createGameLocal({ created_by: 'u1', title: 'Sunday 5v5', court_name: 'Rowe Park' })
    renderFeed()
    await screen.findByTestId('feed-empty')

    await userEvent.type(screen.getByLabelText('Post text'), 'Run at Rowe Park tonight, 6pm')
    await userEvent.click(screen.getByRole('radio', { name: 'Run alert' }))
    await userEvent.type(screen.getByLabelText('Post court'), 'Rowe Park')
    await chooseCustomOption(screen.getByLabelText('Link a game'), { value: game.id })
    await userEvent.click(screen.getByRole('button', { name: 'Post' }))

    const post = await screen.findByTestId('feed-post')
    expect(post).toHaveTextContent('Run at Rowe Park tonight, 6pm')
    expect(post).toHaveTextContent('Run alert')
    expect(post).toHaveTextContent('Sunday 5v5')
    expect(screen.queryByTestId('feed-empty')).not.toBeInTheDocument()

    const stored = await db.feed_posts.toArray()
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ category: 'run_alert', court_name: 'Rowe Park', game_id: game.id, deleted_at: null })
    const queued = await db.sync_queue.where('table').equals('feed_posts').toArray()
    expect(queued).toHaveLength(1)
    expect(queued[0]!.op).toBe('upsert')

    await userEvent.click(screen.getByRole('button', { name: /^Delete your post/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete post' }))
    await waitFor(() => expect(screen.queryByTestId('feed-post')).not.toBeInTheDocument())
    expect(await screen.findByTestId('feed-empty')).toBeInTheDocument()
    const after = await db.feed_posts.toArray()
    expect(after[0]!.deleted_at).toBeTruthy()
  })

  it('refuses an empty post', async () => {
    renderFeed()
    await screen.findByTestId('feed-empty')
    await userEvent.click(screen.getByRole('button', { name: 'Post' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Write something before posting.')
    expect(await db.feed_posts.count()).toBe(0)
  })
})
