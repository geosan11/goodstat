import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

/** Pick an option from a CustomSelect (replaces native select + userEvent.selectOptions). */
export async function chooseCustomOption(
  trigger: HTMLElement,
  match: { value?: string; label?: string | RegExp },
  user = userEvent.setup(),
) {
  await user.click(trigger)
  const list = await screen.findByRole('listbox')
  const options = within(list).getAllByRole('option')
  const opt = options.find((o) =>
    match.value !== undefined
      ? o.getAttribute('data-value') === match.value
      : typeof match.label === 'string'
        ? (o.textContent ?? '').trim() === match.label
        : match.label!.test((o.textContent ?? '').trim()),
  )
  if (!opt) throw new Error('CustomSelect option not found: ' + JSON.stringify(match))
  await user.click(opt)
}
