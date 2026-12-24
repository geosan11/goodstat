import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MiniCourtLineup, formationPositions, shortLabel } from './MiniCourtLineup'
import type { GamePlayer, Side } from '../lib/types'

function mk(name: string, side: Side, i: number, extra: Partial<GamePlayer> = {}): GamePlayer {
  return {
    id: side + '-' + i, game_id: 'g', user_id: null, guest_name: name, side, jersey_number: null,
    on_court: true, avatar_url: null, created_at: '', updated_at: '', ...extra,
  } as GamePlayer
}

describe('formationPositions', () => {
  it('returns one slot per player for 1–5 players and caps at 5', () => {
    for (const n of [1, 2, 3, 4, 5]) {
      expect(formationPositions(n, 'home')).toHaveLength(n)
      expect(formationPositions(n, 'away')).toHaveLength(n)
    }
    expect(formationPositions(7, 'home')).toHaveLength(5)
    expect(formationPositions(0, 'home')).toHaveLength(0)
  })

  it('places 1 player at the free-throw area, centred', () => {
    expect(formationPositions(1, 'home')[0].x).toBe(50)
    expect(formationPositions(1, 'away')[0].x).toBe(50)
  })

  it('lays out 5 players as 2 baseline wings, 1 centre, 2 perimeter guards', () => {
    const [wl, wr, c, gl, gr] = formationPositions(5, 'home')
    expect(wl.y).toBe(wr.y)
    expect(wl.x).toBeLessThan(50)
    expect(wr.x).toBeGreaterThan(50)
    expect(c.x).toBe(50)
    expect(c.y).toBeGreaterThan(wl.y)
    expect(gl.y).toBeGreaterThan(c.y)
    expect(gr.y).toBe(gl.y)
  })

  it('mirrors the away side onto the bottom half without overlapping the home half', () => {
    for (const n of [1, 2, 3, 4, 5]) {
      const home = formationPositions(n, 'home')
      const away = formationPositions(n, 'away')
      home.forEach((p) => expect(p.y).toBeLessThan(50))
      away.forEach((p, i) => {
        expect(p.y).toBeGreaterThan(50)
        expect(p.y).toBeCloseTo(100 - home[i].y)
      })
    }
  })

  it('spreads a solo side across the full court', () => {
    const solo = formationPositions(5, 'home', true)
    expect(Math.max(...solo.map((p) => p.y))).toBeGreaterThan(60)
  })

  it('keeps slots distinct so nodes never share a spot', () => {
    for (const n of [2, 3, 4, 5]) {
      const keys = new Set(formationPositions(n, 'home').map((p) => p.x + ',' + p.y))
      expect(keys.size).toBe(n)
    }
  })
})

describe('shortLabel', () => {
  it('prefixes the jersey and shortens long full names to the surname', () => {
    expect(shortLabel('Vucevic', 9)).toBe('9 Vucevic')
    expect(shortLabel('Tristan da Silva', 23)).toBe('23 Silva')
    expect(shortLabel('Chidi', null)).toBe('Chidi')
  })
})

describe('MiniCourtLineup', () => {
  const base = { events: [], activePlayerId: null, sheetOpen: false, homeLabel: 'Younger Guys', awayLabel: 'Veterans' }

  it('renders both sides with side badges and calls onSelectPlayer on tap', async () => {
    const onSelect = vi.fn()
    const players = [mk('Tunde', 'home', 1), mk('Kunle', 'away', 1)]
    render(<MiniCourtLineup {...base} players={players} onSelectPlayer={onSelect} />)
    expect(screen.getByTestId('mini-court-lineup')).toHaveAttribute('data-solo', 'false')
    expect(screen.getByTestId('court-side-home')).toHaveTextContent('Younger Guys')
    expect(screen.getByTestId('court-side-away')).toHaveTextContent('Veterans')
    await userEvent.click(screen.getByRole('button', { name: /^Kunle, / }))
    expect(onSelect).toHaveBeenCalledWith('away-1')
  })

  it('uses a single-side formation when only one side has players', () => {
    render(<MiniCourtLineup {...base} players={[mk('Tunde', 'home', 1), mk('Bola', 'home', 2)]} onSelectPlayer={() => {}} />)
    expect(screen.getByTestId('mini-court-lineup')).toHaveAttribute('data-solo', 'true')
    expect(screen.queryByTestId('court-side-away')).not.toBeInTheDocument()
  })

  it('hides bench players and shows overflow players beyond 5 in a row', () => {
    const players = [
      ...Array.from({ length: 6 }, (_, i) => mk('H' + i, 'home', i)),
      mk('BenchGuy', 'home', 9, { on_court: false }),
      mk('Kunle', 'away', 1),
    ]
    render(<MiniCourtLineup {...base} players={players} onSelectPlayer={() => {}} />)
    expect(screen.queryByRole('button', { name: /^BenchGuy/ })).not.toBeInTheDocument()
    const overflow = screen.getByTestId('court-overflow')
    expect(within(overflow).getByRole('button', { name: /^H5, / })).toBeInTheDocument()
    expect(screen.getAllByTestId('court-player')).toHaveLength(7)
  })

  it('marks the active player pressed only while the sheet is open', () => {
    const players = [mk('Tunde', 'home', 1)]
    const { rerender } = render(<MiniCourtLineup {...base} players={players} activePlayerId="home-1" sheetOpen onSelectPlayer={() => {}} />)
    expect(screen.getByRole('button', { name: /^Tunde, / })).toHaveAttribute('aria-pressed', 'true')
    rerender(<MiniCourtLineup {...base} players={players} activePlayerId="home-1" sheetOpen={false} onSelectPlayer={() => {}} />)
    expect(screen.getByRole('button', { name: /^Tunde, / })).toHaveAttribute('aria-pressed', 'false')
  })

  it('shows an empty hint when there are no players', () => {
    render(<MiniCourtLineup {...base} players={[]} onSelectPlayer={() => {}} />)
    expect(screen.getByTestId('mini-court-empty')).toBeInTheDocument()
  })
})
