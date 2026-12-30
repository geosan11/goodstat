import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { User, Session } from '@supabase/supabase-js'
import { AuthContext } from '../auth/AuthProvider'
import { EventDetailPage } from './EventDetailPage'
import { createEventLocal, db, registerForEventLocal, updateRegistrationPaymentLocal } from '../db/dexie'
import { signInForTest, TEST_USER_ID } from '../test/signedIn'
import type { CompetitionRules } from '../lib/types'

afterEach(() => cleanup())

const rules: CompetitionRules = {
  gender_division: 'mixed',
  male_team_count: 10,
  female_team_count: 6,
  roster_size: 8,
  min_female_players: 2,
  coach_counts_toward_cap: false,
  prize_percent: 50,
  custom_rules: null,
}

const FAKE_USER = { id: TEST_USER_ID, email: 'baller@example.com' } as unknown as User
const FAKE_SESSION = null as unknown as Session

function makeAuth(signedIn = true, userId: string = TEST_USER_ID) {
  return {
    configured: true,
    loading: false,
    session: FAKE_SESSION,
    user: signedIn ? { ...FAKE_USER, id: userId } : null,
    signInWithPassword: async () => null,
    signUpWithPassword: async () => null,
    sendMagicLink: async () => null,
    signInWithGoogle: async () => null,
    signOut: async () => {},
  }
}

