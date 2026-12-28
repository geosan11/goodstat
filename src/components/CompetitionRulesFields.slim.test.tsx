import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { CompetitionRulesFields } from './CompetitionRulesFields'
import { EMPTY_COMPETITION_RULES_DRAFT } from '../lib/competitionRules'

function Harness() {
  const [draft, setDraft] = useState(EMPTY_COMPETITION_RULES_DRAFT)
  return <CompetitionRulesFields value={draft} errors={{}} onChange={setDraft} />
}

describe('CompetitionRulesFields slimmer controls and prize placeholders', () => {
  it('renders gender division buttons at 32px and number inputs at 36px', async () => {
    render(<Harness />)
    for (const name of ['All Female', 'All Male', 'Mixed']) {
      expect(screen.getByRole('radio', { name })).toHaveClass('min-h-[32px]')
      expect(screen.getByRole('radio', { name })).not.toHaveClass('min-h-11')
    }
    await userEvent.click(screen.getByRole('radio', { name: 'Mixed' }))
    expect(screen.getByLabelText('Male teams')).toHaveClass('min-h-[36px]')
    expect(document.getElementById('male-prize-winner')).toHaveClass('min-h-[36px]')
  })

  it('does not show an "Optional" placeholder on ₦ prize inputs and pads past the prefix', async () => {
    render(<Harness />)
    await userEvent.click(screen.getByRole('radio', { name: 'Mixed' }))
    for (const id of ['male-prize-winner', 'male-prize-runner-up', 'female-prize-winner', 'female-prize-runner-up']) {
      const input = document.getElementById(id)!
      expect(input).not.toHaveAttribute('placeholder')
      expect(input).toHaveClass('pl-9')
      expect(input).not.toHaveClass('pl-7')
    }
    expect(screen.queryByPlaceholderText('Optional')).not.toBeInTheDocument()
  })

  it('keeps example placeholders on fields without a prefix', async () => {
    render(<Harness />)
    await userEvent.click(screen.getByRole('radio', { name: 'Mixed' }))
    expect(screen.getByLabelText('Male teams')).toHaveAttribute('placeholder', 'e.g. 10')
    expect(screen.getByLabelText('Required players per team')).toHaveAttribute('placeholder', 'e.g. 8')
  })
})
