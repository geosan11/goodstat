import { beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../App'
import { createEventLocal, db, registerForEventLocal, updateRegistrationPaymentLocal } from '../db/dexie'
import { signInForTest, TEST_USER_ID } from '../test/signedIn'
import type { CompetitionRules } from '../lib/types'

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

// 3 paid × ₦30,000 = ₦90,000 collected; 50% prize pool = ₦45,000. 4 registered in total.
async function seed(host: string) {
  const ev = await createEventLocal({
    host_user_id: host,
    title: 'Private Figures Cup',
    court_name: 'Rowe Park',
    event_date: new Date().toISOString(),
    registration_fee_ngn: 30000,
    max_players: 16,
    competition_rules: rules,
  })
  for (let i = 0; i < 4; i++) {
    const reg = await registerForEventLocal({
      event_id: ev.id, user_id: 'team-user-' + i, player_name: 'Team ' + (i + 1),
      jersey_size: 'L', preferred_position: 1,
    })
    if (i < 3) await updateRegistrationPaymentLocal({ registration_id: reg.id, payment_status: 'paid', actorUserId: host })
  }
  return ev
}

function open(path: string) {
  window.history.pushState({}, '', path)
  return render(<App />)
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
    const user = userEvent.setup()
    const ev = await seed('someone-else')
    open('/events/' + ev.id)
    await screen.findByTestId('competition-rules-block')

    expectHidden()
    expect(screen.getByText('₦30,000')).toBeInTheDocument()
    expect(screen.getByTestId('private-prize-terms')).toHaveTextContent('Prize pool: 50% of entry fees · Winner 70% / Runner-up 30%')
    expect(screen.getByTestId('rules-custom')).toHaveTextContent('Bring two jerseys.')
    const form = screen.getByTestId('player-register-form')
    expect(within(form).getByRole('button', { name: 'Register & Get Pass (₦30,000)' })).toBeEnabled()

    for (const tab of ['bracket', 'roster', 'organizers', 'checklist']) {
      await user.click(screen.getByTestId('event-tab-' + tab))
      expectHidden()
    }
  })

  it('shows payment figures and live prize amounts to the host', async () => {
    const user = userEvent.setup()
    const ev = await seed(TEST_USER_ID)
    open('/events/' + ev.id)
    expect(await screen.findByTestId('prize-pool-collected')).toHaveTextContent('₦90,000')
    expect(screen.getByTestId('prize-pool-total')).toHaveTextContent('₦45,000')
    expect(screen.getByText('₦90,000 collected')).toBeInTheDocument()
    expect(screen.getByText(/3\/4 paid/)).toBeInTheDocument()
    expect(screen.getByText('4/16 spots')).toBeInTheDocument()
    expect(screen.getByTestId('paid-teams-count')).toHaveTextContent('3/16 Teams Paid')
    await user.click(screen.getByTestId('event-tab-roster'))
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
    open('/events/' + ev.id)
    await screen.findByTestId('organizer-threshold-panel')
    expectHidden()
    expect(screen.queryByTestId('registered-team-count')).not.toBeInTheDocument()
    expect(screen.getByTestId('edit-rules-button')).toBeInTheDocument()
  })

  it('hides payment figures on event list cards for non-hosts and shows them on hosted events', async () => {
    const other = await seed('someone-else')
    open('/events')
    const card = await screen.findByTestId('event-card-' + other.id)
    await waitFor(() => expect(card).toHaveTextContent('₦30,000'))
    expect(card).not.toHaveTextContent('₦90,000')
    expect(card).not.toHaveTextContent('3 paid')
    expect(card).not.toHaveTextContent('4/16 spots')
    expect(card).not.toHaveTextContent('pool')
    cleanup()

    await db.delete()
    await db.open()
    signInForTest()
    const mine = await seed(TEST_USER_ID)
    open('/events')
    const hostCard = await screen.findByTestId('event-card-' + mine.id)
    await waitFor(() => expect(hostCard).toHaveTextContent('₦90,000'))
    expect(hostCard).toHaveTextContent('3 paid')
    expect(hostCard).toHaveTextContent('4/16 spots')
  })
})
