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
import { db } from '../db/dexie'
import { signInForTest } from '../test/signedIn'

async function openCreateForm() {
  window.history.pushState({}, '', '/events')
  render(<App />)
  await userEvent.click(await screen.findByTestId('toggle-create-event'))
  await screen.findByTestId('create-event-form')
  await userEvent.type(screen.getByPlaceholderText('e.g. goodStat Lagos Launch Cup'), 'Rules Cup')
  await userEvent.click(screen.getByTestId('mock-court'))
}

const submit = () => userEvent.click(screen.getByRole('button', { name: 'Create Event & Open Registration' }))

beforeEach(async () => {
  await db.delete()
  await db.open()
  localStorage.clear()
  sessionStorage.clear()
  signInForTest()
})

describe('event creation competition rules', () => {
  it('shows the rules section with the coach cap locked on and no team counts until a division is picked', async () => {
    await openCreateForm()
    expect(screen.getByTestId('competition-rules-fields')).toBeInTheDocument()
    expect(screen.getByTestId('coach-cap-locked')).toHaveTextContent('Coach is always included')
    expect(screen.queryByLabelText('Male teams')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Female teams')).not.toBeInTheDocument()
  })

  it('blocks submit and shows an error when no division is chosen', async () => {
    await openCreateForm()
    await submit()
    expect(await screen.findByText('Choose a gender division.')).toBeInTheDocument()
    expect(await db.events.count()).toBe(0)
  })

  it('shows only the active division fields and blocks invalid team counts and roster rules', async () => {
    await openCreateForm()
    await userEvent.click(screen.getByRole('radio', { name: 'Mixed' }))
    expect(screen.getByLabelText('Male teams')).toBeInTheDocument()
    expect(screen.getByLabelText('Female teams')).toBeInTheDocument()
    expect(screen.getByTestId('prize-percent-selector')).toBeInTheDocument()

    await userEvent.type(screen.getByLabelText('Male teams'), '0')
    await userEvent.type(screen.getByLabelText('Female teams'), '6')
    await userEvent.type(screen.getByLabelText('Male min players'), '6')
    await userEvent.type(screen.getByLabelText('Male max players'), '10')
    await userEvent.type(screen.getByLabelText('Female min players'), '8')
    await userEvent.type(screen.getByLabelText('Female max players'), '7')
    await submit()
    await new Promise((r) => setTimeout(r, 300))
    expect(await screen.findByText(/Male team count must be a whole number/)).toBeInTheDocument()
    expect(screen.getByText(/Male min players must be between 7 and 10/)).toBeInTheDocument()
    expect(screen.getByText(/Female max players must be at least Female min players/)).toBeInTheDocument()
    expect(await db.events.count()).toBe(0)

    await userEvent.click(screen.getByRole('radio', { name: 'All Male' }))
    expect(screen.queryByLabelText('Female teams')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Female min players')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Female max players')).not.toBeInTheDocument()
  })

  it('saves valid mixed rules on the created event', async () => {
    await openCreateForm()
    await userEvent.click(screen.getByRole('radio', { name: 'Mixed' }))
    await userEvent.type(screen.getByLabelText('Male teams'), '10')
    await userEvent.type(screen.getByLabelText('Female teams'), '6')
    await userEvent.type(screen.getByLabelText('Male min players'), '7')
    await userEvent.type(screen.getByLabelText('Male max players'), '10')
    await userEvent.type(screen.getByLabelText('Female min players'), '7')
    await userEvent.type(screen.getByLabelText('Female max players'), '8')
    await userEvent.click(screen.getByTestId('prize-percent-70'))
    await userEvent.type(screen.getByLabelText('Custom rules (optional)'), 'No zone defence.\nBring water.')
    await submit()
    await waitFor(async () => expect(await db.events.count()).toBe(1))
    const ev = (await db.events.toArray())[0]
    expect(ev.competition_rules).toMatchObject({
      gender_division: 'mixed', male_team_count: 10, female_team_count: 6, roster_size: 10,
      male_min_players: 7, male_max_players: 10, female_min_players: 7, female_max_players: 8,
      coach_counts_toward_cap: true, prize_percent: 70, custom_rules: 'No zone defence.\nBring water.',
    })
    // The overview shows the saved rules.
    expect(await screen.findByTestId('competition-rules-block')).toBeInTheDocument()
    expect(screen.getByTestId('rules-division')).toHaveTextContent('Mixed')
    // Cloud queue payload must not carry the local-only rules.
    const queued = await db.sync_queue.where('table').equals('events').toArray()
    expect(queued.length).toBeGreaterThan(0)
    for (const q of queued) expect('competition_rules' in q.payload).toBe(false)
  })
})
