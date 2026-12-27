import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MiniCourtLineup } from './MiniCourtLineup'
import type { GamePlayer, Side } from '../lib/types'

function mk(name: string, side: Side, i: number, extra: Partial<GamePlayer> = {}): GamePlayer {
  return {
    id: side + '-' + i, game_id: 'g', user_id: null, guest_name: name, side, jersey_number: null,
    on_court: true, avatar_url: null, created_at: '', updated_at: '', ...extra,
  } as GamePlayer
}

const base = { events: [], activePlayerId: null, sheetOpen: false, homeLabel: 'Home', awayLabel: 'Away' }

const node = (id: string) => document.querySelector<HTMLElement>('[data-court-player-id="' + id + '"]')!
const posOf = (id: string) => ({ left: node(id).style.left, top: node(id).style.top })

/** jsdom has no hit-testing: pretend the pointer is over the given node. */
function pointAt(target: HTMLElement | null) {
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => target })
}

function drag(from: HTMLElement, to: HTMLElement | null, opts: { pointerType?: string; dx?: number } = {}) {
  const pointerType = opts.pointerType ?? 'mouse'
  const dx = opts.dx ?? 40
  fireEvent.pointerDown(from, { pointerId: 1, pointerType, button: 0, clientX: 10, clientY: 10 })
  pointAt(to)
  fireEvent.pointerMove(from, { pointerId: 1, pointerType, clientX: 10 + dx, clientY: 10 })
  fireEvent.pointerUp(from, { pointerId: 1, pointerType, clientX: 10 + dx, clientY: 10 })
  fireEvent.click(from)
}

afterEach(() => {
  Reflect.deleteProperty(document, 'elementFromPoint')
})

describe('MiniCourtLineup drag-to-swap', () => {
  const players = [mk('Tunde', 'home', 1), mk('Bola', 'home', 2), mk('Kunle', 'away', 1), mk('Femi', 'away', 2)]

  it('tapping a player (no drag) still calls onSelectPlayer', async () => {
    const onSelect = vi.fn()
    render(<MiniCourtLineup {...base} players={players} onSelectPlayer={onSelect} />)
    await userEvent.click(screen.getByRole('button', { name: /^Tunde, / }))
    expect(onSelect).toHaveBeenCalledWith('home-1')
  })

  it('a small movement under the 8px threshold is still a tap', () => {
    const onSelect = vi.fn()
    render(<MiniCourtLineup {...base} players={players} onSelectPlayer={onSelect} />)
    const before = posOf('home-1')
    drag(node('home-1'), node('home-2'), { dx: 4 })
    expect(onSelect).toHaveBeenCalledWith('home-1')
    expect(posOf('home-1')).toEqual(before)
  })

  for (const pointerType of ['mouse', 'touch']) {
    it('swaps two players on the same side (' + pointerType + ') without opening the stat sheet, and persists', () => {
      const onSelect = vi.fn()
      const { rerender } = render(<MiniCourtLineup {...base} players={players} onSelectPlayer={onSelect} />)
      const a0 = posOf('home-1')
      const b0 = posOf('home-2')
      expect(a0).not.toEqual(b0)
      drag(node('home-1'), node('home-2'), { pointerType })
      expect(posOf('home-1')).toEqual(b0)
      expect(posOf('home-2')).toEqual(a0)
      expect(onSelect).not.toHaveBeenCalled()
      rerender(<MiniCourtLineup {...base} players={[...players]} activePlayerId="away-1" sheetOpen onSelectPlayer={onSelect} />)
      expect(posOf('home-1')).toEqual(b0)
      expect(posOf('home-2')).toEqual(a0)
    })

    it('swaps players across sides (' + pointerType + ')', () => {
      const onSelect = vi.fn()
      render(<MiniCourtLineup {...base} players={players} onSelectPlayer={onSelect} />)
      const h0 = posOf('home-1')
      const a0 = posOf('away-2')
      drag(node('home-1'), node('away-2'), { pointerType })
      expect(posOf('home-1')).toEqual(a0)
      expect(posOf('away-2')).toEqual(h0)
      expect(onSelect).not.toHaveBeenCalled()
    })
  }

  it('shows drag and drop-target feedback while dragging', () => {
    render(<MiniCourtLineup {...base} players={players} onSelectPlayer={() => {}} />)
    const a = node('home-1')
    fireEvent.pointerDown(a, { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 10, clientY: 10 })
    pointAt(node('away-1'))
    fireEvent.pointerMove(a, { pointerId: 1, pointerType: 'mouse', clientX: 60, clientY: 30 })
    expect(node('home-1')).toHaveAttribute('data-dragging', 'true')
    expect(node('away-1')).toHaveAttribute('data-drop-target', 'true')
    fireEvent.pointerUp(a, { pointerId: 1, pointerType: 'mouse', clientX: 60, clientY: 30 })
    expect(node('home-1')).not.toHaveAttribute('data-dragging')
    expect(node('away-1')).not.toHaveAttribute('data-drop-target')
  })

  it('keeps existing swaps when a player is added', () => {
    const { rerender } = render(<MiniCourtLineup {...base} players={players} onSelectPlayer={() => {}} />)
    drag(node('home-1'), node('home-2'))
    expect(node('home-1').style.left).toBe('72%')
    rerender(<MiniCourtLineup {...base} players={[...players, mk('Sade', 'away', 3)]} onSelectPlayer={() => {}} />)
    // Tunde keeps Bola's old slot (x 72%) and Bola keeps Tunde's (x 28%).
    expect(node('home-1').style.left).toBe('72%')
    expect(node('home-2').style.left).toBe('28%')
  })

  it('bench and overflow players are not draggable', () => {
    const many = [
      ...Array.from({ length: 6 }, (_, i) => mk('H' + i, 'home', i)),
      mk('BenchGuy', 'home', 9, { on_court: false }),
      mk('Kunle', 'away', 1),
    ]
    render(<MiniCourtLineup {...base} players={many} onSelectPlayer={() => {}} />)
    const overflow = screen.getByTestId('court-overflow')
    const chip = within(overflow).getByRole('button', { name: /^H5, / })
    expect(chip).not.toHaveAttribute('data-court-player-id')
    expect(document.querySelectorAll('[data-court-player-id]')).toHaveLength(6)
    expect(screen.queryByRole('button', { name: /^BenchGuy/ })).not.toBeInTheDocument()
    for (const n of document.querySelectorAll('[data-court-player-id]')) {
      expect(n.className).toContain('touch-none')
    }
  })
})
