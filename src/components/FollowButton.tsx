import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, followTargetLocal, getLocalUserId, unfollowTargetLocal } from '../db/dexie'
import { useOptionalAuthUserId } from '../auth/AuthProvider'
import { isFollowing, targetFollowsViewer } from '../lib/followsAndAlerts'
import type { FollowTargetType } from '../lib/types'

const VERB: Record<FollowTargetType, string> = {
  court: 'Court',
  organizer: 'Organizer',
  player: 'Player',
  team: 'Team',
}

/** Compact follow / unfollow pill. Unfollowing immediately stops alerts from this target. */
export function FollowButton({
  targetType, targetId, label, compact = false, className = '',
}: {
  targetType: FollowTargetType
  targetId: string | null | undefined
  label?: string | null
  compact?: boolean
  className?: string
}) {
  const authId = useOptionalAuthUserId()
  const [uid, setUid] = useState<string | null>(null)
  useEffect(() => { void getLocalUserId(authId).then(setUid) }, [authId])
  const follows = useLiveQuery(() => db.user_follows.toArray(), [], [])
  const [busy, setBusy] = useState(false)
  if (!targetId) return null
  const following = isFollowing(follows, uid, targetType, targetId)
  // They follow you and you do not follow them yet: offer "Follow back".
  const followBack = !following && targetFollowsViewer(follows, uid, targetType, targetId)
  const noun = VERB[targetType]
  const text = following ? 'Following ' + noun : followBack ? 'Follow back' : compact ? '+ Follow ' + noun : 'Follow ' + noun

  async function toggle() {
    if (!uid || !targetId || busy) return
    setBusy(true)
    try {
      if (following) await unfollowTargetLocal({ follower_user_id: uid, target_type: targetType, target_id: targetId })
      else await followTargetLocal({ follower_user_id: uid, target_type: targetType, target_id: targetId, target_label: label ?? null })
    } finally {
      setBusy(false)
    }
  }

  return (
    <button
      type="button"
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); void toggle() }}
      aria-pressed={following}
      aria-label={(following ? 'Unfollow ' : followBack ? 'Follow back ' : 'Follow ') + noun.toLowerCase() + (label ? ' ' + label : '')}
      title={following ? 'Unfollow (stops notifications)' : followBack ? 'Follow back' : 'Follow ' + noun.toLowerCase()}
      data-testid={'follow-' + targetType}
      data-following={following ? 'true' : 'false'}
      data-follow-back={followBack ? 'true' : 'false'}
      disabled={!uid || busy}
      className={'inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-full border font-bold transition-colors disabled:opacity-50 '
        + (compact ? 'h-8 px-2.5 text-[11px] ' : 'h-9 px-3 text-xs ')
        + (following ? 'border-brand bg-brand-soft text-brand ' : 'border-line bg-surface text-fg hover:bg-surface-2 ')
        + className}
    >
      {following ? '✓ ' : ''}{text}
    </button>
  )
}
