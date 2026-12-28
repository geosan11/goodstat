import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('../components/CourtPickerSheet', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../components/CourtPickerSheet')>()
  return {
    ...actual,
    CourtPickerField: ({ onChange }: { onChange: (c: { name: string }) => void }) => (
      <button type="button" data-testid="mock-court" onClick={() => onChange({ name: 'Rowe Park' })}>Pick court</button>
    ),
  }
})

import App from '../App'
import { createEventLocal, db } from '../db/dexie'
import { signInForTest, TEST_USER_ID } from '../test/signedIn'

const BANNER = 'data:image/png;base64,iVBORw0KGgo='

function png(name = 'flyer.png', size = 64) {
  return new File([new Uint8Array(size)], name, { type: 'image/png' })
}

async function seedEvent(host: string, banner: string | null) {
  const ev = await createEventLocal({
    host_user_id: host,
    title: 'Banner Cup',
    court_name: 'Rowe Park',
    event_date: new Date().toISOString(),
    registration_fee_ngn: 0,
    max_players: 10,
    banner_url: banner,
  })
  return ev
}

beforeEach(async () => {
  await db.delete()
  await db.open()
  localStorage.clear()
  sessionStorage.clear()
  signInForTest()
})

describe('event banner on the create form', () => {
  it('shows the optional banner field and rejects unsupported files', async () => {
    window.history.pushState({}, '', '/events')
    render(<App />)
    await userEvent.click(await screen.findByTestId('toggle-create-event'))
    await screen.findByTestId('create-event-form')
    expect(screen.getByTestId('event-banner-field')).toHaveTextContent('Event banner / flyer (optional)')
    const input = screen.getByTestId('event-banner-input') as HTMLInputElement
    await userEvent.upload(input, new File(['x'], 'flyer.gif', { type: 'image/gif' }), { applyAccept: false })
    expect(await screen.findByTestId('event-banner-error')).toHaveTextContent('Use a JPG, PNG or WebP image.')
    expect(screen.queryByTestId('event-banner-preview')).not.toBeInTheDocument()
  })

  it('previews a valid banner and saves it on the created event without queueing it for the cloud', async () => {
    window.history.pushState({}, '', '/events')
    render(<App />)
    await userEvent.click(await screen.findByTestId('toggle-create-event'))
    await screen.findByTestId('create-event-form')
    await userEvent.upload(screen.getByTestId('event-banner-input'), png())
    expect(await screen.findByTestId('event-banner-preview')).toBeInTheDocument()

    await userEvent.type(screen.getByPlaceholderText('e.g. goodStat Lagos Launch Cup'), 'Banner Cup')
    await userEvent.click(screen.getByTestId('mock-court'))
    await userEvent.click(screen.getByRole('radio', { name: 'All Male' }))
    await userEvent.type(screen.getByLabelText('Male teams'), '4')
    await userEvent.type(screen.getByLabelText('Required players per team'), '5')
    await userEvent.click(screen.getByRole('button', { name: 'Create Event & Open Registration' }))

    await waitFor(async () => expect(await db.events.count()).toBe(1))
    const ev = (await db.events.toArray())[0]
    expect(ev.banner_url?.startsWith('data:image/')).toBe(true)
    expect(await screen.findByTestId('event-detail-banner')).toHaveAttribute('src', ev.banner_url)
    const queued = await db.sync_queue.where('table').equals('events').toArray()
    for (const q of queued) expect('banner_url' in q.payload).toBe(false)
  })
})

describe('event banner display', () => {
  it('shows the banner on the event detail page and list card when set', async () => {
    const ev = await seedEvent(TEST_USER_ID, BANNER)
    window.history.pushState({}, '', '/events/' + ev.id)
    const view = render(<App />)
    expect(await screen.findByTestId('event-detail-banner')).toHaveAttribute('src', BANNER)
    view.unmount()

    window.history.pushState({}, '', '/events')
    render(<App />)
    expect(await screen.findByTestId('event-card-banner-' + ev.id)).toHaveAttribute('src', BANNER)
  })

  it('renders no banner image when the event has none', async () => {
    const ev = await seedEvent(TEST_USER_ID, null)
    window.history.pushState({}, '', '/events/' + ev.id)
    const view = render(<App />)
    await screen.findByRole('heading', { name: 'Banner Cup' })
    expect(screen.queryByTestId('event-detail-banner')).not.toBeInTheDocument()
    view.unmount()

    window.history.pushState({}, '', '/events')
    render(<App />)
    await screen.findByTestId('event-card-' + ev.id)
    expect(screen.queryByTestId('event-card-banner-' + ev.id)).not.toBeInTheDocument()
  })

  it('lets the host remove the banner from the detail page', async () => {
    const ev = await seedEvent(TEST_USER_ID, BANNER)
    window.history.pushState({}, '', '/events/' + ev.id)
    render(<App />)
    await screen.findByTestId('event-detail-banner')
    await userEvent.click(await screen.findByTestId('event-banner-remove'))
    await waitFor(async () => expect((await db.events.get(ev.id))?.banner_url ?? null).toBeNull())
    await waitFor(() => expect(screen.queryByTestId('event-detail-banner')).not.toBeInTheDocument())
  })

  it('hides banner controls from people who are not the host or an organizer', async () => {
    const ev = await seedEvent('someone-else', BANNER)
    window.history.pushState({}, '', '/events/' + ev.id)
    render(<App />)
    await screen.findByTestId('event-detail-banner')
    expect(screen.queryByTestId('event-banner-field')).not.toBeInTheDocument()
  })
})
