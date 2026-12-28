import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { FollowButton } from '../components/FollowButton'
import { PlayerStatsPage } from '../pages/PlayerStatsPage'
import { db, followTargetLocal, getLocalUserId } from '../db/dexie'
import { followTargetUserId, targetFollowsViewer } from './followsAndAlerts'

beforeEach(async () => {
  await db.delete()
  await db.open()
  localStorage.clear()
})

const renderPlayer = (key: string) => render(
  <AuthProvider>
    <MemoryRouter initialEntries={['/players/' + encodeURIComponent(key)]}>
      <Routes>
        <Route path="/players/:playerId" element={<PlayerStatsPage />} />
      </Routes>
    </MemoryRouter>
  </AuthProvider>,
)

describe('follow back helpers', () => {
  it('resolves the user behind player and organizer targets only', () => {
    expect(followTargetUserId('player', 'u:alice')).toBe('alice')
    expect(followTargetUserId('player', 'n:guest')).toBeNull()
    expect(followTargetUserId('organizer', 'alice')).toBe('alice')
    expect(followTargetUserId('court', 'rowe park')).toBeNull()
    expect(followTargetUserId('team', 't1')).toBeNull()
  })

  it('detects when the target user follows the viewer, ignoring deleted follows and self', () => {
    const follows = [
      { follower_user_id: 'alice', target_type: 'player' as const, target_id: 'u:bob', deleted_at: null },
      { follower_user_id: 'carol', target_type: 'organizer' as const, target_id: 'bob', deleted_at: null },
      { follower_user_id: 'dan', target_type: 'player' as const, target_id: 'u:bob', deleted_at: '2026-12-01T00:00:00.000Z' },
    ]
    expect(targetFollowsViewer(follows, 'bob', 'player', 'u:alice')).toBe(true)
    expect(targetFollowsViewer(follows, 'bob', 'organizer', 'carol')).toBe(true)
    expect(targetFollowsViewer(follows, 'bob', 'player', 'u:dan')).toBe(false)
    expect(targetFollowsViewer(follows, 'bob', 'player', 'u:bob')).toBe(false)
    expect(targetFollowsViewer(follows, 'bob', 'player', 'n:guest')).toBe(false)
  })
})

describe('Follow back button', () => {
  it('shows plain Follow when neither user follows the other', async () => {
    await getLocalUserId(null)
    render(<AuthProvider><FollowButton targetType="player" targetId="u:alice" label="Alice" /></AuthProvider>)
    const btn = await screen.findByTestId('follow-player')
    await waitFor(() => expect(btn).not.toBeDisabled())
    expect(btn).toHaveTextContent('Follow Player')
    expect(btn).toHaveAttribute('data-follow-back', 'false')
  })

  it('shows Follow back when the other user follows you, and becomes Following after click', async () => {
    const me = await getLocalUserId(null)
    await followTargetLocal({ follower_user_id: 'alice', target_type: 'player', target_id: 'u:' + me, target_label: null })
    render(<AuthProvider><FollowButton targetType="player" targetId="u:alice" label="Alice" /></AuthProvider>)
    const btn = await screen.findByTestId('follow-player')
    await waitFor(() => expect(btn).toHaveTextContent('Follow back'))
    await userEvent.click(btn)
    await waitFor(() => expect(btn).toHaveAttribute('data-following', 'true'))
    expect(btn).toHaveTextContent('Following Player')
    expect(btn).not.toHaveTextContent('Follow back')
    const mine = await db.user_follows.where('follower_user_id').equals(me).toArray()
    expect(mine.some((f) => f.target_type === 'player' && f.target_id === 'u:alice' && !f.deleted_at)).toBe(true)
  })

  it('shows Follow back on an organizer follow button when that organizer follows you', async () => {
    const me = await getLocalUserId(null)
    await followTargetLocal({ follower_user_id: 'org-1', target_type: 'organizer', target_id: me, target_label: null })
    render(<AuthProvider><FollowButton compact targetType="organizer" targetId="org-1" label="organizer" /></AuthProvider>)
    await waitFor(() => expect(screen.getByTestId('follow-organizer')).toHaveTextContent('Follow back'))
  })

  it('shows Following for a mutual follow on both sides', async () => {
    const me = await getLocalUserId(null)
    await followTargetLocal({ follower_user_id: 'alice', target_type: 'player', target_id: 'u:' + me, target_label: null })
    await followTargetLocal({ follower_user_id: me, target_type: 'player', target_id: 'u:alice', target_label: null })
    render(<AuthProvider><FollowButton targetType="player" targetId="u:alice" label="Alice" /></AuthProvider>)
    const btn = await screen.findByTestId('follow-player')
    await waitFor(() => expect(btn).toHaveAttribute('data-following', 'true'))
    expect(btn).toHaveTextContent('Following Player')
    expect(btn).not.toHaveTextContent('Follow back')
    // The other side: Alice viewing me sees Following too.
    const follows = await db.user_follows.toArray()
    expect(targetFollowsViewer(follows, 'alice', 'player', 'u:' + me)).toBe(true)
  })

  it('never shows Follow back for courts, teams or guest players', async () => {
    const me = await getLocalUserId(null)
    await followTargetLocal({ follower_user_id: 'alice', target_type: 'player', target_id: 'u:' + me, target_label: null })
    render(<AuthProvider><FollowButton targetType="player" targetId="n:guest" label="Guest" /></AuthProvider>)
    const btn = await screen.findByTestId('follow-player')
    await waitFor(() => expect(btn).not.toBeDisabled())
    expect(btn).toHaveTextContent('Follow Player')
  })

  it('shows Follow back on the profile page of a user who follows you', async () => {
    const me = await getLocalUserId(null)
    await followTargetLocal({ follower_user_id: 'alice', target_type: 'player', target_id: 'u:' + me, target_label: 'Me' })
    renderPlayer('u:alice')
    const btn = await screen.findByTestId('follow-player')
    await waitFor(() => expect(btn).toHaveTextContent('Follow back'))
    await userEvent.click(btn)
    await waitFor(() => expect(btn).toHaveTextContent('Following Player'))
  })
})
