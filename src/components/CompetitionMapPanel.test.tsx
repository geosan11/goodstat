import { describe, expect, it, beforeEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { db, createGameLocal, addGamePlayerLocal, upsertCompetitionCheckinLocal, clearLocalUserData } from '../db/dexie'
import { CompetitionMapPanel } from './CompetitionMapPanel'

describe('CompetitionMapPanel UI & strict role-scoped privacy', () => {
  beforeEach(async () => {
    await clearLocalUserData()
  })

  async function seedCompetition() {
    const game = await createGameLocal({
      created_by: 'org-1',
      title: 'Lagos Streetball Cup',
      court_name: 'Rowe Park',
      status: 'scheduled',
      home_label: 'Lagos Lions',
      away_label: 'Abuja Hawks',
      is_competition: true,
      venue_name: 'Rowe Park Sports Centre',
      venue_lat: 6.5095,
      venue_lng: 3.3711,
      scheduled_start_at: new Date(Date.now() + 90 * 60_000).toISOString(),
      arrival_buffer_mins: 20,
      traffic_level: 'typical',
    })

    const p1 = await addGamePlayerLocal({ game_id: game.id, user_id: 'home-u1', guest_name: 'Tunde', side: 'home' })
    const p2 = await addGamePlayerLocal({ game_id: game.id, user_id: 'home-u2', guest_name: 'Chidi', side: 'home' })
    const p3 = await addGamePlayerLocal({ game_id: game.id, user_id: 'away-u1', guest_name: 'Emeka', side: 'away' })
    const p4 = await addGamePlayerLocal({ game_id: game.id, user_id: 'away-u2', guest_name: 'Kola', side: 'away' })

    await upsertCompetitionCheckinLocal({
      game_id: game.id, player_id: p1.id, user_id: 'home-u1', team_side: 'home',
      player_name: 'Tunde', lat: 6.52, lng: 3.38, eta_minutes: 20, distance_km: 3.4,
      status: 'en_route', sharing_consented: true,
    })
    await upsertCompetitionCheckinLocal({
      game_id: game.id, player_id: p2.id, user_id: 'home-u2', team_side: 'home',
      player_name: 'Chidi', lat: 6.5095, lng: 3.3711, eta_minutes: 0, distance_km: 0.1,
      status: 'arrived', sharing_consented: true,
    })
    await upsertCompetitionCheckinLocal({
      game_id: game.id, player_id: p3.id, user_id: 'away-u1', team_side: 'away',
      player_name: 'Emeka', lat: 6.45, lng: 3.42, eta_minutes: 35, distance_km: 11.2,
      status: 'en_route', sharing_consented: true,
    })
    await upsertCompetitionCheckinLocal({
      game_id: game.id, player_id: p4.id, user_id: 'away-u2', team_side: 'away',
      player_name: 'Kola', lat: 6.60, lng: 3.35, eta_minutes: 65, distance_km: 18.0,
      status: 'en_route', sharing_consented: true,
    })

    const players = await db.game_players.where('game_id').equals(game.id).toArray()
    return { game, players }
  }

  it('Organizer sees ALL players across both teams with ETAs and Google Maps handoff', async () => {
    const { game, players } = await seedCompetition()
    render(
      <CompetitionMapPanel
        game={game}
        players={players}
        currentUserId="org-1"
        currentUserName="Organizer"
        defaultOpen
      />,
    )

    await waitFor(() => {
      expect(screen.getAllByTestId('eta-roster-row')).toHaveLength(4)
    })

    expect(screen.getByTestId('privacy-scope-badge')).toHaveTextContent('Organizer view · All players')
    expect(screen.getByText('Tunde')).toBeInTheDocument()
    expect(screen.getByText('Chidi')).toBeInTheDocument()
    expect(screen.getByText('Emeka')).toBeInTheDocument()
    expect(screen.getByText('Kola')).toBeInTheDocument()
    expect(screen.getByText('20 min away')).toBeInTheDocument()
    expect(screen.getByText('35 min away')).toBeInTheDocument()
    expect(screen.getByText('1 hr 05 min away')).toBeInTheDocument()
    expect(screen.getByTestId('google-maps-link')).toHaveAttribute(
      'href',
      expect.stringContaining('https://www.google.com/maps/dir/?api=1&destination=6.5095%2C3.3711'),
    )
  })

  it('Home teammate sees ONLY Home players; Away team is completely hidden', async () => {
    const { game, players } = await seedCompetition()
    render(
      <CompetitionMapPanel
        game={game}
        players={players}
        currentUserId="home-u1"
        currentUserName="Tunde"
        defaultOpen
      />,
    )

    await waitFor(() => {
      expect(screen.getAllByTestId('eta-roster-row')).toHaveLength(2)
    })

    expect(screen.getByTestId('privacy-scope-badge')).toHaveTextContent('Lagos Lions view · Opposite team hidden')
    expect(screen.getByText('Tunde')).toBeInTheDocument()
    expect(screen.getByText('Chidi')).toBeInTheDocument()
    expect(screen.queryByText('Emeka')).not.toBeInTheDocument()
    expect(screen.queryByText('Kola')).not.toBeInTheDocument()
  })

  it('Away teammate sees ONLY Away players; Home team is completely hidden', async () => {
    const { game, players } = await seedCompetition()
    render(
      <CompetitionMapPanel
        game={game}
        players={players}
        currentUserId="away-u1"
        currentUserName="Emeka"
        defaultOpen
      />,
    )

    await waitFor(() => {
      expect(screen.getAllByTestId('eta-roster-row')).toHaveLength(2)
    })

    expect(screen.getByTestId('privacy-scope-badge')).toHaveTextContent('Abuja Hawks view · Opposite team hidden')
    expect(screen.getByText('Emeka')).toBeInTheDocument()
    expect(screen.getByText('Kola')).toBeInTheDocument()
    expect(screen.queryByText('Tunde')).not.toBeInTheDocument()
    expect(screen.queryByText('Chidi')).not.toBeInTheDocument()
  })

  it('enforces compulsory competition consent before checking in', async () => {
    const { game, players } = await seedCompetition()
    const newPlayer = await addGamePlayerLocal({ game_id: game.id, user_id: 'home-u3', guest_name: 'Femi', side: 'home' })
    const allPlayers = [...players, newPlayer]

    const geoMock = {
      getCurrentPosition: vi.fn((ok: PositionCallback) =>
        ok({ coords: { latitude: 6.5095, longitude: 3.3711 } } as GeolocationPosition),
      ),
    }
    Object.defineProperty(navigator, 'geolocation', { value: geoMock, configurable: true })

    render(
      <CompetitionMapPanel
        game={game}
        players={allPlayers}
        currentUserId="home-u3"
        currentUserName="Femi"
        defaultOpen
      />,
    )

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /Share & I'm On My Way/i }))
    expect(screen.getByTestId('checkin-notice')).toHaveTextContent(/compulsory/i)

    // Tick consent, then check in (GPS is at Rowe Park => auto-arrived within 200m!)
    await user.click(screen.getByRole('checkbox', { name: /Consent to share competition location/i }))
    await user.click(screen.getByRole('button', { name: /Share & I'm On My Way/i }))

    await waitFor(() => {
      expect(screen.getByTestId('checkin-notice')).toHaveTextContent(/Within 200m of court/i)
    })

    const saved = await db.competition_checkins.where('user_id').equals('home-u3').first()
    expect(saved?.status).toBe('arrived')
    expect(saved?.sharing_consented).toBe(true)
  })
})
