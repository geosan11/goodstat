import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import Dexie from 'dexie'
import { AuthProvider } from '../auth/AuthProvider'
import { Layout } from '../components/Layout'
import { FollowButton } from '../components/FollowButton'
import { GameLogPage } from '../pages/GameLogPage'
import {
  addGamePlayerLocal, createCompetitionAlertLocal, createGameLocal, db, followTargetLocal,
  getLocalUserId, unfollowTargetLocal, updateGameLocal,
} from '../db/dexie'
import { alertReasonFor, buildAlertTargets, courtTargetId, shouldNotify } from './followsAndAlerts'

beforeEach(async () => {
  await db.delete()
  await db.open()
  localStorage.clear()
})

async function seedCompetition(status: 'scheduled' | 'live' = 'scheduled') {
  const game = await createGameLocal({
    created_by: 'org-1', title: 'Lagos Streetball Cup', court_name: 'Rowe Park', status,
    home_label: 'Lagos Lions', away_label: 'Abuja Hawks', is_competition: true,
    venue_name: 'Rowe Park', team_id: 'team-lions',
  })
  await addGamePlayerLocal({ game_id: game.id, user_id: 'player-tunde', guest_name: 'Tunde', side: 'home' })
  await addGamePlayerLocal({ game_id: game.id, user_id: 'player-emeka', guest_name: 'Emeka', side: 'away' })
  await addGamePlayerLocal({ game_id: game.id, guest_name: 'Guest Guy', side: 'away' })
  return game
}

