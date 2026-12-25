import { useEffect, useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { db, getLocalUserId, nowIso, saveProfileLocal } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { normalizeHandle, validateHandle } from '../lib/invites'
import { isProActive, subscriptionLabel } from '../lib/plans'
import { UpgradeCard } from '../components/UpgradeCard'
import type { Position } from '../lib/types'
import { HeightInputs } from '../components/HeightInputs'
import { AvatarPicker } from '../components/AvatarPicker'
import { FeedbackForm } from '../components/FeedbackForm'
import { isValidHeightCm } from '../lib/height'
import { syncNow } from '../lib/sync'
import { LiveAlertsOptIn } from '../components/LiveAlertsOptIn'
import { CustomSelect } from '../components/CustomSelect'

export const PROFILE_SYNCED_MSG = 'Profile saved and synced.'
export const PROFILE_SYNC_FAILED_MSG = 'Saved on this device — cloud sync failed. Tap the cloud icon to retry.'
export const PROFILE_LOCAL_MSG = 'Profile saved on this device.'

const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C']

export function ProfilePage() {
  const { user, configured, signOut } = useAuth()
  const [uid, setUid] = useState<string | null>(null)
  useEffect(() => { void getLocalUserId(user?.id ?? null).then(setUid) }, [user?.id])
  const profile = useLiveQuery(() => (uid ? db.profiles.get(uid) : undefined), [uid])

  const [handle, setHandle] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [position, setPosition] = useState<Position | ''>('')
  const [jersey, setJersey] = useState('')
  const [heightCm, setHeightCm] = useState<number | null>(null)
  const [avatar, setAvatar] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // Signature of the stored profile as last copied into the form. Re-hydrates when the
  // stored profile changes (e.g. the server profile pulled after sign-in arrives after
  // this page mounted with an empty local profile) unless the user has started editing.
  const [loaded, setLoaded] = useState<string | null>(null)
  const [edited, setEdited] = useState(false)
  const signature = profile
    ? JSON.stringify([profile.id, profile.updated_at, profile.handle, profile.display_name, profile.position, profile.jersey_number, profile.height_cm, profile.avatar_url])
    : null

  if (profile && signature && loaded !== signature && !edited) {
    setLoaded(signature)
    setHandle(profile.handle ?? '')
    setDisplayName(profile.display_name ?? '')
    setPosition(profile.position ?? '')
    setJersey(profile.jersey_number?.toString() ?? '')
    setHeightCm(profile.height_cm ?? null)
    setAvatar(profile.avatar_url ?? null)
  }

  function edit<T>(setter: (v: T) => void) {
    return (v: T) => { setEdited(true); setter(v) }
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!uid) return
    const hErr = handle ? validateHandle(handle) : null
    if (hErr) { setMsg(hErr); return }
    if (!isValidHeightCm(heightCm)) { setMsg('Height must be between 100 and 260 cm.'); return }
    const ts = nowIso()
    await saveProfileLocal({
      id: uid,
      handle: handle ? normalizeHandle(handle) : null,
      display_name: displayName.trim() || null,
      position: position || null,
      jersey_number: jersey === '' ? null : Number(jersey),
      height_cm: heightCm,
      bio: profile?.bio ?? null,
      avatar_url: avatar,
      plan_tier: profile?.plan_tier ?? 'free',
      subscription_status: profile?.subscription_status ?? 'free',
      paystack_customer_code: profile?.paystack_customer_code ?? null,
      paystack_subscription_code: profile?.paystack_subscription_code ?? null,
      subscription_updated_at: profile?.subscription_updated_at ?? null,
      created_at: profile?.created_at ?? ts,
      updated_at: ts,
    })
    if (!user) { setMsg(PROFILE_LOCAL_MSG); return }
    // Signed in: push the queued profile (including avatar_url) right away. One targeted
    // sync, no polling. The local Dexie write above already succeeded either way.
    setSaving(true)
    setMsg('Saving…')
    try {
      const res = await syncNow(undefined, { userId: user.id })
      const stillQueued = (await db.sync_queue.where('table').equals('profiles').filter((q) => q.record_id === uid).toArray())
      if (res && res.push.failed === 0 && stillQueued.length === 0) {
        setMsg(PROFILE_SYNCED_MSG)
      } else {
        const reason = stillQueued.find((q) => q.last_error)?.last_error
        setMsg(PROFILE_SYNC_FAILED_MSG + (reason ? ' (' + reason + ')' : ''))
      }
    } catch (e) {
      // syncNow rethrows pull-stage errors. If our profile row left the queue, the push
      // itself succeeded and the profile is on the server.
      const left = await db.sync_queue.where('table').equals('profiles').filter((q) => q.record_id === uid).count()
      if (left === 0 && (await db.profiles.get(uid))?._dirty === 0) {
        setMsg(PROFILE_SYNCED_MSG)
      } else {
        const reason = e instanceof Error ? e.message : String(e)
        setMsg(PROFILE_SYNC_FAILED_MSG + (reason ? ' (' + reason + ')' : ''))
      }
    } finally {
      setSaving(false)
    }
  }

  const isEmpty = !profile || (!profile.handle && !profile.display_name)
  const pro = isProActive(profile)

  return (
    <section className="space-y-5">
      <h1 className="page-title">{isEmpty ? 'Set up your player profile' : 'Player profile'}</h1>
      {/* Identity card matching the Player Stats header: circular avatar, name with the action pill beside it */}
      <div className="card" data-testid="profile-identity-card">
        <div className="flex items-center gap-4">
          {avatar ? (
            <img src={avatar} alt="" className="h-16 w-16 shrink-0 rounded-full border-2 border-line object-cover shadow-sm" />
          ) : (
            <span aria-hidden className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border-2 border-line bg-[#6e0d25] text-xl font-black text-white shadow-sm">
              {((displayName || handle || 'You').replace(/^@/, '').trim()[0] ?? 'Y').toUpperCase()}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 truncate text-xl font-bold tracking-tight text-fg">{displayName || (handle ? '@' + handle : 'You')}</p>
              <Link
                to="/players"
                data-testid="profile-player-stats-link"
                className="inline-flex min-h-9 shrink-0 items-center rounded-full border border-line bg-surface px-3.5 text-sm font-bold text-fg shadow-sm transition-colors hover:bg-surface-2"
              >
                Match Log
              </Link>
            </div>
            <p className="mt-0.5 truncate text-sm text-muted">
              {[handle ? '@' + handle : null, position || null, jersey ? '#' + jersey : null].filter(Boolean).join(' · ') || 'Player profile'}
            </p>
            <p className="truncate text-xs text-muted">View Match Log &amp; Career Stats</p>
          </div>
        </div>
      </div>
      {isEmpty && <p className="text-sm text-muted">Pick a handle so team owners can invite you. You can change everything later.</p>}
      <form onSubmit={(e) => void save(e)} className="card space-y-4">
        <AvatarPicker value={avatar} onChange={edit(setAvatar)} />
        <label className="block text-sm font-semibold">Handle
          <input className="input" placeholder="e.g. fadeaway_g" value={handle} onChange={(e) => edit(setHandle)(e.target.value)} autoCapitalize="none" />
        </label>
        <label className="block text-sm font-semibold">Display name
          <input className="input" value={displayName} onChange={(e) => edit(setDisplayName)(e.target.value)} />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-sm font-semibold">Position
            <CustomSelect
              value={position}
              onChange={(v) => edit(setPosition)(v as Position | '')}
              options={[{ value: '', label: '–' }, ...POSITIONS.map((p) => ({ value: p, label: p }))]}
            />
          </label>
          <label className="block text-sm font-semibold">Jersey #
            <input className="input" type="number" min={0} max={99} inputMode="numeric" value={jersey} onChange={(e) => edit(setJersey)(e.target.value)} />
          </label>
        </div>
        <HeightInputs valueCm={heightCm} onChange={edit(setHeightCm)} idPrefix="profile-height" />
        <button className="btn w-full" type="submit" disabled={saving || !uid}>{saving ? 'Saving…' : 'Save profile'}</button>
        {msg && <p role="status" className="text-sm">{msg}</p>}
      </form>

      {pro ? (
        <div className="card flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-bold text-ok">Plan: {subscriptionLabel(profile?.subscription_status)}</p>
            <p className="text-xs text-muted">Unlimited pickup & team games and full history unlocked.</p>
          </div>
        </div>
      ) : (
        <UpgradeCard
          title={'Plan: ' + subscriptionLabel(profile?.subscription_status)}
          description="Free tier includes 2 test games. Upgrade to Pro (₦2,000/month via Paystack) for unlimited games and full history."
        />
      )}

      <LiveAlertsOptIn />

      <FeedbackForm />

      {configured && (
        <div className="card flex items-center justify-between gap-3">
          <span className="text-sm font-semibold">{user ? user.email : 'Not signed in'}</span>
          {user
            ? <button className="btn-ghost text-sm" type="button" onClick={() => void signOut()}>Sign out</button>
            : <Link to="/auth" className="btn-ghost text-sm">Sign in</Link>}
        </div>
      )}
    </section>
  )
}
