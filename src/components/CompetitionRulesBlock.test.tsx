import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { CompetitionRulesBlock } from './CompetitionRulesBlock'
import type { CompetitionRules } from '../lib/types'

const base: CompetitionRules = {
  gender_division: 'mixed',
  male_team_count: 10,
  male_min_players: 5,
  male_max_players: 10,
  female_team_count: 6,
  female_min_players: 5,
  female_max_players: 8,
  roster_size: 10,
  min_female_players: 0,
  coach_counts_toward_cap: false,
  prize_percent: 50,
  custom_rules: 'No zone defence.\n  Keep the indent.',
}

describe('CompetitionRulesBlock', () => {
  it('renders nothing for legacy events without rules', () => {
    const { container } = render(<CompetitionRulesBlock showPaymentFigures rules={undefined} />)
    expect(container).toBeEmptyDOMElement()
    const second = render(<CompetitionRulesBlock showPaymentFigures rules={null} />)
    expect(second.container).toBeEmptyDOMElement()
  })

  it('renders mixed rules with both divisions, the live percentage prize pool and verbatim custom rules', () => {
    // 10 male vs 6 female of ₦160,000 collected at 50% = ₦80,000 pool → ₦50,000 male / ₦30,000 female.
    render(<CompetitionRulesBlock showPaymentFigures rules={base} collectedEntryFeesNgn={160000} />)
    expect(screen.getByTestId('rules-division')).toHaveTextContent('Mixed')
    expect(screen.getByTestId('rules-male-teams')).toHaveTextContent('10 teams')
    expect(screen.getByTestId('rules-male-roster')).toHaveTextContent('5–10 players')
    expect(screen.getByTestId('rules-female-teams')).toHaveTextContent('6 teams')
    expect(screen.getByTestId('rules-female-roster')).toHaveTextContent('5–8 players')
    expect(screen.getByTestId('rules-coach')).toHaveTextContent('Coach excluded from cap')
    expect(screen.getByTestId('prize-pool-total')).toHaveTextContent('50% of collected entry fees')
    expect(screen.getByTestId('prize-pool-total')).toHaveTextContent('₦80,000')
    expect(screen.getByTestId('prize-pool-collected')).toHaveTextContent('₦160,000')
    expect(screen.getByTestId('male-division-total')).toHaveTextContent('₦50,000')
    expect(screen.getByTestId('male-winner')).toHaveTextContent('₦35,000')
    expect(screen.getByTestId('male-runner-up')).toHaveTextContent('₦15,000')
    expect(screen.getByTestId('female-division-total')).toHaveTextContent('₦30,000')
    expect(screen.getByTestId('female-winner')).toHaveTextContent('₦21,000')
    expect(screen.getByTestId('female-runner-up')).toHaveTextContent('₦9,000')
    const custom = screen.getByTestId('rules-custom')
    expect(custom.textContent).toBe('No zone defence.\n  Keep the indent.')
    expect(custom.className).toContain('whitespace-pre-wrap')
  })

  it('uses 70% when the organizer selected it and defaults legacy rules without prize_percent to 50%', () => {
    const { unmount } = render(<CompetitionRulesBlock showPaymentFigures rules={{ ...base, prize_percent: 70 }} collectedEntryFeesNgn={100000} />)
    expect(screen.getByTestId('prize-pool-total')).toHaveTextContent('70% of collected entry fees')
    expect(screen.getByTestId('prize-pool-total')).toHaveTextContent('₦70,000')
    unmount()
    const legacy = { ...base } as CompetitionRules
    delete legacy.prize_percent
    render(<CompetitionRulesBlock showPaymentFigures rules={legacy} collectedEntryFeesNgn={100000} />)
    expect(screen.getByTestId('prize-pool-total')).toHaveTextContent('50% of collected entry fees')
    expect(screen.getByTestId('prize-pool-total')).toHaveTextContent('₦50,000')
  })

  it('ignores legacy fixed prize amounts and shows ₦0 before any fees are collected', () => {
    render(<CompetitionRulesBlock showPaymentFigures rules={{ ...base, male_prize_winner_ngn: 500000, female_prize_winner_ngn: 300000 }} />)
    expect(screen.getByTestId('prize-pool-total')).toHaveTextContent('₦0')
    expect(screen.queryByText('₦500,000')).not.toBeInTheDocument()
    expect(screen.queryByText('₦300,000')).not.toBeInTheDocument()
  })

  it('renders all-male rules without female teams, minimum female players or female prizes', () => {
    render(<CompetitionRulesBlock showPaymentFigures rules={{ ...base, gender_division: 'all_male', min_female_players: 0, coach_counts_toward_cap: true }} collectedEntryFeesNgn={100000} />)
    expect(screen.getByTestId('rules-division')).toHaveTextContent('All Male')
    expect(screen.getByTestId('rules-male-teams')).toBeInTheDocument()
    expect(screen.queryByTestId('rules-female-teams')).not.toBeInTheDocument()
    expect(screen.queryByTestId('rules-min-female')).not.toBeInTheDocument()
    expect(screen.getByTestId('male-division-total')).toHaveTextContent('₦50,000')
    expect(screen.queryByTestId('female-prizes')).not.toBeInTheDocument()
    expect(screen.getByTestId('rules-coach')).toHaveTextContent('Coach counts toward cap')
  })

  it('renders all-female rules without male teams or male prizes', () => {
    render(<CompetitionRulesBlock showPaymentFigures rules={{ ...base, gender_division: 'all_female', min_female_players: 8 }} collectedEntryFeesNgn={100000} />)
    expect(screen.getByTestId('rules-division')).toHaveTextContent('All Female')
    expect(screen.queryByTestId('rules-male-teams')).not.toBeInTheDocument()
    expect(screen.getByTestId('rules-female-teams')).toHaveTextContent('6 teams')
    expect(screen.getByTestId('rules-female-roster')).toHaveTextContent('5–8 players')
    expect(screen.queryByTestId('male-prizes')).not.toBeInTheDocument()
    expect(screen.getByTestId('female-division-total')).toHaveTextContent('₦50,000')
  })

  it('uses no borders or dividers (spacing and surface only)', () => {
    render(<CompetitionRulesBlock showPaymentFigures rules={base} />)
    const block = screen.getByTestId('competition-rules-block')
    expect(block.className).toContain('card')
    expect(block.querySelectorAll('[class*="border"], hr')).toHaveLength(0)
  })
})
