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
    expect(screen.getByLabelText('Female teams')).toHaveClass('min-h-[36px]')
  })

  it('replaces the fixed naira prize inputs with a 32px 50%/70% prize share selector defaulting to 50%', async () => {
    render(<Harness />)
    await userEvent.click(screen.getByRole('radio', { name: 'Mixed' }))
    for (const id of ['male-prize-winner', 'male-prize-runner-up', 'female-prize-winner', 'female-prize-runner-up']) {
      expect(document.getElementById(id)).toBeNull()
    }
    expect(screen.queryByText('Male prize pool')).not.toBeInTheDocument()
    expect(screen.queryByText('Female prize pool')).not.toBeInTheDocument()
    const fifty = screen.getByTestId('prize-percent-50')
    const seventy = screen.getByTestId('prize-percent-70')
    expect(fifty).toHaveClass('min-h-[32px]')
    expect(seventy).toHaveClass('min-h-[32px]')
    expect(fifty).toHaveAttribute('aria-checked', 'true')
    expect(fifty).toHaveClass('bg-brand-fill')
    await userEvent.click(seventy)
    expect(seventy).toHaveAttribute('aria-checked', 'true')
    expect(fifty).toHaveAttribute('aria-checked', 'false')
    await userEvent.click(fifty)
    expect(fifty).toHaveAttribute('aria-checked', 'true')
  })

  it('keeps example placeholders on fields without a prefix', async () => {
    render(<Harness />)
    await userEvent.click(screen.getByRole('radio', { name: 'Mixed' }))
    expect(screen.getByLabelText('Male teams')).toHaveAttribute('placeholder', 'e.g. 10')
    expect(screen.getByLabelText('Male min players')).toHaveAttribute('placeholder', 'e.g. 7')
    expect(screen.getByLabelText('Male max players')).toHaveAttribute('placeholder', 'e.g. 10')
    expect(screen.getByLabelText('Female min players')).toHaveAttribute('placeholder', 'e.g. 7')
    expect(screen.getByLabelText('Female max players')).toHaveAttribute('placeholder', 'e.g. 10')
  })

  it('removes ambiguous global roster fields in favor of male/female min and max inputs', async () => {
    render(<Harness />)
    await userEvent.click(screen.getByRole('radio', { name: 'Mixed' }))
    expect(screen.queryByLabelText('Required players per team')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Minimum female players per team')).not.toBeInTheDocument()
  })
})
