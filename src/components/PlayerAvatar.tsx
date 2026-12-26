import { useMemo } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/dexie'
import { initials } from '../lib/roster'

export type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl'

const SIZES: Record<AvatarSize, string> = {
  xs: 'h-6 w-6 text-[10px]',
  sm: 'h-7 w-7 text-[10px]',
  md: 'h-9 w-9 text-xs',
  lg: 'h-12 w-12 text-sm',
  xl: 'h-20 w-20 text-2xl',
}

/** Consistent circular player avatar: profile picture (object-cover) or clean initials fallback. */
export function PlayerAvatar({
  name, avatarUrl, size = 'sm', className = '',
}: {
  name: string | null | undefined
  avatarUrl?: string | null
  size?: AvatarSize
  className?: string
}) {
  const base = SIZES[size] + ' shrink-0 rounded-full ' + className
  if (avatarUrl) {
    return <img src={avatarUrl} alt="" data-testid="player-avatar-img" className={base + ' object-cover'} />
  }
  return (
    <span
      aria-hidden
      data-testid="player-avatar-initials"
      className={base + ' inline-flex items-center justify-center bg-brand-soft font-black leading-none text-brand'}
    >
      {initials(name)}
    </span>
  )
}

/**
 * Looks up profile pictures saved on this device (Dexie profiles) by account id,
 * then by display name / handle, so linked players show their picture even when the
 * game-player row itself has no avatar_url.
 */
export function useProfileAvatars() {
  const profiles = useLiveQuery(() => db.profiles.toArray(), [], [])
  return useMemo(() => {
    const byId = new Map<string, string>()
    const byName = new Map<string, string>()
    for (const p of profiles) {
      const url = p.avatar_url?.trim()
      if (!url) continue
      byId.set(p.id, url)
      for (const n of [p.display_name, p.handle]) {
        const k = n?.trim().toLowerCase()
        if (k && !byName.has(k)) byName.set(k, url)
      }
    }
    const byUserOrName = (userId: string | null | undefined, name: string | null | undefined) =>
      (userId ? byId.get(userId) : undefined) ?? (name ? byName.get(name.trim().toLowerCase()) : undefined) ?? null
    return {
      forPlayer: (p: { user_id?: string | null; guest_name?: string | null; avatar_url?: string | null }) =>
        p.avatar_url?.trim() || byUserOrName(p.user_id, p.guest_name),
      forName: (name: string | null | undefined, userId?: string | null) => byUserOrName(userId, name),
      forUser: (userId: string) => byId.get(userId) ?? null,
    }
  }, [profiles])
}
