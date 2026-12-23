import { useState, type FormEvent } from 'react'
import { getLocalUserId, nowIso, saveProfileLocal } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { normalizeHandle, validateHandle } from '../lib/invites'
import type { Position } from '../lib/types'
import { HeightInputs } from './HeightInputs'
import { AvatarPicker } from './AvatarPicker'
import { isValidHeightCm } from '../lib/height'
import { BrandLockup } from './BrandMark'

const STORAGE_KEY = 'goodstat-onboarded'
const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C']

export function OnboardingFlow() {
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

  function finish() {
    setDone(true)
    try { localStorage.setItem(STORAGE_KEY, '1') } catch { /* ignore */ }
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
    await saveProfileLocal({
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
    setStep(3)
  }

  if (done) return null

  return (
    <div className="card border-fg/20 space-y-3" data-testid="onboarding-flow">
      <div className="flex items-center justify-between">
        <span className="text-xs font-black uppercase tracking-wide text-muted">
          Quick setup · Step {step} of 3
        </span>
        <button type="button" className="min-h-11 px-2 text-xs font-bold text-muted underline" onClick={finish}>
          Skip
        </button>
      </div>

      {step === 1 && (
        <div className="space-y-2.5">
          <BrandLockup variant="stacked" className="mx-auto h-24 w-auto" />
          <h2 className="text-lg font-black">Log your pickup game in 3 taps</h2>
          <p className="text-sm text-muted">
            Works offline. No sign-up needed to start.
          </p>
          <ol className="list-decimal space-y-1 pl-5 text-sm font-semibold">
            <li>Tap <b>Start game</b></li>
            <li>Quick-add the players on court</li>
            <li>Pick a player and tap <b>+2</b></li>
          </ol>
          <button type="button" className="btn min-h-11 w-full text-sm" onClick={() => setStep(2)}>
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
          <select
            className="input"
            aria-label="Onboarding position"
            value={position}
            onChange={(e) => setPosition(e.target.value as Position | '')}
          >
            <option value="">Position (optional)</option>
            {POSITIONS.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <HeightInputs valueCm={heightCm} onChange={setHeightCm} idPrefix="onboarding-height" />
          {err && <p role="alert" className="text-xs text-live">{err}</p>}
          <button type="submit" className="btn min-h-11 w-full text-sm">
            Save & continue
          </button>
        </form>
      )}

      {step === 3 && (
        <div className="space-y-2.5">
          <h2 className="text-base font-black">You’re ready for tip-off</h2>
          <p className="text-sm text-muted">
            Tap Start game below. Stats save on this phone, even with no data.
          </p>
          <button type="button" className="btn min-h-11 w-full text-sm" onClick={finish}>
            Start logging
          </button>
        </div>
      )}
    </div>
  )
}
