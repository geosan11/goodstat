import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './auth/AuthProvider'
import { Layout } from './components/Layout'
import { HomePage } from './pages/HomePage'
import { StandingsPage } from './pages/StandingsPage'
import { TeamsPage } from './pages/TeamsPage'
import { GameLogPage } from './pages/GameLogPage'
import { AchievementsGridSection } from './components/AchievementsSection'
import { CelebrationToast } from './components/CelebrationToast'
import { LiveAlertsOptIn } from './components/LiveAlertsOptIn'
import { CourtPickerSheet } from './components/CourtPickerSheet'
import { clearCelebrations, enqueueCelebrationBatch, getCelebrationState } from './lib/celebrations'
import { dismissLiveAlertsPrompt, shouldShowLiveAlertsPrompt } from './lib/followsAndAlerts'
import { addGamePlayerLocal, createGameLocal, db, followTargetLocal, recordEventAndUpdateScoreLocal } from './db/dexie'
import type { EvaluatedAchievement } from './lib/achievements'

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('goodstat-onboarded', '1')
  clearCelebrations()
  await db.delete()
  await db.open()
})

afterEach(() => {
  cleanup()
  clearCelebrations()
})

describe('goodStat locked UI rules (Dec 26, 2026)', () => {
  it('applies >= 112px bottom-nav clearance class (page-scroll-pad) on main scrolling container', () => {
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route element={<Layout />}>
              <Route index element={<div>Content</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )
    const main = screen.getByTestId('app-main')
    expect(main.className).toContain('page-scroll-pad')
  })

  it('combines 2+ simultaneous unlocks into ONE summary celebration popup', () => {
    const item = enqueueCelebrationBatch([
      {
        kind: 'rank_up',
        title: 'You moved up the board!',
        subtitle: 'All Courts Leaderboard',
        boardLabel: 'All Courts Leaderboard',
        fromRank: 4,
        toRank: 2,
        delta: 2,
        isFirst: false,
      },
      {
        kind: 'achievement',
        achievementId: 'first_bucket',
        tier: 'bronze',
        icon: 'flame',
        title: 'First Bucket',
        description: 'Score your first points in a completed game.',
      },
    ])

    expect(item?.kind).toBe('summary')
    expect(getCelebrationState().queue).toHaveLength(0)

    render(
      <MemoryRouter>
        <CelebrationToast />
      </MemoryRouter>,
    )
    const toast = screen.getByTestId('celebration-toast')
    expect(toast).toHaveAttribute('data-kind', 'summary')
    expect(toast).toHaveTextContent('2 new milestones unlocked!')
    expect(screen.getByTestId('celebration-summary-list')).toHaveTextContent('First Bucket')
  })

  it('shows live-alerts prompt only once after the user first follows something', async () => {
    expect(shouldShowLiveAlertsPrompt(0)).toBe(false)
    expect(shouldShowLiveAlertsPrompt(1)).toBe(true)

    const { rerender } = render(<LiveAlertsOptIn mode="prompt" />)
    expect(screen.queryByTestId('live-alerts-optin')).not.toBeInTheDocument()

    await followTargetLocal({ follower_user_id: 'u1', target_type: 'court', target_id: 'rowe park' })
    rerender(<LiveAlertsOptIn mode="prompt" />)
    const card = await screen.findByTestId('live-alerts-optin')
    expect(card).toBeInTheDocument()

    await userEvent.click(screen.getByTestId('live-alerts-dismiss'))
    expect(shouldShowLiveAlertsPrompt(1)).toBe(false)
    expect(screen.queryByTestId('live-alerts-optin')).not.toBeInTheDocument()
    dismissLiveAlertsPrompt()
  })

  it('Games page collapses Start a game into one button and lists live game first', async () => {
    await createGameLocal({ created_by: 'u1', title: 'Old Final', court_name: 'Rowe Park', status: 'completed' })
    await createGameLocal({ created_by: 'u1', title: 'Active Run', court_name: 'Unilag', status: 'live' })

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/']}>
          <HomePage />
        </MemoryRouter>
      </AuthProvider>,
    )

    const toggle = await screen.findByTestId('start-game-toggle')
    expect(toggle).toBeInTheDocument()
    expect(screen.queryByLabelText('Game title')).not.toBeInTheDocument()

    const gameList = await screen.findByRole('list')
    const links = within(gameList).getAllByRole('link')
    expect(links[0]).toHaveTextContent('Active Run')
    expect(links[0]!.className).toContain('card-hero')

    await userEvent.click(toggle)
    expect(screen.getByLabelText('Game title')).toBeInTheDocument()
  })

  it('Live game keeps Pause visible and moves End & Share into the ⋯ overflow menu', async () => {
    const g = await createGameLocal({
      created_by: 'u1', title: 'Evening Run', court_name: 'Rowe Park', status: 'live',
    })
    await db.games.update(g.id, { clock_running: true, clock_anchor_at: new Date().toISOString() })
    await addGamePlayerLocal({ game_id: g.id, guest_name: 'Tunde', side: 'home' })

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/games/' + g.id]}>
          <Routes><Route path="/games/:gameId" element={<GameLogPage />} /></Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    expect(await screen.findByTestId('game-pause')).toBeInTheDocument()
    expect(screen.queryByTestId('game-end')).not.toBeInTheDocument()
    expect(screen.queryByTestId('open-share-card-btn')).not.toBeInTheDocument()

    await userEvent.click(screen.getByTestId('game-more-menu-toggle'))
    expect(screen.getByTestId('game-end')).toBeInTheDocument()
    expect(screen.getByTestId('open-share-card-btn')).toBeInTheDocument()
  })

  it('Standings moves court, date range, and player search into Filters sheet', async () => {
    const g = await createGameLocal({ created_by: 'u1', title: 'Run 1', court_name: 'Rowe Park', status: 'completed' })
    const p = await addGamePlayerLocal({ game_id: g.id, guest_name: 'Ann', side: 'home' })
    await recordEventAndUpdateScoreLocal({ game_id: g.id, game_player_id: p.id, event_type: 'fg2_made', recorded_by: 'u1' })

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/standings']}>
          <StandingsPage />
        </MemoryRouter>
      </AuthProvider>,
    )

    const filterBtn = await screen.findByTestId('standings-filters-toggle')
    expect(screen.queryByTestId('standings-filters-sheet')).not.toBeInTheDocument()

    await userEvent.click(filterBtn)
    const sheet = screen.getByTestId('standings-filters-sheet')
    expect(within(sheet).getByTestId('standings-player-search')).toBeInTheDocument()
    expect(within(sheet).getByRole('group', { name: 'Time range' })).toBeInTheDocument()
    expect(within(sheet).getByRole('group', { name: 'Court' })).toBeInTheDocument()

    await userEvent.click(within(sheet).getByRole('button', { name: '7d' }))
    expect(screen.getByTestId('standings-filters-count')).toHaveTextContent('1')
  })

  it('Teams moves Compare Players into its own Compare tab', async () => {
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/teams']}>
          <TeamsPage />
        </MemoryRouter>
      </AuthProvider>,
    )

    expect(screen.queryByTestId('season-player-compare')).not.toBeInTheDocument()
    await userEvent.click(screen.getByTestId('teams-tab-compare'))
    expect(await screen.findByTestId('season-player-compare')).toBeInTheDocument()
  })

  it('Achievements shows Next badge to unlock hero and reveals description on tap', async () => {
    const sample: EvaluatedAchievement[] = [
      {
        id: 'first_bucket',
        title: 'First Bucket',
        description: 'Score your first points.',
        category: 'scoring',
        tier: 'bronze',
        icon: 'flame',
        target: 1,
        current: 1,
        unit: 'pts',
        percent: 100,
        unlocked: true,
        unlockedAt: '2026-12-20T12:00:00.000Z',
      },
      {
        id: 'sharpshooter',
        title: 'Sharpshooter',
        description: 'Make 10 three-pointers.',
        category: 'scoring',
        tier: 'silver',
        icon: 'target',
        target: 10,
        current: 8,
        unit: '3PM',
        percent: 80,
        unlocked: false,
        unlockedAt: null,
      },
    ]

    render(<AchievementsGridSection achievements={sample} unlockedCount={1} totalCount={2} />)

    const hero = screen.getByTestId('achievements-next-hero')
    expect(hero).toHaveTextContent('Next badge to unlock')
    expect(hero).toHaveTextContent('Sharpshooter')

    expect(screen.queryByTestId('achievement-details')).not.toBeInTheDocument()
    const cards = screen.getAllByTestId('achievement-card')
    await userEvent.click(within(cards[0]!).getByRole('button'))
    expect(screen.getByTestId('achievement-details')).toHaveTextContent('Score your first points.')
  })

  it('Court picker shows Verified as a small tick icon instead of text pill', () => {
    render(<CourtPickerSheet open selectedName={null} onSelect={() => {}} onClose={() => {}} />)
    const pins = screen.getAllByTestId('court-verified-pin')
    expect(pins.length).toBeGreaterThan(0)
    expect(pins[0]).toHaveTextContent('✓')
    expect(pins[0]).not.toHaveTextContent('Verified')
  })
})