describe('Follows & competition start alerts (data)', () => {
  it('starting a scheduled competition writes one alert with court, organizer, team and player targets', async () => {
    const game = await seedCompetition()
    await updateGameLocal(game.id, { status: 'live' })
    const alert = await createCompetitionAlertLocal(game.id)
    expect(alert).toBeTruthy()
    expect(alert!.court_key).toBe('rowe park')
    expect(alert!.organizer_user_id).toBe('org-1')
    expect(alert!.team_ids).toEqual(expect.arrayContaining(['team-lions', 'l:lagos lions', 'l:abuja hawks']))
    expect(alert!.player_ids).toEqual(expect.arrayContaining(['u:player-tunde', 'u:player-emeka', 'n:guest guy']))
    expect(alert!.participant_user_ids).toEqual(expect.arrayContaining(['player-tunde', 'player-emeka']))
    // Idempotent: one alert per game
    await createCompetitionAlertLocal(game.id)
    expect(await db.competition_alerts.count()).toBe(1)
    const queued = await db.sync_queue.where('table').equals('competition_alerts').count()
    expect(queued).toBe(1)
  })

  it('alerts participating players and active followers of the court, organizer, player or team', async () => {
    const game = await seedCompetition()
    const alert = (await createCompetitionAlertLocal(game.id))!
    const all = () => db.user_follows.toArray()

    expect(alertReasonFor(alert, 'player-tunde', await all())).toBe('participant')
    expect(alertReasonFor(alert, 'player-emeka', await all())).toBe('participant')
    expect(alertReasonFor(alert, 'org-1', await all())).toBe('organizer')
    expect(shouldNotify(alert, 'org-1', await all())).toBe(false)
    expect(shouldNotify(alert, 'stranger', await all())).toBe(false)

    await followTargetLocal({ follower_user_id: 'fan-court', target_type: 'court', target_id: courtTargetId('  ROWE   Park ') })
    await followTargetLocal({ follower_user_id: 'fan-org', target_type: 'organizer', target_id: 'org-1' })
    await followTargetLocal({ follower_user_id: 'fan-player', target_type: 'player', target_id: 'n:guest guy' })
    await followTargetLocal({ follower_user_id: 'fan-team', target_type: 'team', target_id: 'l:abuja hawks' })
    await followTargetLocal({ follower_user_id: 'fan-other', target_type: 'court', target_id: 'somewhere else' })

    expect(alertReasonFor(alert, 'fan-court', await all())).toBe('court')
    expect(alertReasonFor(alert, 'fan-org', await all())).toBe('organizer_follow')
    expect(alertReasonFor(alert, 'fan-player', await all())).toBe('player')
    expect(alertReasonFor(alert, 'fan-team', await all())).toBe('team')
    expect(shouldNotify(alert, 'fan-other', await all())).toBe(false)
  })

  it('unfollowing a court, organizer, player or team immediately stops alerts from that target', async () => {
    const game = await seedCompetition()
    const alert = (await createCompetitionAlertLocal(game.id))!
    const cases = [
      ['fan-court', 'court', 'rowe park'],
      ['fan-org', 'organizer', 'org-1'],
      ['fan-player', 'player', 'u:player-tunde'],
      ['fan-team', 'team', 'team-lions'],
    ] as const
    for (const [uid, type, target] of cases) {
      await followTargetLocal({ follower_user_id: uid, target_type: type, target_id: target })
      expect(shouldNotify(alert, uid, await db.user_follows.toArray())).toBe(true)
      await unfollowTargetLocal({ follower_user_id: uid, target_type: type, target_id: target })
      const rows = await db.user_follows.toArray()
      expect(rows.find((f) => f.follower_user_id === uid)!.deleted_at).toBeTruthy()
      expect(shouldNotify(alert, uid, rows)).toBe(false)
      // Re-follow revives the same row
      await followTargetLocal({ follower_user_id: uid, target_type: type, target_id: target })
      expect(await db.user_follows.where('follower_user_id').equals(uid).count()).toBe(1)
      expect(shouldNotify(alert, uid, await db.user_follows.toArray())).toBe(true)
    }
  })

  it('a participating player still gets the alert after unfollowing the court', async () => {
    const game = await seedCompetition()
    const alert = (await createCompetitionAlertLocal(game.id))!
    await followTargetLocal({ follower_user_id: 'player-tunde', target_type: 'court', target_id: 'rowe park' })
    await unfollowTargetLocal({ follower_user_id: 'player-tunde', target_type: 'court', target_id: 'rowe park' })
    expect(shouldNotify(alert, 'player-tunde', await db.user_follows.toArray())).toBe(true)
  })

  it('buildAlertTargets includes both venue and court name keys', () => {
    const t = buildAlertTargets({ created_by: 'o', team_id: null, court_name: 'Rowe Park', venue_name: 'Rowe Park Sports Centre', home_label: null, away_label: null }, [])
    expect(t.court_keys).toEqual(expect.arrayContaining(['rowe park', 'rowe park sports centre']))
  })

  it('upgrades Dexie v8 to v9 keeping existing rows', async () => {
    const name = 'upgrade-test-' + Math.random()
    const old = new Dexie(name)
    old.version(8).stores({
      games: 'id, created_by, team_id, status, played_at, updated_at, _dirty',
      competition_checkins: 'id, game_id, player_id, user_id, team_side, status, updated_at, _dirty',
    })
    await old.open()
    await old.table('games').add({ id: 'g-old', created_by: 'u', team_id: null, status: 'live', played_at: 'x', updated_at: 'x' })
    old.close()
    const { GoodstatDB } = await import('../db/dexie')
    const next = new GoodstatDB(name)
    await next.open()
    expect(next.verno).toBeGreaterThanOrEqual(9)
    expect(await next.table('games').get('g-old')).toBeTruthy()
    expect(next.tables.map((t) => t.name)).toEqual(expect.arrayContaining(['user_follows', 'competition_alerts']))
    next.close()
    await Dexie.delete(name)
  })
})

function renderApp(path: string) {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<p>Games home</p>} />
            <Route path="/games/:gameId" element={<GameLogPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  )
}

