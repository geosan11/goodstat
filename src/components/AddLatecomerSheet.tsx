import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { addGamePlayerLocal, db, defaultOnCourtForSide } from '../db/dexie'
import type { Side } from '../lib/types'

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

  const inGame = useLiveQuery(() => db.game_players.where('game_id').equals(gameId).toArray(), [gameId], [])
  const suggestions = useLiveQuery(async () => {
    const taken = new Set(inGame.map((p) => (p.guest_name ?? '').trim().toLowerCase()))
    const out: string[] = []
    const push = (n: string | null | undefined) => {
      const v = n?.trim()
      if (!v || taken.has(v.toLowerCase()) || out.some((o) => o.toLowerCase() === v.toLowerCase())) return
      out.push(v)
    }
    if (teamId) {
      for (const m of await db.team_members.where('team_id').equals(teamId).toArray()) {
        const p = await db.profiles.get(m.user_id)
        push(p?.display_name || p?.handle)
      }
    }
    const recent = (await db.game_players.toArray()).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    for (const gp of recent) { push(gp.guest_name); if (out.length >= 10) break }
    return out.slice(0, 10)
  }, [gameId, teamId, inGame.length, open], [])

  const sideOnCourt = inGame.filter((p) => p.side === side && p.on_court !== false).length
  const autoOnCourt = sideOnCourt < 5
  const onCourt = onCourtChoice ?? autoOnCourt

  useEffect(() => {
    if (open) { setName(''); setSide('home'); setOnCourtChoice(null); setBusy(false) }
  }, [open])

  if (!open) return null

  async function save() {
    const n = name.trim().slice(0, 40)
    if (!n || busy) return
    setBusy(true)
    try {
      // Re-check at save time so the placement reflects the live lineup. Clock fields are untouched.
      const place = onCourtChoice ?? await defaultOnCourtForSide(gameId, side)
      await addGamePlayerLocal({ game_id: gameId, guest_name: n, side, on_court: place })
      onAdded?.(n, side, place)
      onClose()
    } finally {
      setBusy(false)
    }
  }

  const sideBtn = (s: Side, label: string) => {
    const active = side === s
    const style = active && s === 'away' ? { background: '#6E0D25', borderColor: '#6E0D25', color: '#fff' } : undefined
    return (
      <button type="button" aria-pressed={active} onClick={() => { setSide(s); setOnCourtChoice(null) }} style={style}
        className={'min-h-11 truncate rounded-xl border px-2 text-sm font-black ' + (active ? (s === 'home' ? 'border-fg bg-fg text-bg' : '') : 'border-line bg-surface')}>
        {label}
      </button>
    )
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Add late player" data-testid="latecomer-sheet"
        className="w-full max-w-md space-y-3 rounded-t-3xl border border-line bg-bg p-4 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-black">Add late player</h2>
          <button type="button" aria-label="Close add player" onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-full border border-line text-lg font-black">×</button>
        </div>
        <div className="flex gap-1.5">
          <input className="input min-h-11 flex-1" placeholder="Player name" aria-label="Late player name" value={name} autoFocus
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void save() } }} />
        </div>
        {suggestions.length > 0 && (
          <div className="space-y-1">
            <span className="block text-[11px] font-bold text-muted">{teamId ? 'Team roster & recent players' : 'Recent players'}</span>
            <div className="flex flex-wrap gap-1.5" data-testid="latecomer-suggestions">
              {suggestions.map((s) => (
                <button key={s} type="button" aria-pressed={name.trim().toLowerCase() === s.toLowerCase()} onClick={() => setName(s)}
                  className={'min-h-10 rounded-full border px-3 text-xs font-bold ' + (name.trim().toLowerCase() === s.toLowerCase() ? 'border-fg bg-fg text-bg' : 'border-line bg-surface')}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="space-y-1">
          <span className="block text-xs font-bold text-muted">Assign to side</span>
          <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Assign late player to side">
            {sideBtn('home', homeLabel)}
            {sideBtn('away', awayLabel)}
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-1.5">
          <span className="text-xs font-bold" data-testid="latecomer-placement">
            Starts {onCourt ? 'on court' : 'on the bench'}{onCourtChoice === null ? ' · ' + (side === 'home' ? homeLabel : awayLabel) + ' has ' + sideOnCourt + ' on court' : ''}
          </span>
          <button type="button" className="btn-ghost min-h-10 px-3 text-xs font-black" onClick={() => setOnCourtChoice(!onCourt)}>
            {onCourt ? 'Move to bench' : 'Put on court'}
          </button>
        </div>
        <div className="flex gap-2">
          <button type="button" className="btn-ghost min-h-11 px-4 text-sm font-black" onClick={onClose}>Cancel</button>
          <button type="button" className="btn min-h-11 flex-1 text-sm font-black" disabled={!name.trim() || busy} onClick={() => void save()}>
            Add to {side === 'home' ? homeLabel : awayLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
