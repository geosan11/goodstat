import { useEffect } from 'react'
import { db } from '../db/dexie'
import { getSupabase } from './supabase'
import { preserveLocalGameVerification } from './gameVerification'
import type { CompetitionAlert, CompetitionCheckin, GameEvent, Game } from './types'

/**
 * Supabase Realtime is used ONLY while an active (live) game screen is mounted.
 * The channel is filtered to that one game and removed on unmount or when the
 * game is no longer live. Nothing else in the app opens a realtime channel.
 */
export function useActiveGameRealtime(gameId: string | null, isLive: boolean) {
  useEffect(() => {
    const sb = getSupabase()
    if (!sb || !gameId || !isLive) return
    const channel = sb
      .channel('game:' + gameId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'game_events', filter: 'game_id=eq.' + gameId }, (payload) => {
        const row = payload.new as GameEvent | undefined
        if (row && row.id) void db.game_events.put({ ...row })
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'games', filter: 'id=eq.' + gameId }, (payload) => {
        const row = payload.new as Game | undefined
        if (row && row.id) {
          void db.transaction('rw', db.games, async () => {
            const local = await db.games.get(row.id)
            await db.games.put(preserveLocalGameVerification({ ...row }, local))
          })
        }
      })
      .subscribe()
    return () => {
      void sb.removeChannel(channel)
    }
  }, [gameId, isLive])
}

/**
 * Competition Map WebSocket subscription: active ONLY while the Competition Map panel
 * is open for this game, cleanly unsubscribed on close/unmount (zero global polling).
 * Server-side RLS ensures each viewer only receives check-ins they are permitted to see.
 */
export function useCompetitionCheckinsRealtime(gameId: string | null, enabled: boolean) {
  useEffect(() => {
    const sb = getSupabase()
    if (!sb || !gameId || !enabled) return
    let channel: ReturnType<typeof sb.channel> | null = null
    try {
      channel = sb
        .channel('competition_checkins:' + gameId)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'competition_checkins', filter: 'game_id=eq.' + gameId },
          (payload) => {
            if (payload.eventType === 'DELETE') {
              const oldRow = payload.old as { id?: string } | undefined
              if (oldRow?.id) void db.competition_checkins.delete(oldRow.id)
              return
            }
            const row = payload.new as CompetitionCheckin | undefined
            if (!row?.id) return
            void db.competition_checkins.get(row.id).then((local) => {
              if (local?._dirty && local.updated_at > row.updated_at) return
              void db.competition_checkins.put({ ...row, _dirty: 0 })
            })
          },
        )
        .subscribe()
    } catch {
      // Gracefully fall back to local Dexie if migration 0010 is not applied yet.
    }
    return () => {
      if (channel) void sb.removeChannel(channel)
    }
  }, [gameId, enabled])
}

/**
 * Competition start alerts: ONE lightweight WebSocket channel for signed-in users while the
 * app shell is mounted. No polling. Rows are stored in Dexie; the UI filters them against
 * active follows. Graceful no-op if migration 0011 is not applied yet.
 */
export function useCompetitionAlertsRealtime(signedIn: boolean) {
  useEffect(() => {
    const sb = getSupabase()
    if (!sb || !signedIn) return
    let channel: ReturnType<typeof sb.channel> | null = null
    try {
      channel = sb
        .channel('competition_alerts')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'competition_alerts' }, (payload) => {
          if (payload.eventType === 'DELETE') {
            const oldRow = payload.old as { id?: string } | undefined
            if (oldRow?.id) void db.competition_alerts.delete(oldRow.id)
            return
          }
          const row = payload.new as CompetitionAlert | undefined
          if (!row?.id) return
          void db.competition_alerts.where('game_id').equals(row.game_id).first().then(async (local) => {
            if (local && local.id !== row.id) {
              if (local._dirty) return
              await db.competition_alerts.delete(local.id)
            }
            const same = local && local.id === row.id ? local : undefined
            if (same?._dirty && same.updated_at > row.updated_at) return
            await db.competition_alerts.put({
              ...row,
              team_names: row.team_names ?? [], team_ids: row.team_ids ?? [], player_ids: row.player_ids ?? [],
              participant_user_ids: row.participant_user_ids ?? [], court_keys: row.court_keys ?? [],
              _dirty: 0,
            })
          }).catch(() => { /* local write failure is non-fatal */ })
        })
        .subscribe()
    } catch {
      // Migration 0011 not applied yet: stay local-only.
    }
    return () => {
      if (channel) void sb.removeChannel(channel)
    }
  }, [signedIn])
}
