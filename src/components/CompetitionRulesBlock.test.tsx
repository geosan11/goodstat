import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { CompetitionRulesBlock } from './CompetitionRulesBlock'
import type { CompetitionRules } from '../lib/types'

const base: CompetitionRules = {
  gender_division: 'mixed',
  male_team_count: 10,
  female_team_count: 6,
  roster_size: 8,
  min_female_players: 2,
  coach_counts_toward_cap: false,
  male_prize_winner_ngn: 500000,
  male_prize_runner_up_ngn: 250000,
  female_prize_winner_ngn: 300000,
  female_prize_runner_up_ngn: 150000,
  custom_rules: 'No zone defence.\n  Keep the indent.',
}

describe('CompetitionRulesBlock', () => {
  it('renders nothing for legacy events without rules', () => {
    const { container } = render(<CompetitionRulesBlock rules={undefined} />)
    expect(container).toBeEmptyDOMElement()
    const second = render(<CompetitionRulesBlock rules={null} />)
    expect(second.container).toBeEmptyDOMElement()
  })

  it('renders mixed rules with both divisions, prizes in naira and verbatim custom rules', () => {
    render(<CompetitionRulesBlock rules={base} />)
    expect(screen.getByTestId('rules-division')).toHaveTextContent('Mixed')
    expect(screen.getByTestId('rules-male-teams')).toHaveTextContent('10 teams')
    expect(screen.getByTestId('rules-female-teams')).toHaveTextContent('6 teams')
    expect(screen.getByTestId('rules-roster-size')).toHaveTextContent('8')
    expect(screen.getByTestId('rules-min-female')).toHaveTextContent('2')
    expect(screen.getByTestId('rules-coach')).toHaveTextContent('Coach excluded from cap')
    expect(screen.getByTestId('male-prizes')).toHaveTextContent('₦500,000')
    expect(screen.getByTestId('male-prizes')).toHaveTextContent('₦250,000')
    expect(screen.getByTestId('female-prizes')).toHaveTextContent('₦300,000')
    expect(screen.getByTestId('female-prizes')).toHaveTextContent('₦150,000')
    const custom = screen.getByTestId('rules-custom')
    expect(custom.textContent).toBe('No zone defence.\n  Keep the indent.')
    expect(custom.className).toContain('whitespace-pre-wrap')
  })

  it('renders all-male rules without female teams, minimum female players or female prizes', () => {
    render(<CompetitionRulesBlock rules={{ ...base, gender_division: 'all_male', min_female_players: 0, coach_counts_toward_cap: true }} />)
    expect(screen.getByTestId('rules-division')).toHaveTextContent('All Male')
    expect(screen.getByTestId('rules-male-teams')).toBeInTheDocument()
    expect(screen.queryByTestId('rules-female-teams')).not.toBeInTheDocument()
    expect(screen.queryByTestId('rules-min-female')).not.toBeInTheDocument()
    expect(screen.getByTestId('male-prizes')).toBeInTheDocument()
    expect(screen.queryByTestId('female-prizes')).not.toBeInTheDocument()
    expect(screen.getByTestId('rules-coach')).toHaveTextContent('Coach counts toward cap')
  })

  it('renders all-female rules without male teams or male prizes', () => {
    render(<CompetitionRulesBlock rules={{ ...base, gender_division: 'all_female', min_female_players: 8 }} />)
    expect(screen.getByTestId('rules-division')).toHaveTextContent('All Female')
    expect(screen.queryByTestId('rules-male-teams')).not.toBeInTheDocument()
    expect(screen.getByTestId('rules-female-teams')).toHaveTextContent('6 teams')
    expect(screen.getByTestId('rules-min-female')).toHaveTextContent('8')
    expect(screen.queryByTestId('male-prizes')).not.toBeInTheDocument()
    expect(screen.getByTestId('female-prizes')).toBeInTheDocument()
  })

  it('uses no borders or dividers (spacing and surface only)', () => {
    render(<CompetitionRulesBlock rules={base} />)
    const block = screen.getByTestId('competition-rules-block')
    expect(block.className).toContain('card')
    expect(block.querySelectorAll('[class*="border"], hr')).toHaveLength(0)
  })
})
