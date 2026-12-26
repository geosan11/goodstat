import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import {
  clearCelebrations,
  dismissCelebration,
  enqueueCelebration,
  getCelebrationState,
} from './celebrations'
import { CelebrationToast } from '../components/CelebrationToast'

beforeEach(() => {
  clearCelebrations()
})
afterEach(() => {
  clearCelebrations()
  cleanup()
})

describe('celebration notification queue & toast', () => {
  it('queues notifications sequentially, deduplicates identical keys, and advances on dismiss', () => {
    const a = enqueueCelebration({
      kind: 'rank_up',
      title: 'You claimed #1!',
      subtitle: 'All Courts Leaderboard',
      boardLabel: 'All Courts Leaderboard',
      fromRank: 3,
      toRank: 1,
      delta: 2,
      isFirst: true,
    })
    const dup = enqueueCelebration({
      kind: 'rank_up',
      title: 'You claimed #1!',
      subtitle: 'All Courts Leaderboard',
      boardLabel: 'All Courts Leaderboard',
      fromRank: 3,
      toRank: 1,
      delta: 2,
      isFirst: true,
    })
    const b = enqueueCelebration({
      kind: 'achievement',
      achievementId: 'first-run',
      tier: 'bronze',
      icon: 'basketball',
      title: 'First Run',
      description: 'Complete your first logged game.',
    })

    expect(a).not.toBeNull()
    expect(dup).toBeNull()
    expect(b).not.toBeNull()
    expect(getCelebrationState().current?.kind).toBe('rank_up')
    expect(getCelebrationState().queue).toHaveLength(1)

    dismissCelebration()
    expect(getCelebrationState().current?.kind).toBe('achievement')
    expect(getCelebrationState().queue).toHaveLength(0)

    dismissCelebration()
    expect(getCelebrationState().current).toBeNull()
  })

  it('renders rank-up and achievement toasts one at a time and advances on manual dismiss', async () => {
    render(<MemoryRouter><CelebrationToast /></MemoryRouter>)
    expect(screen.queryByTestId('celebration-toast')).toBeNull()

    act(() => {
      enqueueCelebration({
        kind: 'rank_up',
        title: 'You entered the Top 3!',
        subtitle: 'Rowe Park',
        boardLabel: 'Rowe Park',
        fromRank: 5,
        toRank: 2,
        delta: 3,
        isFirst: false,
        actionTo: '/standings',
      })
      enqueueCelebration({
        kind: 'achievement',
        achievementId: 'scorer-20',
        tier: 'silver',
        icon: 'flame',
        title: '20-Piece',
        description: 'Drop 20+ points in a single game.',
        actionTo: '/players?pane=stats#achievements',
      })
    })

    const toast1 = await screen.findByTestId('celebration-toast')
    expect(toast1).toHaveAttribute('data-kind', 'rank_up')
    expect(toast1).toHaveTextContent('You entered the Top 3!')
    expect(toast1).toHaveTextContent('#5 → #2')
    expect(toast1).toHaveTextContent('▲ +3')
    expect(screen.getByTestId('celebration-queue-count')).toHaveTextContent('+1 more')

    await userEvent.click(screen.getByTestId('celebration-dismiss'))

    const toast2 = await screen.findByTestId('celebration-toast')
    expect(toast2).toHaveAttribute('data-kind', 'achievement')
    expect(toast2).toHaveTextContent('20-Piece')
    expect(toast2).toHaveTextContent('Silver')
  })
})
