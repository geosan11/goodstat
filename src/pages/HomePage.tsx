import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { createGameLocal, db, getLocalUserId } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'

export function HomePage() {
  const { user, configured } = useAuth()
  const games = useLiveQuery(() => db.games.orderBy('played_at').reverse().toArray(), [], [])
  const [title, setTitle] = useState('')
  const [court, setCourt] = useState('')

  async function addPickup(e: FormEvent) {
    e.preventDefault()
    const uid = await getLocalUserId(user?.id ?? null)
    // Pickup games are not tied to a team: team_id stays null.
    await createGameLocal({ created_by: uid, team_id: null, title: title || 'Pickup game', court_name: court })
    setTitle(''); setCourt('')
  }

  return (
    <section className="space-y-5">
      <div className="flex items-baseline justify-between">
        <h1 className="text-2xl font-black">Pickup games</h1>
        {configured && !user && <Link to="/auth" className="text-sm font-bold underline">Sign in</Link>}
      </div>

      <form onSubmit={addPickup} className="card space-y-3">
        <h2 className="font-bold">New pickup game</h2>
        <input className="input" placeholder="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Game title" />
        <input className="input" placeholder="Court (optional)" value={court} onChange={(e) => setCourt(e.target.value)} aria-label="Court name" />
        <button className="btn w-full" type="submit">Start pickup game</button>
        <p className="text-xs text-muted">Saved on this device first, then synced in batches when you are online and signed in.</p>
      </form>

      {games.length === 0 ? (
        <p className="text-sm text-muted">No games yet. Stats are recorded locally, with no external scores or feeds.</p>
      ) : (
        <ul className="space-y-2">
          {games.map((g) => (
            <li key={g.id} className="card flex items-center justify-between">
              <div>
                <p className="font-bold">{g.title ?? 'Pickup game'}</p>
                <p className="text-xs text-muted">{g.court_name ?? 'Court not set'} · {new Date(g.played_at).toLocaleString()}</p>
              </div>
              <div className="text-right">
                <p className="text-lg font-black tabular-nums">{g.home_score}–{g.away_score}</p>
                <span className={'text-xs font-bold ' + (g.status === 'live' ? 'text-live' : 'text-muted')}>{g.team_id ? 'Team' : 'Pickup'} · {g.status}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
