import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { CustomSelect, type CustomSelectOption } from './CustomSelect'

const OPTS: CustomSelectOption[] = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Bravo', disabled: true },
  { value: 'c', label: 'Charlie', sublabel: 'Captain' },
  { value: 'd', label: 'Delta' },
]

function Harness({ initial = 'a', onChange, options = OPTS }: { initial?: string; onChange?: (v: string) => void; options?: CustomSelectOption[] }) {
  const [v, setV] = useState(initial)
  return (
    <div>
      <CustomSelect aria-label="Pick" value={v} onChange={(n) => { setV(n); onChange?.(n) }} options={options} name="pick" />
      <button type="button">Outside</button>
    </div>
  )
}

describe('CustomSelect', () => {
  it('renders a combobox trigger instead of a native select and opens a portalled listbox', async () => {
    const user = userEvent.setup()
    const { container } = render(<Harness />)
    expect(container.querySelector('select')).toBeNull()
    const trigger = screen.getByRole('combobox', { name: 'Pick' })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(trigger).toHaveTextContent('Alpha')
    expect(container.querySelector('input[type="hidden"][name="pick"]')).toHaveValue('a')
    await user.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    const list = screen.getByRole('listbox')
    expect(container.contains(list)).toBe(false)
    expect(list.parentElement).toBe(document.body)
    expect(within(list).getAllByRole('option')).toHaveLength(4)
    expect(within(list).getByRole('option', { name: 'Alpha' })).toHaveAttribute('aria-selected', 'true')
    expect(within(list).getByRole('option', { name: /Charlie/ })).toHaveTextContent('Captain')
  })

  it('selects an option on click and closes', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await user.click(screen.getByRole('combobox', { name: 'Pick' }))
    await user.click(screen.getByRole('option', { name: /Charlie/ }))
    expect(onChange).toHaveBeenCalledWith('c')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.getByRole('combobox', { name: 'Pick' })).toHaveTextContent('Charlie')
  })

  it('does not select a disabled option', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await user.click(screen.getByRole('combobox', { name: 'Pick' }))
    await user.click(screen.getByRole('option', { name: 'Bravo' }))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('listbox')).toBeInTheDocument()
  })

  it('supports keyboard navigation, skipping disabled options, and Enter to choose', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    const trigger = screen.getByRole('combobox', { name: 'Pick' })
    trigger.focus()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    // Starts on Alpha; ArrowDown skips disabled Bravo and lands on Charlie.
    await user.keyboard('{ArrowDown}')
    expect(trigger.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: /Charlie/ }).id)
    await user.keyboard('{End}')
    expect(trigger.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: 'Delta' }).id)
    await user.keyboard('{Home}')
    expect(trigger.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: 'Alpha' }).id)
    await user.keyboard('{ArrowUp}')
    expect(trigger.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: 'Alpha' }).id)
    await user.keyboard('{ArrowDown}{Enter}')
    expect(onChange).toHaveBeenCalledWith('c')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(trigger).toHaveFocus()
  })

  it('chooses with Space and closes with Escape without changing the value', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    const trigger = screen.getByRole('combobox', { name: 'Pick' })
    trigger.focus()
    await user.keyboard(' ')
    await user.keyboard('{ArrowDown}{Escape}')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
    await user.keyboard(' ')
    await user.keyboard('{End} ')
    expect(onChange).toHaveBeenCalledWith('d')
  })

  it('closes on click outside', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('combobox', { name: 'Pick' }))
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Outside' }))
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('renders group headings and a placeholder when nothing matches', async () => {
    const user = userEvent.setup()
    render(
      <CustomSelect
        aria-label="Grouped"
        value=""
        placeholder="Choose one"
        onChange={() => {}}
        options={[
          { value: 'h1', label: 'Home one', group: 'Home' },
          { value: 'a1', label: 'Away one', group: 'Away' },
        ]}
      />,
    )
    const trigger = screen.getByRole('combobox', { name: 'Grouped' })
    expect(trigger).toHaveTextContent('Choose one')
    await user.click(trigger)
    const list = screen.getByRole('listbox')
    expect(list).toHaveTextContent('Home')
    expect(list).toHaveTextContent('Away')
  })

  it('cannot be opened when disabled', async () => {
    const user = userEvent.setup()
    render(<CustomSelect aria-label="Off" value="a" onChange={() => {}} options={OPTS} disabled />)
    const trigger = screen.getByRole('combobox', { name: 'Off' })
    expect(trigger).toBeDisabled()
    await user.click(trigger)
    expect(screen.queryByRole('listbox')).toBeNull()
  })
})
