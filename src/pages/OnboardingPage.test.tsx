import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { db } from '../db/dexie'
import { OnboardingPage } from './OnboardingPage'
import { registrationPrefillFromProfile } from '../lib/onboarding'
import { signInForTest } from '../test/signedIn'
import { TEST_USER_ID } from '../test/signedIn'

describe('OnboardingPage', () => {
  beforeEach(async () => {
    await db.delete()
    await db.open()
    signInForTest()
  })

  it('walks all 5 steps and saves the profile offline-first', async () => {
    const user = userEvent.setup()
    render(
      <AuthProvider>
      <MemoryRouter initialEntries={['/onboarding']}>
        <Routes>
          <Route path="/onboarding" element={<OnboardingPage />} />
          <Route path="/" element={<div>Home</div>} />
        </Routes>
      </MemoryRouter>
      </AuthProvider>,
    )

    expect(screen.getByText('1 of 5')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Player/ }))
    await user.click(screen.getByRole('button', { name: 'Continue' }))

    expect(screen.getByText('2 of 5')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Full name'), 'Ada Hoops')
    await user.type(screen.getByLabelText('Username'), 'ada_hoops')
    await user.click(screen.getByRole('button', { name: 'PG' }))
    await user.type(screen.getByLabelText('ft'), '6')
    await user.type(screen.getByLabelText('in'), '2')
    await user.type(screen.getByLabelText('Weight (kg)'), '84')
    await user.type(screen.getByLabelText('Jersey #'), '23')
    expect((screen.getByLabelText('cm') as HTMLInputElement).value).not.toBe('')
    await user.click(screen.getByRole('button', { name: 'Continue' }))

    expect(screen.getByText('3 of 5')).toBeInTheDocument()
    await user.type(screen.getByLabelText('City / Area'), 'Yaba')
    await user.type(screen.getByLabelText('Home court'), 'Rowe Park Sports Centre, Yaba')
    await user.click(screen.getByRole('button', { name: 'Continue' }))

    expect(screen.getByText('4 of 5')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Competitive' }))
    await user.click(screen.getByRole('button', { name: 'Track my stats' }))
    await user.click(screen.getByRole('button', { name: 'Play tournaments' }))
    await user.click(screen.getByRole('button', { name: 'Continue' }))

    expect(screen.getByText('5 of 5')).toBeInTheDocument()
    expect(screen.getByTestId('onboarding-summary')).toHaveTextContent('Ada Hoops')
    await user.click(screen.getByRole('button', { name: 'Enter goodStat' }))

    await waitFor(async () => {
      const rows = await db.profiles.toArray()
      expect(rows.length).toBeGreaterThan(0)
    })
    const saved = (await db.profiles.toArray())[0]
    expect(saved.display_name).toBe('Ada Hoops')
    expect(saved.handle).toBe('ada_hoops')
    expect(saved.position).toBe('PG')
    expect(saved.height_cm).toBe(188)
    expect(saved.weight_kg).toBe(84)
    expect(saved.jersey_number).toBe(23)
    expect(saved.role).toBe('player')
    expect(saved.state).toBe('Lagos')
    expect(saved.city).toBe('Yaba')
    expect(saved.home_court).toBe('Rowe Park Sports Centre, Yaba')
    expect(saved.skill_level).toBe('competitive')
    expect(saved.goals).toEqual(['Track my stats', 'Play tournaments'])
    expect(saved.onboarding_completed_at).toBeTruthy()
    expect(saved.id).toBeTruthy()
    void TEST_USER_ID

    const prefill = registrationPrefillFromProfile(saved)
    expect(prefill.playerName).toBe('Ada Hoops')
    expect(prefill.preferredPosition).toBe(1)
    expect(prefill.homeCourt).toBe('Rowe Park Sports Centre, Yaba')
    expect(prefill.jerseyNumber).toBe(23)
  })
})
