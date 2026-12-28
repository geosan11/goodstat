import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PlayerShareCard } from './PlayerShareCard'

vi.mock('../lib/avatar', () => ({
  compressAvatar: async () => 'data:image/png;base64,abc',
}))

describe('PlayerShareCard', () => {
  it('shows the official logo, ft/in + cm, kg and rank panel', () => {
    render(
      <PlayerShareCard
        name="Ada Hoops"
        username="ada_hoops"
        jerseyNumber={23}
        position="PG"
        role="player"
        heightCm={188}
        weightKg={84}
        homeCourt="Rowe Park Sports Centre, Yaba"
        state="Lagos"
        courtRank={2}
        stateRank={5}
        ppg={12.4}
        rpg={6.1}
        apg={3.2}
      />,
    )
    expect(screen.getByTestId('share-card-logo')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'goodStat' })).toBeInTheDocument()
    expect(screen.getByTestId('share-card-measures')).toHaveTextContent('6\'2" · 188 cm')
    expect(screen.getByTestId('share-card-measures')).toHaveTextContent('84 kg')
    expect(screen.getByTestId('share-card-ranks')).toHaveTextContent('Court rank')
    expect(screen.getByTestId('share-card-ranks')).toHaveTextContent('#2')
    expect(screen.getByTestId('share-card-ranks')).toHaveTextContent('State rank')
  })

  it('uploads a photo and reports the compressed data URL', async () => {
    const user = userEvent.setup()
    const onPhoto = vi.fn()
    render(<PlayerShareCard name="Ada Hoops" onPhoto={onPhoto} />)
    const file = new File(['img'], 'ada.png', { type: 'image/png' })
    await user.upload(screen.getByLabelText('Player photo file'), file)
    expect(onPhoto).toHaveBeenCalledWith('data:image/png;base64,abc')
  })
})
