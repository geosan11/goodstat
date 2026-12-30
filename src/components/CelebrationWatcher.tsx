import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getLocalUserId } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { syncPlayerAchievements } from '../lib/achievements'
import { ALL_COURTS, computeCourtPlayerStandings, listCourts } from '../lib/standings'
import { evaluateSelfAscension } from '../lib/leaderboardRanks'
import { enqueueCelebrationBatch, type CelebrationInput } from '../lib/celebrations'

/**
 * Observes local Dexie completed games for the active player and automatically
 * triggers celebration popups when they ascend on a leaderboard or unlock an achievement.
 */
export function CelebrationWatcher() {
  const { user } = useAuth()
  const [uid, setUid] = useState<string | null>(null)
  useEffect(() => {
    void getLocalUserId(user?.id ?? null).then(setUid)
  }, [user?.id])

  const games = useLiveQuery(() => db.games.toArray(), [])
  const players = useLiveQuery(() => db.game_players.toArray(), [])
  const events = useLiveQuery(() => db.game_events.toArray(), [])
  const profiles = useLiveQuery(() => db.profiles.toArray(), [])

  useEffect(() => {
    if (!uid || !games || !players || !events || !profiles) return
    const completed = games.filter((g) => g.status === 'completed' && !g.is_forfeit)
    if (completed.length === 0) return

    const selfKey = 'u:' + uid
    const playerInCompleted = players.some(
      (p) => p.user_id === uid && completed.some((g) => g.id === p.game_id),
    )
    if (!playerInCompleted) return

    const overallRows = computeCourtPlayerStandings(completed, players, events, ALL_COURTS, { profiles })
    const boards: { boardKey: string; boardLabel: string; rows: { id: string }[] }[] = [
      {
        boardKey: 'all-courts:overall',
        boardLabel: 'All Courts Leaderboard',
        rows: overallRows.map((r) => ({ id: r.key })),
      },
    ]

    for (const court of listCourts(completed)) {
      const cRows = computeCourtPlayerStandings(completed, players, events, court, { profiles })
      if (cRows.some((r) => r.key === selfKey)) {
        boards.push({
          boardKey: 'court:' + court.toLowerCase(),
          boardLabel: court,
          rows: cRows.map((r) => ({ id: r.key })),
        })
      }
    }

    const batch: CelebrationInput[] = []
    const ascensions = evaluateSelfAscension(selfKey, boards)
    for (const asc of ascensions) {
      const headline = asc.isFirst
        ? 'You claimed #1!'
        : asc.isTopThree
          ? 'You entered the Top 3!'
          : 'You moved up the board!'
      batch.push({
        kind: 'rank_up',
        title: headline,
        subtitle: asc.boardLabel,
        boardLabel: asc.boardLabel,
        fromRank: asc.fromRank,
        toRank: asc.toRank,
        delta: asc.delta,
        isFirst: asc.isFirst,
        actionTo: '/standings',
        actionLabel: 'View Standings',
      })
    }

    const sync = syncPlayerAchievements({
      playerKey: selfKey,
      games: completed,
      players,
      events,
      profiles,
    })

    for (const ach of sync.newlyUnlocked) {
      batch.push({
        kind: 'achievement',
        achievementId: ach.id,
        tier: ach.tier,
        icon: ach.icon,
        title: ach.title,
        description: ach.description,
        actionTo: '/players/' + encodeURIComponent(selfKey),
        actionLabel: 'View Badges',
      })
    }

    if (batch.length > 0) {
      enqueueCelebrationBatch(batch)
    }
  }, [uid, games, players, events, profiles])

  return null
}
