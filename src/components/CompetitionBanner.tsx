import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/dexie'

function isTournament(title: string, date: string): boolean {
  const t = title.toLowerCase()
  return date.startsWith('2027-01-02') || t.includes('tournament') || t.includes('jan 2')
}

/** Home entry for the Jan 2, 2027 16-team tournament. Links to a matching local event when one exists. */
export function CompetitionBanner() {
  const events = useLiveQuery(() => db.events.toArray(), [], [])
  const match = events.find((e) => !e.deleted_at && e.status !== 'cancelled' && isTournament(e.title, e.event_date))
  const to = match ? '/events/' + match.id : '/events'

  return (
    <Link to={to} className="card flex items-center gap-3" data-testid="competition-banner">
      {match?.banner_url ? (
        <img src={match.banner_url} alt="" loading="lazy" data-testid="competition-banner-image" className="h-14 w-20 shrink-0 rounded-xl object-cover" />
      ) : (
        <span aria-hidden className="h-10 w-1 shrink-0 rounded-full bg-brand-fill" />
      )}
      <span className="min-w-0 flex-1">
        <span className="overline block">Jan 2, 2027</span>
        <span className="mt-0.5 block text-[17px] font-extrabold leading-tight text-fg">16-team tournament</span>
        <span className="mt-0.5 block text-[13px] font-semibold text-muted">
          {match ? match.title + ' · ' + match.court_name : 'Register a team or follow the bracket'}
        </span>
      </span>
      <span className="btn-ghost inline-flex min-h-11 shrink-0 items-center px-3 text-xs">View</span>
    </Link>
  )
}