function renderEvent(path: string, signedIn = true, userId = TEST_USER_ID) {
  return render(
    <AuthContext.Provider value={makeAuth(signedIn, userId)}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/events/:eventId" element={<EventDetailPage />} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}

async function seedEvent(host = TEST_USER_ID, competition_rules: CompetitionRules | null = rules) {
  return createEventLocal({
    host_user_id: host,
    title: 'Prize Cup',
    court_name: 'Rowe Park',
    event_date: new Date().toISOString(),
    registration_fee_ngn: 30000,
    max_players: 160,
    competition_rules,
  })
}

async function seedTeams(eventId: string, count: number, paid: number) {
  for (let i = 0; i < count; i++) {
    const reg = await registerForEventLocal({
      event_id: eventId,
      user_id: 'team-user-' + i,
      player_name: 'Team ' + (i + 1),
      jersey_size: 'L',
      preferred_position: 1,
    })
    if (i < paid) {
      await updateRegistrationPaymentLocal({ registration_id: reg.id, payment_status: 'paid', actorUserId: TEST_USER_ID })
    }
  }
}

async function openPrizesAccordion() {
  const prizes = await screen.findByTestId('event-prizes-accordion')
  await userEvent.click(prizes.querySelector('summary')!)
}

function expectOrganizerControls() {
  expect(screen.getByTestId('organizer-threshold-panel')).toBeInTheDocument()
  expect(screen.getByTestId('edit-rules-button')).toBeInTheDocument()
  expect(screen.getByTestId('cancel-event-button')).toBeInTheDocument()
}

beforeEach(async () => {
  await db.delete()
  await db.open()
  localStorage.clear()
  sessionStorage.clear()
  signInForTest()
})

describe('event detail live prize pool', () => {
  it('computes the prize pool from collected (paid) entry fees at the selected percentage', async () => {
    const ev = await seedEvent()
    await seedTeams(ev.id, 4, 3) // 3 paid × ₦30,000 = ₦90,000 collected; 50% = ₦45,000
    renderEvent('/events/' + ev.id)
    await screen.findByText('Prize Cup')
    await openPrizesAccordion()
    const total = screen.getAllByTestId('prize-pool-total')[0]
    expect(total).toHaveTextContent('50% of collected entry fees')
    expect(total).toHaveTextContent('₦45,000')
    expect(screen.getAllByTestId('prize-pool-collected')[0]).toHaveTextContent('₦90,000')
  })
})

describe('organizer minimum-team warning and controls', () => {
  it('shows the organizer threshold status, target and the warning below 8 registered teams without cancelling', async () => {
    const ev = await seedEvent()
    await seedTeams(ev.id, 5, 2)
    renderEvent('/events/' + ev.id)
    await screen.findByText('Prize Cup')
    await userEvent.click(screen.getByTestId('event-tab-organizers'))
    const panel = screen.getByTestId('organizer-threshold-panel')
    expect(within(panel).getByTestId('registered-team-count')).toHaveTextContent('5 (minimum 8)')
    expect(within(panel).getByTestId('entry-fee-target')).toHaveTextContent('₦480,000')
    expect(within(panel).getByTestId('entry-fee-target')).toHaveTextContent('₦30,000 × 16 teams · flat per team')
    expect(screen.getByTestId('min-team-warning')).toHaveTextContent('Below 8-team minimum — review rules or cancel manually.')
    expectOrganizerControls()
    await new Promise((r) => setTimeout(r, 200))
    const stored = await db.events.get(ev.id)
    expect(stored?.status).toBe('open')
    expect(stored?.competition_rules).toMatchObject({ gender_division: 'mixed', prize_percent: 50 })
  })

  it('hides the warning at 8 or more registered teams but keeps the organizer controls', async () => {
    const ev = await seedEvent()
    await seedTeams(ev.id, 8, 0)
    renderEvent('/events/' + ev.id)
    await screen.findByText('Prize Cup')
    await userEvent.click(screen.getByTestId('event-tab-organizers'))
    expect(screen.getByTestId('registered-team-count')).toHaveTextContent('8 (minimum 8)')
    expect(screen.queryByTestId('min-team-warning')).not.toBeInTheDocument()
    expectOrganizerControls()
  })

  it('hides the warning, threshold panel and organizer controls from non-organizers', async () => {
    const ev = await seedEvent('someone-else')
    await seedTeams(ev.id, 2, 0)
    renderEvent('/events/' + ev.id, true, 'someone-else')
    await screen.findByText('Prize Cup')
    await openPrizesAccordion()
    expect(screen.getByTestId('competition-rules-block')).toBeInTheDocument()
    expect(screen.queryByTestId('organizer-threshold-panel')).not.toBeInTheDocument()
    expect(screen.queryByTestId('min-team-warning')).not.toBeInTheDocument()
    expect(screen.queryByTestId('edit-rules-button')).not.toBeInTheDocument()
    expect(screen.queryByTestId('cancel-event-button')).not.toBeInTheDocument()
    expect(screen.queryByTestId('restore-event-button')).not.toBeInTheDocument()
  })

  it('Edit Rules reopens the rules form prefilled for the same event and saves updated rules', async () => {
    const ev = await seedEvent()
    renderEvent('/events/' + ev.id)
    await screen.findByText('Prize Cup')
    await userEvent.click(screen.getByTestId('event-tab-organizers'))
    await userEvent.click(await screen.findByTestId('edit-rules-button'))
    const form = await screen.findByTestId('edit-rules-form')
    expect(within(form).getByRole('radio', { name: 'Mixed' })).toHaveAttribute('aria-checked', 'true')
    expect(within(form).getByLabelText('Male teams')).toHaveValue(10)
    expect(within(form).getByLabelText('Female teams')).toHaveValue(6)
    expect(within(form).getByTestId('prize-percent-50')).toHaveAttribute('aria-checked', 'true')

    await userEvent.click(within(form).getByTestId('prize-percent-70'))
    const male = within(form).getByLabelText('Male teams')
    await userEvent.clear(male)
    await userEvent.type(male, '12')
    await userEvent.click(within(form).getByRole('button', { name: 'Save rules' }))

    await waitFor(async () => {
      const stored = await db.events.get(ev.id)
      expect(stored?.competition_rules).toMatchObject({ gender_division: 'mixed', male_team_count: 12, female_team_count: 6, prize_percent: 70 })
    })
    expect(await db.events.count()).toBe(1)
    await waitFor(() => expect(screen.queryByTestId('edit-rules-form')).not.toBeInTheDocument())
    expect(screen.getAllByTestId('prize-pool-total')[0]).toHaveTextContent('70% of collected entry fees')
  })

  it('Edit Rules blocks invalid rules and keeps the saved rules', async () => {
    const ev = await seedEvent()
    renderEvent('/events/' + ev.id)
    await screen.findByText('Prize Cup')
    await userEvent.click(screen.getByTestId('event-tab-organizers'))
    await userEvent.click(await screen.findByTestId('edit-rules-button'))
    const form = await screen.findByTestId('edit-rules-form')
    const male = within(form).getByLabelText('Male teams')
    await userEvent.clear(male)
    await userEvent.type(male, '0')
    await userEvent.click(within(form).getByRole('button', { name: 'Save rules' }))
    expect(await within(form).findByText(/Male team count must be a whole number/)).toBeInTheDocument()
    expect((await db.events.get(ev.id))?.competition_rules).toMatchObject({ male_team_count: 10 })
  })

  it('Edit Rules works for an event that has no rules yet', async () => {
    const ev = await seedEvent(TEST_USER_ID, null)
    renderEvent('/events/' + ev.id)
    await screen.findByText('Prize Cup')
    await userEvent.click(screen.getByTestId('event-tab-organizers'))
    await userEvent.click(await screen.findByTestId('edit-rules-button'))
    const form = await screen.findByTestId('edit-rules-form')
    await userEvent.click(within(form).getByRole('radio', { name: 'All Female' }))
    await userEvent.type(within(form).getByLabelText('Female teams'), '6')
    await userEvent.type(within(form).getByLabelText('Female min players'), '7')
    await userEvent.type(within(form).getByLabelText('Female max players'), '8')
    await userEvent.click(within(form).getByRole('button', { name: 'Save rules' }))
    await waitFor(async () => {
      expect((await db.events.get(ev.id))?.competition_rules).toMatchObject({ gender_division: 'all_female', female_team_count: 6, prize_percent: 50 })
    })
  })

  it('Cancel Event needs confirmation, soft-cancels, and the organizer can restore it', async () => {
    const ev = await seedEvent()
    await seedTeams(ev.id, 3, 1)
    renderEvent('/events/' + ev.id)
    await screen.findByText('Prize Cup')
    await userEvent.click(screen.getByTestId('event-tab-organizers'))

    await userEvent.click(await screen.findByTestId('cancel-event-button'))
    const modal = await screen.findByTestId('cancel-event-modal')
    expect(modal).toHaveTextContent('Cancel this event?')
    expect((await db.events.get(ev.id))?.status).toBe('open')

    await userEvent.click(within(modal).getByTestId('cancel-event-dismiss'))
    await waitFor(() => expect(screen.queryByTestId('cancel-event-modal')).not.toBeInTheDocument())
    expect((await db.events.get(ev.id))?.status).toBe('open')

    await userEvent.click(screen.getByTestId('cancel-event-button'))
    await userEvent.click(within(await screen.findByTestId('cancel-event-modal')).getByTestId('cancel-event-confirm'))
    await waitFor(async () => expect((await db.events.get(ev.id))?.status).toBe('cancelled'))
    const cancelled = await db.events.get(ev.id)
    expect(cancelled).toBeTruthy()
    expect(cancelled?.deleted_at).toBeNull()
    expect(await db.events.count()).toBe(1)
    expect(await screen.findByTestId('event-cancelled-notice')).toHaveTextContent('This event has been cancelled.')
    expect(screen.queryByTestId('min-team-warning')).not.toBeInTheDocument()
    expect(screen.queryByTestId('cancel-event-button')).not.toBeInTheDocument()

    await userEvent.click(screen.getByTestId('restore-event-button'))
    await waitFor(async () => expect((await db.events.get(ev.id))?.status).toBe('open'))
    await waitFor(() => expect(screen.queryByTestId('event-cancelled-notice')).not.toBeInTheDocument())
    expect(screen.getByTestId('cancel-event-button')).toBeInTheDocument()
  })

  it('non-organizers see the cancelled notice but never Restore Event', async () => {
    const ev = await seedEvent('someone-else')
    await db.events.update(ev.id, { status: 'cancelled' })
    renderEvent('/events/' + ev.id, true, 'someone-else')
    await screen.findByText('Prize Cup')
    expect(await screen.findByTestId('event-cancelled-notice')).toBeInTheDocument()
    expect(screen.queryByTestId('restore-event-button')).not.toBeInTheDocument()
    expect(screen.queryByTestId('edit-rules-button')).not.toBeInTheDocument()
  })
})
