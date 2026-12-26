import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getLocalUserId } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { matchesOrganizerInvite } from '../lib/events'

/** Compact quick-access pill that jumps to Events & Registration without bloating the 5-tab dock. */
export function EventsShortcut({ className = '' }: { className?: string }) {
  const { user } = useAuth()
  const [uid, setUid] = useState<string | null>(null)
  useEffect(() => { let alive = true; void getLocalUserId(user?.id ?? null).then((id) => { if (alive) setUid(id) }); return () => { alive = false } }, [user?.id])
  const profile = useLiveQuery(() => (uid ? db.profiles.get(uid) : undefined), [uid])
  const organizers = useLiveQuery(() => db.event_organizers.toArray(), [], [])

  const pendingCount = organizers.filter(
    (o) => !o.deleted_at && o.invite_status === 'pending' && matchesOrganizerInvite(o, {
      userId: uid,
      email: user?.email ?? null,
      handle: profile?.handle ?? null,
    }),
  ).length

  return (
    <Link
      to="/events"
      data-testid="events-shortcut"
      className={'inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 text-xs font-bold text-brand transition-colors hover:bg-brand-soft ' + className}
    >
      <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <rect x="3" y="4" width="18" height="18" rx="2" />
        <path d="M16 2v4M8 2v4M3 10h18" />
      </svg>
      Events
      {pendingCount > 0 && (
        <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#6e0d25] px-1 text-[10px] font-extrabold text-white">
          {pendingCount}
        </span>
      )}
    </Link>
  )
}
