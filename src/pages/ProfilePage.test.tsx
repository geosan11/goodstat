import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { ProfilePage } from './ProfilePage'
import { db, getLocalUserId, saveProfileLocal } from '../db/dexie'

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  localStorage.clear()
})
afterEach(() => cleanup())

const ts = new Date(2026, 11, 10, 12).toISOString()

describe('ProfilePage', () => {
  it('renders the upgraded identity card with Playstyle Tag, mini PPG/RPG/APG/FG% strip, and progressive disclosure rows', async () => {
    const uid = await getLocalUserId(null)
    await saveProfileLocal({
      id: uid,
      handle: 'sanni_g',
      display_name: 'Sanni George',
      position: 'SG',
      jersey_number: 11,
      height_cm: 185,
      bio: null,
      avatar_url: null,
      plan_tier: 'free',
      subscription_status: 'free',
      paystack_customer_code: null,
      paystack_subscription_code: null,
      subscription_updated_at: null,
      created_at: ts,
      updated_at: ts,
    })

    await db.games.add({
      id: 'g1', created_by: uid, team_id: null, title: 'Rowe Run', court_name: 'Rowe Park',
      played_at: ts, status: 'completed', home_score: 15, away_score: 10,
      home_label: 'Mainland', away_label: 'Island', created_at: ts, updated_at: ts,
    })
    await db.game_players.add({
      id: 'gp1', game_id: 'g1', user_id: uid, guest_name: 'Sanni George', side: 'home',
      jersey_number: 11, created_at: ts, updated_at: ts,
    })
    await db.game_players.add({
      id: 'gp2', game_id: 'g1', user_id: null, guest_name: 'Tunde', side: 'away',
      jersey_number: 7, created_at: ts, updated_at: ts,
    })
    // 2/3 from 3PT (66.7%), 3/4 from 2PT -> 5/7 FG (71.4%), 12 PTS, 4 REB, 3 AST
    const evs: Array<'fg3_made' | 'fg3_miss' | 'fg2_made' | 'fg2_miss' | 'reb_def' | 'ast'> = [
      'fg3_made', 'fg3_made', 'fg3_miss', 'fg2_made', 'fg2_made', 'fg2_made', 'fg2_miss',
      'reb_def', 'reb_def', 'reb_def', 'reb_def', 'ast', 'ast', 'ast',
    ]
    for (let i = 0; i < evs.length; i++) {
      await db.game_events.add({
        id: 'e' + i, client_id: 'c' + i, game_id: 'g1', game_player_id: 'gp1', recorded_by: uid,
        event_type: evs[i]!, period: 1, voided: false, occurred_at: ts, created_at: ts, updated_at: ts,
      })
    }

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/profile']}>
          <ProfilePage />
        </MemoryRouter>
      </AuthProvider>,
    )

    await screen.findAllByText('Sanni George')
    const card = screen.getByTestId('profile-identity-card')
    expect(within(card).getByTestId('profile-playstyle-tag')).toHaveTextContent('Sniper')
    expect(within(card).getByTestId('profile-player-stats-link')).toHaveAttribute('href', '/players/' + encodeURIComponent('u:' + uid))

    const strip = within(card).getByTestId('profile-mini-stats')
    expect(strip).toHaveTextContent('12.0')
    expect(strip).toHaveTextContent('4.0')
    expect(strip).toHaveTextContent('3.0')
    expect(strip).toHaveTextContent('71.4%')

    expect(screen.getByTestId('profile-alerts-disclosure')).toBeInTheDocument()
    expect(screen.getByTestId('profile-feedback-disclosure')).toBeInTheDocument()
  })
})