describe('Live alert banner, LIVE NOW strip & follow button (components)', () => {
  it('shows the banner for a followed court and hides it immediately after unfollow', async () => {
    const me = await getLocalUserId(null)
    const game = await seedCompetition('live')
    await createCompetitionAlertLocal(game.id)
    await followTargetLocal({ follower_user_id: me, target_type: 'court', target_id: 'rowe park' })

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/']}>
          <Routes><Route element={<Layout />}><Route path="/" element={<p>home</p>} /></Route></Routes>
        </MemoryRouter>
      </AuthProvider>,
    )
    const banner = await screen.findByTestId('live-alert-banner')
    expect(banner).toHaveTextContent('Competition at Rowe Park has started')
    expect(within(banner).getByTestId('live-alert-watch')).toHaveAttribute('href', '/games/' + game.id)

    await unfollowTargetLocal({ follower_user_id: me, target_type: 'court', target_id: 'rowe park' })
    await waitFor(() => expect(screen.queryByTestId('live-alert-banner')).not.toBeInTheDocument())
  })

  it('dismiss hides the banner', async () => {
    const me = await getLocalUserId(null)
    const game = await seedCompetition('live')
    await createCompetitionAlertLocal(game.id)
    await followTargetLocal({ follower_user_id: me, target_type: 'organizer', target_id: 'org-1' })
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/']}>
          <Routes><Route element={<Layout />}><Route path="/" element={<p>home</p>} /></Route></Routes>
        </MemoryRouter>
      </AuthProvider>,
    )
    await screen.findByTestId('live-alert-banner')
    await userEvent.click(screen.getByTestId('live-alert-dismiss'))
    await waitFor(() => expect(screen.queryByTestId('live-alert-banner')).not.toBeInTheDocument())
  })

  it('follow button toggles Follow / Following and stores the unfollow', async () => {
    const me = await getLocalUserId(null)
    render(<AuthProvider><FollowButton targetType="player" targetId="u:star" label="Star" /></AuthProvider>)
    const btn = await screen.findByTestId('follow-player')
    await waitFor(() => expect(btn).not.toBeDisabled())
    await userEvent.click(btn)
    await waitFor(() => expect(btn).toHaveAttribute('data-following', 'true'))
    await userEvent.click(btn)
    await waitFor(() => expect(btn).toHaveAttribute('data-following', 'false'))
    const row = await db.user_follows.where('follower_user_id').equals(me).first()
    expect(row?.deleted_at).toBeTruthy()
  })

  it('tapping Start on a scheduled game creates the competition alert', async () => {
    const me = await getLocalUserId(null)
    const game = await createGameLocal({ created_by: me, title: 'Start Cup', court_name: 'Yaba Court', status: 'scheduled' })
    renderApp('/games/' + game.id)
    await userEvent.click(await screen.findByTestId('game-start'))
    await waitFor(async () => expect(await db.competition_alerts.where('game_id').equals(game.id).count()).toBe(1))
  })
})

describe('Read-only LIVE SPECTATOR view', () => {
  it('shows LIVE SPECTATOR with live score and box score, hiding record-keeper controls', async () => {
    // Team game created by another organizer: this viewer is not the record keeper.
    const game = await createGameLocal({
      created_by: 'org-other', team_id: 'team-x', title: 'Spectator Cup', court_name: 'Rowe Park',
      status: 'live', is_competition: true, home_label: 'Lions', away_label: 'Hawks',
    })
    await addGamePlayerLocal({ game_id: game.id, guest_name: 'Tunde', side: 'home' })
    renderApp('/games/' + game.id)

    const badge = await screen.findByTestId('spectator-badge')
    expect(badge).toHaveTextContent('LIVE SPECTATOR')
    expect(screen.getByTestId('home-score')).toBeInTheDocument()
    expect(screen.getByTestId('away-score')).toBeInTheDocument()
    await userEvent.click(screen.getByTestId('team-stats-toggle'))
    expect(screen.getByTestId('live-box-score')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /compare/i })).toBeInTheDocument()

    expect(screen.queryByTestId('game-controls')).not.toBeInTheDocument()
    expect(screen.queryByTestId('game-end')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Quick-Log controls')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Quick-add player name')).not.toBeInTheDocument()
    expect(screen.queryByTestId('add-latecomer')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Undo/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '+2' })).not.toBeInTheDocument()

    // Follow pills are available in the competition header
    expect(screen.getAllByTestId('follow-court').length).toBeGreaterThan(0)
    expect(screen.getByTestId('follow-organizer')).toBeInTheDocument()
  })

  it('the record keeper still sees stat-logging controls', async () => {
    const me = await getLocalUserId(null)
    const game = await createGameLocal({ created_by: me, title: 'Keeper Game', status: 'live' })
    await addGamePlayerLocal({ game_id: game.id, guest_name: 'Tunde', side: 'home' })
    renderApp('/games/' + game.id)
    expect(await screen.findByTestId('game-controls')).toBeInTheDocument()
    expect(screen.getByLabelText('Quick-Log controls')).toBeInTheDocument()
    expect(screen.queryByTestId('spectator-badge')).not.toBeInTheDocument()
  })
})
