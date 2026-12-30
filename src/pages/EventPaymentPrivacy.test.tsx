import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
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
  custom_rules: 'Bring two jerseys.',
}

const FAKE_USER = { id: TEST_USER_ID, email: 'baller@example.com' } as unknown as User
const FAKE_SESSION = null as unknown as Session

function makeAuth(signedIn = true) {
  const auth = {
    configured: true,
    loading: false,
    session: FAKE_SESSION,
    user: signedIn ? FAKE_USER : null,
    signInWithPassword: async () => null,
    signUpWithPassword: async () => null,
    sendMagicLink: async () => null,
    signInWithGoogle: async () => null,
    signOut: async () => {},
  }
  return auth
}

function renderEvent(path: string, signedIn = true) {
  return render(
    <AuthContext.Provider value={makeAuth(signedIn)}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/events/:eventId" element={<EventDetailPage />} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}

async function seed(host: string) {
  return createEventLocal({
    host_user_id: host,
    title: 'Private Figures Cup',
    court_name: 'Rowe Park',
    event_date: new Date().toISOString(),
    registration_fee_ngn: 30000,
    max_players: 16,
    competition_rules: rules,
  }).then(async (ev) => {
    for (let i = 0; i < 4; i++) {
      const reg = await registerForEventLocal({
        event_id: ev.id, user_id: 'team-user-' + i, player_name: 'Team ' + (i + 1),
        jersey_size: 'L', preferred_position: 1,
      })
      if (i < 3) await updateRegistrationPaymentLocal({ registration_id: reg.id, payment_status: 'paid', actorUserId: host })
    }
    return ev
  })
}

async function openRulesAccordion() {
  const summary = (await screen.findByTestId('event-rules-accordion')).querySelector('summary')!
  await userEvent.click(summary)
  await screen.findByTestId('competition-rules-block')
}

function expectHidden() {
  const text = document.body.textContent ?? ''
  for (const secret of ['₦90,000', '₦45,000', '4/16 spots', '3/4 paid', 'Teams Paid', 'paid teams', 'Paid (3)', 'All (4)', 'Pending (1)']) {
    expect(text).not.toContain(secret)
  }
  expect(screen.queryByTestId('live-prize-pool')).not.toBeInTheDocument()
  expect(screen.queryByTestId('dynamic-prize-pot')).not.toBeInTheDocument()
  expect(screen.queryByTestId('paid-teams-count')).not.toBeInTheDocument()
}

beforeEach(async () => {
  await db.delete()
  await db.open()
  localStorage.clear()
  sessionStorage.clear()
  signInForTest()
})

describe('event payment figures are visible only to the host', () => {
  it('hides payment figures from a non-host on every event tab, while keeping price, rules and registration', async () => {
    const ev = await seed('someone-else')
    renderEvent('/events/' + ev.id)
    await screen.findByText('Private Figures Cup')

    await openRulesAccordion()

    expectHidden()
    expect(screen.getByText('₦30,000')).toBeInTheDocument()
    expect(screen.getByTestId('private-prize-terms')).toHaveTextContent('Prize pool: 50% of entry fees · Winner 70% / Runner-up 30%')
    expect(screen.getByTestId('rules-custom')).toHaveTextContent('Bring two jerseys.')

    const registerBtn = screen.getByTestId('entry-team-register-btn')
    expect(registerBtn).toHaveTextContent('Register Team · ₦30,000')
    expect(registerBtn).toBeEnabled()

    for (const tab of ['roster']) {
      await userEvent.click(screen.getByTestId('event-tab-' + tab))
      expectHidden()
    }
  })

  it('shows payment figures and live prize amounts to the host', async () => {
    const ev = await seed(TEST_USER_ID)
    renderEvent('/events/' + ev.id)
    await screen.findByText('Private Figures Cup')

    const prizes = await screen.findByTestId('event-prizes-accordion')
    await userEvent.click(prizes.querySelector('summary')!)
    const collected = screen.getAllByTestId('prize-pool-collected')[0]
    expect(collected).toHaveTextContent('₦90,000')
    expect(screen.getAllByTestId('prize-pool-total')[0]).toHaveTextContent('₦45,000')

    await userEvent.click(screen.getByTestId('event-tab-roster'))
    expect(screen.getByRole('button', { name: 'Paid (3)' })).toBeInTheDocument()
  })

  it('hides aggregate payment figures from an accepted co-organizer but keeps their edit controls', async () => {
    const ev = await seed('someone-else')
    const ts = new Date().toISOString()
    await db.event_organizers.put({
      id: 'org-co', event_id: ev.id, host_user_id: 'someone-else', invitee_user_id: TEST_USER_ID,
      invitee_name: 'Co', invitee_contact: '', role: 'co_organizer', invite_status: 'accepted',
      deleted_at: null, created_at: ts, updated_at: ts,
    } as never)
    renderEvent('/events/' + ev.id)
    await screen.findByText('Private Figures Cup')
    await openRulesAccordion()

    expectHidden()
    await userEvent.click(screen.getByTestId('event-tab-organizers'))
    expect(screen.queryByTestId('registered-team-count')).not.toBeInTheDocument()
    expect(screen.getByTestId('edit-rules-button')).toBeInTheDocument()
  })
})
