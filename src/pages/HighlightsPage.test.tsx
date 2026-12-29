import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const remoteMock = vi.hoisted(() => ({
  result: { ok: true, count: 0 } as { ok: boolean; count: number; missingRemote?: boolean; error?: string },
}))

vi.mock('../lib/highlights', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/highlights')>()
  return {
    ...actual,
    fetchHighlightsPageRemote: vi.fn(async () => remoteMock.result),
    fetchSingleHighlightRemote: vi.fn(async () => remoteMock.result),
  }
})

vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: false,
  getSupabase: () => null,
}))

import { AuthProvider } from '../auth/AuthProvider'
import { HighlightsPage } from './HighlightsPage'
import { db } from '../db/dexie'
import { HIGHLIGHT_UNAVAILABLE_MSG } from '../lib/highlights'
import type { Highlight } from '../lib/types'

type Cb = (entries: { isIntersecting: boolean }[]) => void
const observers: { cb: Cb; nodes: Element[] }[] = []
class FakeIO {
  cb: Cb
  nodes: Element[] = []
  constructor(cb: Cb) { this.cb = cb; observers.push(this) }
  observe(n: Element) { this.nodes.push(n) }
  disconnect() { this.nodes = [] }
  unobserve() {}
  takeRecords() { return [] }
}

async function intersect(testId: string) {
  const target = await screen.findByTestId(testId)
  await act(async () => {
    for (const o of observers) {
      if (o.nodes.includes(target)) o.cb([{ isIntersecting: true }])
    }
    await new Promise((r) => setTimeout(r, 40))
  })
}

async function seedHighlights(n: number) {
  const rows: Highlight[] = []
  for (let i = 0; i < n; i++) {
    rows.push({
      id: 'hl-' + String(i).padStart(2, '0'),
      user_id: 'author-1',
      video_path: 'author-1/clip-' + i + '.mp4',
      video_url: 'https://cdn.example/clip-' + i + '.mp4',
      caption: 'Clip #' + String(i).padStart(2, '0'),
      game_id: null,
      duration_seconds: 10,
      created_at: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(),
    })
  }
  await db.highlights.bulkPut(rows)
  await db.profiles.put({
    id: 'author-1',
    handle: 'george',
    display_name: 'George Sanni',
    avatar_url: null,
    height_cm: null,
    position: null,
    home_court: null,
    city: null,
    jersey_number: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    _dirty: 0,
  } as never)
}

function renderHighlights(path = '/highlights') {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/highlights" element={<HighlightsPage />} />
          <Route path="/highlights/:highlightId" element={<HighlightsPage />} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  )
}

beforeEach(async () => {
  await db.delete()
  await db.open()
  observers.length = 0
  remoteMock.result = { ok: true, count: 0 }
  vi.stubGlobal('IntersectionObserver', FakeIO)
})

