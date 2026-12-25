import { screen, within } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'

/** Opens the Start-a-game court picker and selects a pre-seeded Lagos court (default: Rowe Park). */
export async function pickCourt(user: UserEvent, name = 'Rowe Park Sports Centre, Yaba', fieldTestId = 'court-picker-field') {
  await user.click(await screen.findByTestId(fieldTestId))
  const sheet = await screen.findByTestId('court-picker-sheet')
  const option = within(sheet).getAllByTestId('court-picker-option')
    .find((b) => b.textContent?.includes(name))
  if (!option) throw new Error('Court not listed in picker: ' + name)
  await user.click(option)
}
