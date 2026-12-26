import { useState } from 'react'
import { Link } from 'react-router-dom'
import { respondToOrganizerInviteLocal } from '../db/dexie'
import { formatNaira } from '../lib/events'
import type { EventOrganizer, GoodstatEvent } from '../lib/types'

interface Props {
  invites: EventOrganizer[]
  eventsById: Map<string, GoodstatEvent>
  responderUserId: string | null
  compact?: boolean
}

export function PendingEventInvitesBanner({ invites, eventsById, responderUserId, compact = false }: Props) {
  const [decliningId, setDecliningId] = useState<string | null>(null)
  const [declineNote, setDeclineNote] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  if (invites.length === 0) return null

  async function accept(inv: EventOrganizer) {
    setBusyId(inv.id)
    try {
      await respondToOrganizerInviteLocal({
        organizer_id: inv.id,
        invite_status: 'accepted',
        responder_user_id: responderUserId,
      })
    } finally {
      setBusyId(null)
    }
  }

  async function confirmDecline(inv: EventOrganizer) {
    setBusyId(inv.id)
    try {
      await respondToOrganizerInviteLocal({
        organizer_id: inv.id,
        invite_status: 'declined',
        responder_user_id: responderUserId,
        decline_note: declineNote,
      })
      setDecliningId(null)
      setDeclineNote('')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section
      aria-label="Pending co-organizer invites"
      data-testid="pending-event-invites"
      className="card space-y-3 border border-brand/30 bg-brand-soft/40"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex h-2 w-2 shrink-0 rounded-full bg-brand-fill" aria-hidden />
          <h2 className="text-sm font-extrabold tracking-tight text-fg truncate">
            {compact ? "You're invited to co-organize" : 'Pending Invites (' + invites.length + ')'}
          </h2>
        </div>
        <span className="shrink-0 rounded-full bg-[#e63d3a] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
          Action needed
        </span>
      </div>

      <ul className="space-y-3">
        {invites.map((inv) => {
          const ev = eventsById.get(inv.event_id)
          const isDeclining = decliningId === inv.id
          const isBusy = busyId === inv.id
          return (
            <li
              key={inv.id}
              data-testid={'invite-card-' + inv.id}
              className="rounded-xl border border-line bg-surface p-3 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  {ev ? (
                    compact ? (
                      <p className="text-sm font-bold text-fg truncate">{ev.title}</p>
                    ) : (
                      <Link to={'/events/' + ev.id} className="text-sm font-bold text-fg hover:text-brand truncate block">
                        {ev.title}
                      </Link>
                    )
                  ) : (
                    <p className="text-sm font-bold text-fg truncate">Competition Event</p>
                  )}
                  <p className="mt-0.5 text-xs text-muted truncate">
                    Role: <span className="font-semibold text-fg">{inv.role}</span>
                    {ev ? ' · ' + ev.court_name : ''}
                  </p>
                </div>
                <span className="shrink-0 rounded-lg bg-surface-2 px-2 py-1 text-xs font-extrabold text-fg tabular-nums">
                  {inv.agreed_payout_ngn > 0 ? formatNaira(inv.agreed_payout_ngn) : 'Volunteer'}
                </span>
              </div>

              {isDeclining ? (
                <div className="space-y-2">
                  <input
                    className="input min-h-10 text-xs"
                    placeholder="Optional note (e.g. out of town that weekend)"
                    value={declineNote}
                    onChange={(e) => setDeclineNote(e.target.value)}
                    aria-label="Decline note"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => confirmDecline(inv)}
                      className="btn min-h-10 flex-1 text-xs"
                    >
                      Confirm Decline
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => { setDecliningId(null); setDeclineNote('') }}
                      className="btn-secondary min-h-10 px-3 text-xs"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => accept(inv)}
                    className="inline-flex min-h-10 flex-1 items-center justify-center rounded-xl bg-[#e63d3a] px-3 text-xs font-extrabold text-white transition-colors hover:bg-[#cf312e] disabled:opacity-50"
                  >
                    Accept Invite
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setDecliningId(inv.id)}
                    className="inline-flex min-h-10 flex-1 items-center justify-center rounded-xl border border-line bg-surface-2 px-3 text-xs font-bold text-fg transition-colors hover:bg-surface disabled:opacity-50"
                  >
                    Decline
                  </button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
