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
  const [loaded, setLoaded] = useState<string | null>(null)

  if (profile && loaded !== profile.id) {
    setLoaded(profile.id)
    setHandle(profile.handle ?? '')
    setDisplayName(profile.display_name ?? '')
    setPosition(profile.position ?? '')
    setJersey(profile.jersey_number?.toString() ?? '')
    setHeightCm(profile.height_cm ?? null)
    setAvatar(profile.avatar_url ?? null)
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
    setMsg(user ? 'Profile saved on this device and queued for sync.' : 'Profile saved on this device.')
  }

  const isEmpty = !profile || (!profile.handle && !profile.display_name)
  const pro = isProActive(profile)

  return (
    <section className="space-y-5">
      <h1 className="text-2xl font-black">{isEmpty ? 'Set up your player profile' : 'Player profile'}</h1>
      {isEmpty && <p className="text-sm text-muted">Pick a handle so team owners can invite you. You can change everything later.</p>}
      <form onSubmit={(e) => void save(e)} className="card space-y-3">
        <AvatarPicker value={avatar} onChange={setAvatar} />
        <label className="block text-sm font-semibold">Handle
          <input className="input" placeholder="e.g. fadeaway_g" value={handle} onChange={(e) => setHandle(e.target.value)} autoCapitalize="none" />
        </label>
        <label className="block text-sm font-semibold">Display name
          <input className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-sm font-semibold">Position
            <select className="input" value={position} onChange={(e) => setPosition(e.target.value as Position | '')}>
              <option value="">–</option>
              {POSITIONS.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label className="block text-sm font-semibold">Jersey #
            <input className="input" type="number" min={0} max={99} inputMode="numeric" value={jersey} onChange={(e) => setJersey(e.target.value)} />
          </label>
        </div>
        <HeightInputs valueCm={heightCm} onChange={setHeightCm} idPrefix="profile-height" />
        <button className="btn w-full" type="submit">Save profile</button>
        {msg && <p role="status" className="text-sm">{msg}</p>}
      </form>

      {pro ? (
        <div className="card flex items-center justify-between">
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

      <FeedbackForm />

      {configured && (
        <div className="card flex items-center justify-between">
          <span className="text-sm font-semibold">{user ? user.email : 'Not signed in'}</span>
          {user
            ? <button className="btn-ghost text-sm" type="button" onClick={() => void signOut()}>Sign out</button>
            : <Link to="/auth" className="btn-ghost text-sm">Sign in</Link>}
        </div>
      )}
    </section>
  )
}
