import { useEffect } from 'react'
import { db } from '../db/dexie'
import { getSupabase } from './supabase'
import type { CompetitionCheckin, GameEvent, Game } from './types'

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
        if (row && row.id) void db.games.put({ ...row })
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
