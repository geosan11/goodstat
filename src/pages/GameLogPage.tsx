import { useMemo, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  addGamePlayerLocal,
  db,
  getLocalUserId,
  recordEventLocal,
  updateGameLocal,
  voidEventLocal,
} from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { useActiveGameRealtime } from '../lib/realtime'
import { EVENT_LABELS, teamPoints } from '../lib/stats'
import { LiveBoxScore } from '../components/LiveBoxScore'
import type { EventType, Side } from '../lib/types'

const SCORE_ACTIONS: { label: string; type: EventType }[] = [
  { label: '+1', type: 'ft_made' },
  { label: '+2', type: 'fg2_made' },
  { label: '+3', type: 'fg3_made' },
]

const STAT_ACTIONS: { label: string; type: EventType }[] = [
  { label: 'REB', type: 'reb_def' },
  { label: 'AST', type: 'ast' },
  { label: 'STL', type: 'stl' },
  { label: 'BLK', type: 'blk' },
  { label: 'FOUL', type: 'pf' },
  { label: 'TOV', type: 'tov' },
]

export function GameLogPage() {
  const { gameId } = useParams<{ gameId: string }>()
  const { user } = useAuth()

  const game = useLiveQuery(() => (gameId ? db.games.get(gameId) : undefined), [gameId])
  const players = useLiveQuery(
    () => (gameId ? db.game_players.where('game_id').equals(gameId).sortBy('created_at') : []),
    [gameId],
    [],
  )
  const events = useLiveQuery(
    () => (gameId ? db.game_events.where('game_id').equals(gameId).sortBy('occurred_at') : []),
    [gameId],
    [],
  )

  // Active-game-only Realtime: subscribed ONLY while this screen is mounted and game is live.
  useActiveGameRealtime(gameId ?? null, game?.status === 'live')

  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null)
  const [newPlayerName, setNewPlayerName] = useState('')
  const [newPlayerSide, setNewPlayerSide] = useState<Side>('home')
  const [newPlayerJersey, setNewPlayerJersey] = useState('')

  const activePlayerId = useMemo(() => {
    if (selectedPlayerId && players.some((p) => p.id === selectedPlayerId)) return selectedPlayerId
    return players[0]?.id ?? null
  }, [players, selectedPlayerId])

  const activeEvents = useMemo(() => events.filter((e) => !e.voided), [events])
  const lastEvent = activeEvents[activeEvents.length - 1] ?? null

  const homeIds = useMemo(() => new Set(players.filter((p) => p.side === 'home').map((p) => p.id)), [players])
  const awayIds = useMemo(() => new Set(players.filter((p) => p.side === 'away').map((p) => p.id)), [players])
  const homeScore = useMemo(() => teamPoints(activeEvents, homeIds), [activeEvents, homeIds])
  const awayScore = useMemo(() => teamPoints(activeEvents, awayIds), [activeEvents, awayIds])

  const playerNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const p of players) map.set(p.id, p.guest_name ?? 'Player')
    return map
  }, [players])

  async function handleAddPlayer(e: FormEvent) {
    e.preventDefault()
    if (!gameId || !newPlayerName.trim()) return
    const added = await addGamePlayerLocal({
      game_id: gameId,
      guest_name: newPlayerName.trim(),
      side: newPlayerSide,
      jersey_number: newPlayerJersey === '' ? null : Number(newPlayerJersey),
    })
    setSelectedPlayerId(added.id)
    setNewPlayerName('')
    setNewPlayerJersey('')
  }

  async function handleLog(eventType: EventType) {
    if (!gameId || !activePlayerId) return
    const uid = await getLocalUserId(user?.id ?? null)
    const ev = await recordEventLocal({
      game_id: gameId,
      game_player_id: activePlayerId,
      recorded_by: uid,
      event_type: eventType,
    })
    const nextEvents = [...activeEvents, ev]
    const nextHome = teamPoints(nextEvents, homeIds)
    const nextAway = teamPoints(nextEvents, awayIds)
    if (game && (game.home_score !== nextHome || game.away_score !== nextAway || game.status === 'scheduled')) {
      await updateGameLocal(gameId, {
        home_score: nextHome,
        away_score: nextAway,
        status: game.status === 'scheduled' ? 'live' : game.status,
      })
    }
  }

  async function handleUndo() {
    if (!gameId || !lastEvent) return
    await voidEventLocal(lastEvent.id)
    const remaining = activeEvents.filter((e) => e.id !== lastEvent.id)
    const nextHome = teamPoints(remaining, homeIds)
    const nextAway = teamPoints(remaining, awayIds)
    await updateGameLocal(gameId, { home_score: nextHome, away_score: nextAway })
  }

  async function toggleStatus() {
    if (!gameId || !game) return
    const next = game.status === 'live' ? 'completed' : 'live'
    await updateGameLocal(gameId, { status: next, home_score: homeScore, away_score: awayScore })
  }

  if (!gameId) {
    return <p className="text-sm text-muted">Game not found.</p>
  }
  if (game === undefined) {
    return <p className="text-sm text-muted">Loading game…</p>
  }
  if (!game) {
    return (
      <section className="space-y-3">
        <p className="font-bold">Game not found on this device.</p>
        <Link to="/" className="btn inline-block text-sm">Back to Games</Link>
      </section>
    )
  }

  const isLive = game.status === 'live'
  const recent = activeEvents.slice(-5).reverse()

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Link to="/" className="text-sm font-bold underline">← Games</Link>
        <button
          type="button"
          onClick={() => void toggleStatus()}
          className={'rounded-full border px-3 py-1 text-xs font-bold ' + (isLive ? 'border-live text-live' : 'border-line text-fg')}
        >
          {isLive ? '● Live · End game' : game.status === 'completed' ? 'Final · Resume' : 'Start live'}
        </button>
      </div>

      {/* Scoreboard */}
      <div className="card flex items-center justify-between">
        <div>
          <h1 className="text-lg font-black leading-tight">{game.title ?? 'Pickup game'}</h1>
          <p className="text-xs text-muted">
            {game.court_name ?? 'Court not set'} · {game.team_id ? 'Team game' : 'Pickup'}
          </p>
        </div>
        <div className="flex items-baseline gap-2 text-right tabular-nums" aria-label="Scoreboard">
          <div>
            <span className="block text-[10px] font-bold uppercase text-muted">Home</span>
            <span className="text-2xl font-black" data-testid="home-score">{homeScore}</span>
          </div>
          <span className="text-xl font-black text-muted">–</span>
          <div>
            <span className="block text-[10px] font-bold uppercase text-muted">Away</span>
            <span className="text-2xl font-black" data-testid="away-score">{awayScore}</span>
          </div>
        </div>
      </div>

      {/* Player selector & quick-add */}
      <div className="card space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-black uppercase tracking-wide text-muted">Active player</h2>
          <span className="text-xs text-muted">{players.length} on court</span>
        </div>

        {players.length > 0 && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Select player">
            {players.map((p) => {
              const selected = p.id === activePlayerId
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedPlayerId(p.id)}
                  aria-pressed={selected}
                  className={
                    'min-h-11 rounded-xl border px-3.5 py-2 text-sm font-bold transition-colors ' +
                    (selected
                      ? 'border-fg bg-fg text-bg'
                      : 'border-line bg-surface text-fg')
                  }
                >
                  {p.jersey_number != null ? '#' + p.jersey_number + ' ' : ''}
                  {p.guest_name ?? 'Player'}
                  <span className="ml-1.5 text-[10px] opacity-70">{p.side === 'home' ? 'H' : 'A'}</span>
                </button>
              )
            })}
          </div>
        )}

        <form onSubmit={(e) => void handleAddPlayer(e)} className="grid grid-cols-12 gap-2">
          <input
            className="input col-span-6 mt-0 py-2 text-sm"
            placeholder="Quick-add player"
            aria-label="Quick-add player name"
            value={newPlayerName}
            onChange={(e) => setNewPlayerName(e.target.value)}
          />
          <select
            className="input col-span-3 mt-0 py-2 text-sm"
            aria-label="Player side"
            value={newPlayerSide}
            onChange={(e) => setNewPlayerSide(e.target.value as Side)}
          >
            <option value="home">Home</option>
            <option value="away">Away</option>
          </select>
          <input
            className="input col-span-3 mt-0 py-2 text-sm"
            type="number"
            min={0}
            max={99}
            placeholder="#"
            aria-label="Jersey number"
            value={newPlayerJersey}
            onChange={(e) => setNewPlayerJersey(e.target.value)}
          />
          <button type="submit" className="btn-ghost col-span-12 text-sm">
            + Add player to game
          </button>
        </form>
      </div>

      {/* Quick-Log Court Tap Targets */}
      <div className="card space-y-3" aria-label="Quick-Log controls">
        <div className="flex items-center justify-between">
          <span className="text-xs font-black uppercase tracking-wide text-muted">
            Quick-Log {activePlayerId ? '· ' + (playerNameById.get(activePlayerId) ?? '') : ''}
          </span>
          {!activePlayerId && <span className="text-xs text-warn">Add a player first</span>}
        </div>

        {/* Scoring Row: +1 / +2 / +3 */}
        <div className="grid grid-cols-3 gap-2">
          {SCORE_ACTIONS.map((a) => (
            <button
              key={a.type}
              type="button"
              disabled={!activePlayerId}
              onClick={() => void handleLog(a.type)}
              className="btn min-h-16 text-2xl font-black tracking-tight active:scale-95"
            >
              {a.label}
            </button>
          ))}
        </div>

        {/* Box Stats Row: REB, AST, STL, BLK, FOUL, TOV */}
        <div className="grid grid-cols-3 gap-2">
          {STAT_ACTIONS.map((a) => (
            <button
              key={a.type}
              type="button"
              disabled={!activePlayerId}
              onClick={() => void handleLog(a.type)}
              className="btn-ghost min-h-14 text-base font-black active:scale-95 disabled:opacity-40"
            >
              {a.label}
            </button>
          ))}
        </div>

        {/* Instant Undo */}
        <button
          type="button"
          disabled={!lastEvent}
          onClick={() => void handleUndo()}
          className="btn-ghost min-h-12 w-full border-warn/50 text-sm font-black disabled:opacity-40"
        >
          {lastEvent
            ? 'Undo ' + EVENT_LABELS[lastEvent.event_type] + ' · ' + (playerNameById.get(lastEvent.game_player_id) ?? 'Player')
            : 'Undo'}
        </button>
      </div>

      {/* Live Box Score */}
      <LiveBoxScore
        players={players}
        events={events}
        activePlayerId={activePlayerId}
        onSelectPlayer={setSelectedPlayerId}
      />

      {/* Recent Play-by-Play */}
      {recent.length > 0 && (
        <div className="card space-y-1.5">
          <h2 className="text-xs font-black uppercase tracking-wide text-muted">Recent taps</h2>
          <ul className="space-y-1 text-xs">
            {recent.map((e) => (
              <li key={e.id} className="flex justify-between">
                <span className="font-bold">
                  {EVENT_LABELS[e.event_type]} · {playerNameById.get(e.game_player_id) ?? 'Player'}
                </span>
                <span className="text-muted tabular-nums">{new Date(e.occurred_at).toLocaleTimeString()}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
