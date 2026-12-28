import { useState, type FormEvent } from 'react'
import { db, getLocalUserId, nowIso, saveProfileLocal } from '../db/dexie'
import { syncNow } from '../lib/sync'
import { useAuth } from '../auth/AuthProvider'
import { normalizeHandle, validateHandle } from '../lib/invites'
import type { Position } from '../lib/types'
import { HeightInputs } from './HeightInputs'
import { AvatarPicker } from './AvatarPicker'
import { isValidHeightCm } from '../lib/height'
import { CustomSelect } from './CustomSelect'

const STORAGE_KEY = 'goodstat-onboarded'
const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C']

export function OnboardingFlow({ onComplete }: { onComplete?: () => void } = {}) {
  const { user } = useAuth()
  const [done, setDone] = useState(() => {
    try { return localStorage.getItem(STORAGE_KEY) === '1' } catch { return false }
  })
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [handle, setHandle] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [position, setPosition] = useState<Position | ''>('')
  const [err, setErr] = useState<string | null>(null)
  const [heightCm, setHeightCm] = useState<number | null>(null)
  const [avatar, setAvatar] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [syncNote, setSyncNote] = useState<string | null>(null)

  function finish() {
    setDone(true)
    try { localStorage.setItem(STORAGE_KEY, '1') } catch { /* ignore */ }
    onComplete?.()
  }

  async function saveQuickProfile(e: FormEvent) {
    e.preventDefault()
    if (handle) {
      const hErr = validateHandle(handle)
      if (hErr) { setErr(hErr); return }
    }
    if (!isValidHeightCm(heightCm)) { setErr('Height must be between 100 and 260 cm.'); return }
    setErr(null)
    const uid = await getLocalUserId(user?.id ?? null)
    const ts = nowIso()
    const existing = await db.profiles.get(uid)
    await saveProfileLocal({
      ...(existing ?? {}),
      id: uid,
      handle: handle ? normalizeHandle(handle) : null,
      display_name: displayName.trim() || null,
      position: position || null,
      jersey_number: null,
      height_cm: heightCm,
      bio: null,
      avatar_url: avatar,
      plan_tier: 'free',
      subscription_status: 'free',
      paystack_customer_code: null,
      paystack_subscription_code: null,
      subscription_updated_at: null,
      created_at: ts,
      updated_at: ts,
    })
    if (user) {
      setSaving(true)
      try {
        const res = await syncNow(undefined, { userId: user.id })
        const left = await db.sync_queue.where('table').equals('profiles').filter((q) => q.record_id === uid).count()
        setSyncNote(res && res.push.failed === 0 && left === 0
          ? 'Profile saved and synced.'
          : 'Saved on this device — cloud sync failed. Tap the cloud icon to retry.')
      } catch {
        // Pull-stage errors are rethrown after the push; judge by whether the profile was drained.
        const left = await db.sync_queue.where('table').equals('profiles').filter((q) => q.record_id === uid).count()
        setSyncNote(left === 0 && (await db.profiles.get(uid))?._dirty === 0
          ? 'Profile saved and synced.'
          : 'Saved on this device — cloud sync failed. Tap the cloud icon to retry.')
      } finally {
        setSaving(false)
      }
    }
    setStep(3)
  }

  if (done) return null

  return (
    <div className="card space-y-3" data-testid="onboarding-flow">
      <div className="flex items-center justify-between">
        <span className="overline">
          Quick setup · Step {step} of 3
        </span>
        <button type="button" className="link-quiet inline-flex min-h-11 min-w-11 items-center justify-center px-3 text-sm text-fg" onClick={finish}>
          Skip
        </button>
      </div>

      {step === 1 && (
        <div className="space-y-2.5">
          <h2 className="text-xl font-black">Log your pickup game in 3 taps</h2>
          <p className="text-sm text-muted">
            Works offline. No sign-up needed to start.
          </p>
          <ol className="list-decimal space-y-1 pl-5 text-sm font-semibold">
            <li>Tap <b>Start game</b></li>
            <li>Quick-add the players on court</li>
            <li>Pick a player and tap <b>+2</b></li>
          </ol>
          <button type="button" className="btn-brand min-h-12 w-full text-sm" onClick={() => setStep(2)}>
            Set up my player card
          </button>
        </div>
      )}

      {step === 2 && (
        <form onSubmit={(e) => void saveQuickProfile(e)} className="space-y-2.5">
          <h2 className="text-base font-black">Your player card (optional)</h2>
          <AvatarPicker value={avatar} onChange={setAvatar} compact />
          <p className="text-xs text-muted">Skip this if you just want to log.</p>
          <input
            className="input"
            placeholder="Handle (e.g. lagos_buckets)"
            aria-label="Onboarding handle"
            value={handle}
            onChange={(e) => setHandle(e.target.value)}
            autoCapitalize="none"
          />
          <input
            className="input"
            placeholder="Display name"
            aria-label="Onboarding display name"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
          <CustomSelect
            aria-label="Onboarding position"
            value={position}
            onChange={(v) => setPosition(v as Position | '')}
            options={[{ value: '', label: 'Position (optional)' }, ...POSITIONS.map((p) => ({ value: p, label: p }))]}
          />
          <HeightInputs valueCm={heightCm} onChange={setHeightCm} idPrefix="onboarding-height" />
          {err && <p role="alert" className="text-xs text-danger">{err}</p>}
          <button type="submit" className="btn min-h-11 w-full text-sm" disabled={saving}>
            {saving ? 'Saving…' : 'Save & continue'}
          </button>
        </form>
      )}

      {step === 3 && (
        <div className="space-y-2.5">
          <h2 className="text-base font-black">You’re ready for tip-off</h2>
          <p className="text-sm text-muted">
            Tap Start game below. Stats save on this phone, even with no data.
          </p>
          {syncNote && <p role="status" className="text-xs text-muted">{syncNote}</p>}
          <button type="button" className="btn min-h-11 w-full text-sm" onClick={finish}>
            Start logging
          </button>
        </div>
      )}
    </div>
  )
}