describe('HighlightsPage', () => {
  it('renders the first 10 highlights from local Dexie and loads the next 10 on scroll', async () => {
    await seedHighlights(15)
    renderHighlights()
    await waitFor(() => expect(screen.getAllByTestId(/^highlight-card-/)).toHaveLength(10))
    expect(screen.getAllByTestId('highlight-caption')[0]).toHaveTextContent('Clip #14')

    await intersect('highlights-load-more')
    await waitFor(() => expect(screen.getAllByTestId(/^highlight-card-/)).toHaveLength(15))
    await waitFor(() => expect(screen.queryByTestId('highlights-load-more')).not.toBeInTheDocument())
  })

  it('toggles likes optimistically and updates the count', async () => {
    await seedHighlights(1)
    renderHighlights()
    const card = await screen.findByTestId('highlight-card-hl-00')
    const likeBtn = within(card).getByTestId('highlight-like-btn')
    expect(within(card).getByTestId('highlight-like-count')).toHaveTextContent('0')

    await userEvent.click(likeBtn)
    await waitFor(() => expect(within(card).getByTestId('highlight-like-count')).toHaveTextContent('1'))
    expect(likeBtn).toHaveAttribute('aria-pressed', 'true')

    await userEvent.click(likeBtn)
    await waitFor(() => expect(within(card).getByTestId('highlight-like-count')).toHaveTextContent('0'))
    expect(likeBtn).toHaveAttribute('aria-pressed', 'false')
  })

  it('opens the comment sheet, validates 1-500 chars, posts, and deletes own comment', async () => {
    await seedHighlights(1)
    renderHighlights()
    const card = await screen.findByTestId('highlight-card-hl-00')
    await userEvent.click(within(card).getByTestId('highlight-comment-btn'))

    const sheet = await screen.findByTestId('highlight-comments-sheet')
    // Empty submit rejected
    await userEvent.click(within(sheet).getByTestId('highlight-comment-submit'))
    expect(within(sheet).getByTestId('comment-error')).toHaveTextContent(/comment/i)

    // Over 500 chars rejected
    const input = within(sheet).getByTestId('highlight-comment-input')
    await userEvent.click(input)
    await userEvent.paste('x'.repeat(501))
    await userEvent.click(within(sheet).getByTestId('highlight-comment-submit'))
    expect(within(sheet).getByTestId('comment-error')).toHaveTextContent(/500/)

    // Valid comment posts and can be deleted
    await userEvent.clear(input)
    await userEvent.type(input, 'Tough finish!')
    await userEvent.click(within(sheet).getByTestId('highlight-comment-submit'))
    await waitFor(() => expect(within(sheet).getByText('Tough finish!')).toBeInTheDocument())
    await waitFor(() => expect(within(card).getByTestId('highlight-comment-count')).toHaveTextContent('1'))

    const delBtn = within(sheet).getByRole('button', { name: 'Delete comment' })
    await userEvent.click(delBtn)
    await waitFor(() => expect(within(sheet).queryByText('Tough finish!')).not.toBeInTheDocument())
    await waitFor(() => expect(within(card).getByTestId('highlight-comment-count')).toHaveTextContent('0'))
  })

  it('shows share count, increments on completed native share, ignores cancelled share, and increments on clipboard fallback', async () => {
    await seedHighlights(1)
    renderHighlights()
    const card = await screen.findByTestId('highlight-card-hl-00')
    expect(within(card).getByTestId('highlight-share-count')).toHaveTextContent('0')

    // 1. Completed native share increments count
    const shareOk = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'share', { value: shareOk, configurable: true })
    await userEvent.click(within(card).getByTestId('highlight-share-btn'))
    await waitFor(() => expect(within(card).getByTestId('highlight-share-count')).toHaveTextContent('1'))

    // 2. Cancelled native share (AbortError) does NOT increment count
    const abortErr = new Error('User cancelled')
    abortErr.name = 'AbortError'
    Object.defineProperty(navigator, 'share', { value: vi.fn().mockRejectedValue(abortErr), configurable: true })
    await userEvent.click(within(card).getByTestId('highlight-share-btn'))
    await new Promise((r) => setTimeout(r, 40))
    expect(within(card).getByTestId('highlight-share-count')).toHaveTextContent('1')

    // 3. Clipboard fallback increments count and shows copied feedback
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true })
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await userEvent.click(within(card).getByTestId('highlight-share-btn'))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('/highlights/hl-00')))
    await waitFor(() => expect(within(card).getByTestId('highlight-share-count')).toHaveTextContent('2'))
    expect(within(card).getByTestId('highlight-share-btn')).toHaveTextContent('Link copied')
  })

  it('shows a graceful notice when remote highlight tables do not exist yet', async () => {
    remoteMock.result = { ok: false, count: 0, missingRemote: true, error: HIGHLIGHT_UNAVAILABLE_MSG }
    renderHighlights()
    const notice = await screen.findByTestId('highlights-unavailable-notice')
    expect(notice).toHaveTextContent(/not enabled yet/i)
    expect(await screen.findByTestId('highlights-empty')).toBeInTheDocument()
  })

  it('renders a single highlight view on /highlights/:highlightId', async () => {
    await seedHighlights(3)
    renderHighlights('/highlights/hl-01')
    const card = await screen.findByTestId('highlight-card-hl-01')
    expect(card).toHaveTextContent('Clip #01')
    expect(screen.queryByTestId('highlight-card-hl-00')).not.toBeInTheDocument()
  })
})
