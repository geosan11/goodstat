import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getLocalUserId } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { getDismissedAlerts, onAlertPrefsChange, shouldNotify } from '../lib/followsAndAlerts'
import type { LocalCompetitionAlert } from '../db/dexie'

const RECENT_MS = 12 * 60 * 60 * 1000

/**
 * Competition start alerts this viewer should see right now.
 * Filtered strictly against ACTIVE follows (deleted_at == null) and participation, so an
 * unfollow hides the banner immediately. Alerts for games that have ended are dropped.
 */
export function useVisibleCompetitionAlerts(): { alerts: LocalCompetitionAlert[]; banner: LocalCompetitionAlert | null; uid: string | null } {
  const { user } = useAuth()
  const [uid, setUid] = useState<string | null>(null)
  useEffect(() => { void getLocalUserId(user?.id ?? null).then(setUid) }, [user?.id])
  const alerts = useLiveQuery(() => db.competition_alerts.orderBy('started_at').reverse().toArray(), [], [])
  const follows = useLiveQuery(() => db.user_follows.toArray(), [], [])
  const games = useLiveQuery(() => db.games.toArray(), [], [])
  const myPlayers = useLiveQuery(() => (uid ? db.game_players.filter((p) => p.user_id === uid).toArray() : []), [uid], [])
  const [dismissed, setDismissed] = useState<string[]>(() => getDismissedAlerts())
  useEffect(() => onAlertPrefsChange(() => setDismissed(getDismissedAlerts())), [])

  const visible = useMemo(() => {
    const gameById = new Map(games.map((g) => [g.id, g]))
    const myGameIds = new Set(myPlayers.map((p) => p.game_id))
    const now = Date.now()
    return alerts.filter((a) => {
      const g = gameById.get(a.game_id)
      if (g && g.status === 'completed') return false
      if (now - Date.parse(a.started_at) > RECENT_MS) return false
      if (uid && myGameIds.has(a.game_id) && a.organizer_user_id !== uid) return true
      return shouldNotify(a, uid, follows)
    })
  }, [alerts, follows, games, myPlayers, uid])

  const banner = visible.find((a) => !dismissed.includes(a.id)) ?? null
  return { alerts: visible, banner, uid }
}
