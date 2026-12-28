import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getLocalUserId } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { getCelebrationState, subscribeCelebrations } from '../lib/celebrations'
import {
  recordPromoImpression,
  shouldShowCompetitionPopup,
  snoozePromo,
  userHasRegistered,
} from '../lib/competitionPromo'

function isTournament(title: string, date: string): boolean {
  const t = title.toLowerCase()
  return date.startsWith('2027-01-02') || t.includes('tournament') || t.includes('jan 2')
}

export function CompetitionPopup() {
  const { user } = useAuth()
  const [uid, setUid] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [celebrationOpen, setCelebrationOpen] = useState(() => Boolean(getCelebrationState().current))

  useEffect(() => { void getLocalUserId(user?.id ?? null).then(setUid) }, [user?.id])
  useEffect(() => subscribeCelebrations((s) => setCelebrationOpen(Boolean(s.current))), [])

  const profile = useLiveQuery(() => (uid ? db.profiles.get(uid) : undefined), [uid])
  const registrations = useLiveQuery(() => db.event_registrations.toArray(), [], [])
  const events = useLiveQuery(() => db.events.toArray(), [], [])

  const registered = userHasRegistered(registrations, {
    userId: uid,
    displayName: profile?.display_name,
    handle: profile?.handle,
  })

  useEffect(() => {
    if (!uid) return
    const show = shouldShowCompetitionPopup({ registered, celebrationOpen })
    setOpen(show)
    if (show) recordPromoImpression()
  }, [uid, registered, celebrationOpen, registrations.length])

  if (!open || celebrationOpen || registered) return null

  const match = events.find((e) => !e.deleted_at && e.status !== 'cancelled' && isTournament(e.title, e.event_date))
  const to = match ? '/events/' + match.id : '/events'

  function later() {
    snoozePromo()
    setOpen(false)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 pb-[calc(7rem+env(safe-area-inset-bottom))] sm:items-center" data-testid="competition-popup">
      <div role="dialog" aria-modal="true" aria-labelledby="competition-popup-title" className="card w-full max-w-md space-y-3">
        <p className="overline">Jan 2, 2027</p>
        <h2 id="competition-popup-title" className="text-2xl font-extrabold tracking-tight text-fg">16-team tournament</h2>
        <p className="text-[15px] text-muted">One day, sixteen teams. Register before the bracket fills.</p>
        <Link to={to} className="btn-brand flex min-h-12 w-full items-center justify-center" onClick={() => { snoozePromo(); setOpen(false) }}>
          See the event
        </Link>
        <button type="button" className="btn-ghost min-h-11 w-full" onClick={later}>Later</button>
      </div>
    </div>
  )
}
