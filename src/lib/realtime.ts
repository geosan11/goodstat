import { useEffect } from 'react'
import { db } from '../db/dexie'
import { getSupabase } from './supabase'
import type { GameEvent, Game } from './types'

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
