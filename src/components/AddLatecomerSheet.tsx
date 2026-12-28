import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { addGamePlayerLocal, db, defaultOnCourtForSide } from '../db/dexie'
import type { Side } from '../lib/types'
import { gameSideSize } from '../lib/scrimmage'
import { PlayerAvatar, useProfileAvatars } from './PlayerAvatar'
import { PositionPills } from './PositionPills'

/** Quick sheet to add a latecomer and assign them to a side while the game is ready, live or paused. */
export function AddLatecomerSheet({
  open, gameId, teamId, homeLabel, awayLabel, onClose, onAdded,
}: {
  open: boolean
  gameId: string
  teamId: string | null
  homeLabel: string
  awayLabel: string
  onClose: () => void
  onAdded?: (name: string, side: Side, onCourt: boolean) => void
}) {
  const [name, setName] = useState('')
  const [side, setSide] = useState<Side>('home')
  const [onCourtChoice, setOnCourtChoice] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [position, setPosition] = useState<number | null>(null)
  const avatars = useProfileAvatars()

  const inGame = useLiveQuery(() => db.game_players.where('game_id').equals(gameId).toArray(), [gameId], [])
  const suggestions = useLiveQuery(async () => {
    const taken = new Set(inGame.map((p) => (p.guest_name ?? '').trim().toLowerCase()))
    const out: { name: string; user_id: string | null }[] = []
    const push = (n: string | null | undefined, user_id: string | null = null) => {
      const v = n?.trim()
      if (!v || taken.has(v.toLowerCase()) || out.some((o) => o.name.toLowerCase() === v.toLowerCase())) return
      out.push({ name: v, user_id })
    }
    if (teamId) {
      for (const m of await db.team_members.where('team_id').equals(teamId).toArray()) {
        const p = await db.profiles.get(m.user_id)
        push(p?.display_name || p?.handle, m.user_id)
      }
    }
    const recent = (await db.game_players.toArray()).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    for (const gp of recent) { push(gp.guest_name, gp.user_id ?? null); if (out.length >= 10) break }
    return out.slice(0, 10)
  }, [gameId, teamId, inGame.length, open], [])

  const sideOnCourt = inGame.filter((p) => p.side === side && p.on_court !== false).length
  const gameRow = useLiveQuery(() => db.games.get(gameId), [gameId])
  const autoOnCourt = sideOnCourt < gameSideSize(gameRow)
  const onCourt = onCourtChoice ?? autoOnCourt

  useEffect(() => {
    if (open) { setName(''); setSide('home'); setOnCourtChoice(null); setBusy(false); setPosition(null) }
  }, [open])

  if (!open) return null

  async function save() {
    const n = name.trim().slice(0, 40)
    if (!n || busy) return
    setBusy(true)
    try {
      // Re-check at save time so the placement reflects the live lineup. Clock fields are untouched.
      const place = onCourtChoice ?? await defaultOnCourtForSide(gameId, side)
      await addGamePlayerLocal({ game_id: gameId, guest_name: n, side, on_court: place, jersey_number: position })
      onAdded?.(n, side, place)
      onClose()
    } finally {
      setBusy(false)
    }
  }

  const sideBtn = (s: Side, label: string) => {
    const active = side === s
    const style = active && s === 'away' ? { background: '#E63D3A', borderColor: '#E63D3A', color: '#fff' } : undefined
    return (
      <button type="button" aria-pressed={active} onClick={() => { setSide(s); setOnCourtChoice(null) }} style={style}
        className={'min-h-11 truncate rounded-xl border px-3 py-2 text-sm font-bold ' + (active ? (s === 'home' ? 'border-fg bg-fg text-bg' : '') : 'border-line bg-surface')}>
        {label}
      </button>
    )
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Add late player" data-testid="latecomer-sheet"
        className="max-h-[92vh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-3xl border border-line bg-bg px-5 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3">
          <h2 className="min-w-0 flex-1 truncate text-xl font-bold tracking-tight">Add late player</h2>
          <button type="button" aria-label="Close add player" onClick={onClose}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-line text-lg font-black">×</button>
        </div>
        <div className="flex gap-1.5">
          <input className="input min-h-11 min-w-0 flex-1" placeholder="Player name" aria-label="Late player name" value={name} autoFocus
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void save() } }} />
        </div>
        {suggestions.length > 0 && (
          <div className="space-y-1">
            <span className="block text-[11px] font-bold text-muted">{teamId ? 'Team roster & recent players' : 'Recent players'}</span>
            <div className="flex flex-wrap gap-1.5" data-testid="latecomer-suggestions">
              {suggestions.map((s) => (
                <button key={s.name} type="button" aria-pressed={name.trim().toLowerCase() === s.name.toLowerCase()} onClick={() => setName(s.name)}
                  className={'inline-flex min-h-10 items-center gap-2 rounded-full border py-1.5 pl-1.5 pr-3.5 text-xs font-bold ' + (name.trim().toLowerCase() === s.name.toLowerCase() ? 'border-fg bg-fg text-bg' : 'border-line bg-surface')}>
                  <PlayerAvatar name={s.name} avatarUrl={avatars.forName(s.name, s.user_id)} size="xs" />
                  <span>{s.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <PositionPills value={position} onChange={setPosition} />
        <div className="space-y-1">
          <span className="block text-xs font-bold text-muted">Assign to side</span>
          <div className="grid grid-cols-2 gap-2.5" role="group" aria-label="Assign late player to side">
            {sideBtn('home', homeLabel)}
            {sideBtn('away', awayLabel)}
          </div>
        </div>
        <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-2.5">
          <span className="min-w-0 flex-1 text-xs font-semibold leading-snug" data-testid="latecomer-placement">
            Starts {onCourt ? 'on court' : 'on the bench'}{onCourtChoice === null ? ' · ' + (side === 'home' ? homeLabel : awayLabel) + ' has ' + sideOnCourt + ' on court' : ''}
          </span>
          <button type="button" className="btn-ghost min-h-10 shrink-0 px-3.5 text-xs font-black" onClick={() => setOnCourtChoice(!onCourt)}>
            {onCourt ? 'Move to bench' : 'Put on court'}
          </button>
        </div>
        <div className="flex gap-3 pt-1">
          <button type="button" className="btn-ghost min-h-12 shrink-0 px-5 text-sm font-black" onClick={onClose}>Cancel</button>
          <button type="button" className="btn min-h-12 min-w-0 flex-1 truncate text-sm font-black" disabled={!name.trim() || busy} onClick={() => void save()}>
            Add to {side === 'home' ? homeLabel : awayLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
