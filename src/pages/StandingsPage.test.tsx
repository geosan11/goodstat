import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { StandingsPage } from './StandingsPage'
import { db } from '../db/dexie'
import type { EventType, GameStatus, Side } from '../lib/types'

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  localStorage.clear()
})
afterEach(() => cleanup())

const renderPage = () => render(<AuthProvider><MemoryRouter><StandingsPage /></MemoryRouter></AuthProvider>)
const ts = (d: number) => '2026-12-' + String(d).padStart(2, '0') + 'T10:00:00.000Z'
let k = 0

async function addGame(id: string, court: string | null, d: number, labels?: [string, string], status: GameStatus = 'completed') {
  await db.games.add({
    id, created_by: 'me', team_id: null, title: null, court_name: court, played_at: ts(d), status,
    home_score: 0, away_score: 0, home_label: labels?.[0] ?? null, away_label: labels?.[1] ?? null,
    created_at: ts(d), updated_at: ts(d),
  })
}
async function addPlayer(game_id: string, name: string, side: Side) {
  await db.game_players.add({ id: game_id + '-' + name, game_id, user_id: null, guest_name: name, side, jersey_number: null, created_at: ts(1), updated_at: ts(1) })
}
async function addEvents(game_id: string, name: string, type: EventType, count = 1) {
  for (let i = 0; i < count; i++) {
    k++
    await db.game_events.add({ id: 'e' + k, client_id: 'c' + k, game_id, game_player_id: game_id + '-' + name, recorded_by: 'me', event_type: type, period: 1, voided: false, occurred_at: ts(1), created_at: ts(1), updated_at: ts(1) })
  }
}

async function seed() {
  await addGame('g1', 'Rowe Park', 1, ['Younger Guys', 'Veterans'])
  await addPlayer('g1', 'Ann', 'home'); await addPlayer('g1', 'Cy', 'away')
  await addEvents('g1', 'Ann', 'fg2_made', 2); await addEvents('g1', 'Ann', 'ast', 3); await addEvents('g1', 'Cy', 'fg2_made')
  await addGame('g2', 'Lekki Court', 2)
  await addPlayer('g2', 'Cy', 'home'); await addPlayer('g2', 'Ann', 'away')
  await addEvents('g2', 'Cy', 'fg3_made'); await addEvents('g2', 'Cy', 'reb_def', 4); await addEvents('g2', 'Ann', 'ft_made')
}

const rowNames = () => screen.getAllByTestId('standings-row').map((r) => within(r).getAllByRole('cell')[1]!.querySelector('.truncate')?.textContent?.trim())

describe('StandingsPage', () => {
  it('shows a clean empty state with a link to start a game', async () => {
    renderPage()
    const empty = await screen.findByTestId('standings-empty')
    expect(empty).toHaveTextContent('No completed games yet')
    expect(within(empty).getByRole('link', { name: 'Start or log a game' })).toHaveAttribute('href', '/')
  })

  it('lists real courts, filters court players, and ranks by stat categories', async () => {
    await seed()
    renderPage()
    await screen.findAllByTestId('standings-row')
    await userEvent.click(screen.getByTestId('standings-filters-toggle'))
    const courtGroup = screen.getByRole('group', { name: 'Court' })
    expect(within(courtGroup).getAllByRole('button').map((b) => b.textContent)).toEqual(['All Courts', 'Lekki Court', 'Rowe Park'])
    expect(rowNames()).toEqual(['Ann', 'Cy']) // both 1-1, PPG 2.5 each -> name asc
    // columns in overall
    expect(screen.getByRole('columnheader', { name: 'PCT' })).toBeInTheDocument()

    await userEvent.click(within(courtGroup).getByRole('button', { name: 'Rowe Park' }))
    expect(screen.getByTestId('standings-title')).toHaveTextContent('Rowe Park')
    const rowe = screen.getAllByTestId('standings-row')
    expect(within(rowe[0]!).getAllByRole('cell')[1]).toHaveTextContent('Ann')
    expect(within(rowe[0]!).getAllByRole('cell').map((c) => c.textContent)).toEqual(expect.arrayContaining(['1', '0', '1.000']))

    await userEvent.click(within(courtGroup).getByRole('button', { name: 'All Courts' }))
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    await userEvent.click(screen.getByRole('button', { name: /^ast$/i }))
    expect(screen.getByRole('columnheader', { name: 'Tot' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Avg' })).toBeInTheDocument()
    expect(rowNames()[0]).toBe('Ann')
    const annRow = screen.getAllByTestId('standings-row')[0]!
    expect(within(annRow).getAllByRole('cell').slice(2).map((c) => c.textContent)).toEqual(['2', '3', '1.5'])

    await userEvent.click(screen.getByRole('button', { name: /^reb$/i }))
    expect(rowNames()[0]).toBe('Cy')
    await userEvent.click(screen.getByRole('button', { name: /^ft$/i }))
    expect(rowNames()[0]).toBe('Ann')
    await userEvent.click(screen.getByRole('button', { name: /^3pt$/i }))
    expect(rowNames()[0]).toBe('Cy')

    await userEvent.click(screen.getByRole('button', { name: /^form$/i }))
    expect(screen.getByRole('columnheader', { name: 'Last 5' })).toBeInTheDocument()
    expect(screen.getAllByLabelText(/Form, oldest to newest/).length).toBe(2)
  })

  it('switches to Courts and Teams tabs', async () => {
    await seed()
    renderPage()
    await screen.findAllByTestId('standings-row')

    await userEvent.click(screen.getByRole('tab', { name: 'Courts' }))
    expect(screen.getByRole('columnheader', { name: 'Players' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Avg Pts' })).toBeInTheDocument()
    expect(rowNames().sort()).toEqual(['Lekki Court', 'Rowe Park'])

    await userEvent.click(screen.getByRole('tab', { name: 'Teams' }))
    expect(rowNames()).toEqual(['Younger Guys', 'Veterans'])
    await userEvent.click(screen.getByRole('button', { name: /^form$/i }))
    expect(screen.getByRole('columnheader', { name: 'Last 5' })).toBeInTheDocument()
  })

  it('shows a teams empty state when no sides are named', async () => {
    await addGame('g9', 'Rowe Park', 1)
    await addPlayer('g9', 'Ann', 'home')
    renderPage()
    await screen.findAllByTestId('standings-row')
    await userEvent.click(screen.getByRole('tab', { name: 'Teams' }))
    expect(await screen.findByTestId('standings-table-empty')).toHaveTextContent('No named teams')
  })
})
