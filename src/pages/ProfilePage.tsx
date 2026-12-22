import { useEffect, useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getLocalUserId, nowIso, saveProfileLocal } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { normalizeHandle, validateHandle } from '../lib/invites'
import { PLANS } from '../lib/plans'
import type { Position } from '../lib/types'
import { Link } from 'react-router-dom'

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
  const [height, setHeight] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<string | null>(null)

  if (profile && loaded !== profile.id) {
    setLoaded(profile.id)
    setHandle(profile.handle ?? '')
    setDisplayName(profile.display_name ?? '')
    setPosition(profile.position ?? '')
    setJersey(profile.jersey_number?.toString() ?? '')
    setHeight(profile.height_cm?.toString() ?? '')
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!uid) return
    const hErr = handle ? validateHandle(handle) : null
    if (hErr) { setMsg(hErr); return }
    const ts = nowIso()
    await saveProfileLocal({
      id: uid,
      handle: handle ? normalizeHandle(handle) : null,
      display_name: displayName.trim() || null,
      position: position || null,
      jersey_number: jersey === '' ? null : Number(jersey),
      height_cm: height === '' ? null : Number(height),
      bio: profile?.bio ?? null,
      avatar_url: profile?.avatar_url ?? null,
      plan_tier: profile?.plan_tier ?? 'free',
      created_at: profile?.created_at ?? ts,
      updated_at: ts,
    })
    setMsg(user ? 'Profile saved on this device and queued for sync.' : 'Profile saved on this device.')
  }

  const isEmpty = !profile || (!profile.handle && !profile.display_name)
  const plan = PLANS.find((p) => p.tier === (profile?.plan_tier ?? 'free'))

  return (
    <section className="space-y-5">
      <h1 className="text-2xl font-black">{isEmpty ? 'Set up your player profile' : 'Player profile'}</h1>
      {isEmpty && <p className="text-sm text-muted">Pick a handle so team owners can invite you. You can change everything later.</p>}
      <form onSubmit={save} className="card space-y-3">
        <label className="block text-sm font-semibold">Handle
          <input className="input" placeholder="e.g. fadeaway_g" value={handle} onChange={(e) => setHandle(e.target.value)} autoCapitalize="none" />
        </label>
        <label className="block text-sm font-semibold">Display name
          <input className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </label>
        <div className="grid grid-cols-3 gap-2">
          <label className="block text-sm font-semibold">Position
            <select className="input" value={position} onChange={(e) => setPosition(e.target.value as Position | '')}>
              <option value="">–</option>
              {POSITIONS.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label className="block text-sm font-semibold">Jersey #
            <input className="input" type="number" min={0} max={99} inputMode="numeric" value={jersey} onChange={(e) => setJersey(e.target.value)} />
          </label>
          <label className="block text-sm font-semibold">Height (cm)
            <input className="input" type="number" min={100} max={260} inputMode="numeric" value={height} onChange={(e) => setHeight(e.target.value)} />
          </label>
        </div>
        <button className="btn w-full" type="submit">Save profile</button>
        {msg && <p role="status" className="text-sm">{msg}</p>}
      </form>

      <div className="card flex items-center justify-between">
        <div>
          <p className="text-sm font-bold">Plan: {plan?.name}</p>
          <p className="text-xs text-muted">Pro is ₦{PLANS[1].priceNgnPerMonth.toLocaleString()}/month. Billing comes in a later phase.</p>
        </div>
        {configured && (user
          ? <button className="btn-ghost" onClick={() => void signOut()}>Sign out</button>
          : <Link to="/auth" className="btn-ghost">Sign in</Link>)}
      </div>
    </section>
  )
}
