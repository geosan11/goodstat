import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { db, getLocalUserId, nowIso, saveProfileLocal } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { BrandLockup } from '../components/BrandMark'
import { HeightInputs } from '../components/HeightInputs'
import { CustomSelect } from '../components/CustomSelect'
import { LAGOS_COURTS, searchLagosCourts } from '../data/lagosCourts'
import { normalizeHandle, validateHandle } from '../lib/invites'
import { HANDLE_TAKEN_MSG, isHandleTaken } from '../lib/handleUniqueness'
import { isValidHeightCm } from '../lib/height'
import type { Position } from '../lib/types'
import {
  NIGERIAN_STATES,
  ONBOARDING_DONE_KEY,
  ONBOARDING_GOALS,
  ONBOARDING_ROLES,
  SKILL_LEVELS,
  type OnboardingRole,
  type SkillLevel,
} from '../lib/onboarding'

const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C']
const STEPS = ['Role', 'Profile', 'Court', 'Game', 'Finish'] as const

export function OnboardingPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [step, setStep] = useState(1)
  const [role, setRole] = useState<OnboardingRole | ''>('')
  const [fullName, setFullName] = useState('')
  const [username, setUsername] = useState('')
  const [position, setPosition] = useState<Position | ''>('')
  const [heightCm, setHeightCm] = useState<number | null>(null)
  const [weightKg, setWeightKg] = useState('')
  const [jersey, setJersey] = useState('')
  const [stateName, setStateName] = useState('Lagos')
  const [city, setCity] = useState('')
  const [courtQuery, setCourtQuery] = useState('')
  const [homeCourt, setHomeCourt] = useState('')
  const [skill, setSkill] = useState<SkillLevel | ''>('')
  const [goals, setGoals] = useState<string[]>([])
  const [notifications, setNotifications] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const courts = useMemo(() => {
    const inState = LAGOS_COURTS.filter((c) => c.state.toLowerCase() === stateName.toLowerCase())
    const q = courtQuery.trim()
    return (q ? searchLagosCourts(q, inState) : inState).slice(0, 6)
  }, [stateName, courtQuery])

  function toggleGoal(goal: string) {
    setGoals((prev) => (prev.includes(goal) ? prev.filter((g) => g !== goal) : [...prev, goal]))
  }

  function next() {
    setErr(null)
    if (step === 1 && !role) { setErr('Choose how you use goodStat.'); return }
    if (step === 2) {
      if (username && validateHandle(username)) { setErr(validateHandle(username)); return }
      if (!isValidHeightCm(heightCm)) { setErr('Height must be between 100 and 260 cm.'); return }
      if (weightKg && (!Number.isFinite(Number(weightKg)) || Number(weightKg) < 25 || Number(weightKg) > 250)) {
        setErr('Weight must be between 25 and 250 kg.')
        return
      }
    }
    setStep((s) => Math.min(5, s + 1))
  }

  async function finish() {
    setSaving(true)
    setErr(null)
    try {
      const uid = await getLocalUserId(user?.id ?? null)
      const existing = await db.profiles.get(uid)
      if (username && await isHandleTaken(username, uid)) {
        setErr(HANDLE_TAKEN_MSG)
        setSaving(false)
        return
      }
      const ts = nowIso()
      const weight = weightKg === '' ? null : Number(weightKg)
      await saveProfileLocal({
        ...(existing ?? {}),
        id: uid,
        handle: username ? normalizeHandle(username) : (existing?.handle ?? null),
        display_name: fullName.trim() || existing?.display_name || null,
        position: position || existing?.position || null,
        height_cm: heightCm ?? existing?.height_cm ?? null,
        jersey_number: jersey === '' ? (existing?.jersey_number ?? null) : Number(jersey),
        bio: existing?.bio ?? null,
        avatar_url: existing?.avatar_url ?? null,
        plan_tier: existing?.plan_tier ?? 'free',
        subscription_status: existing?.subscription_status ?? 'free',
        paystack_customer_code: existing?.paystack_customer_code ?? null,
        paystack_subscription_code: existing?.paystack_subscription_code ?? null,
        subscription_updated_at: existing?.subscription_updated_at ?? null,
        created_at: existing?.created_at ?? ts,
        updated_at: ts,
        role: role || null,
        weight_kg: weight != null && Number.isFinite(weight) ? weight : null,
        state: stateName || null,
        city: city.trim() || null,
        home_court: homeCourt.trim() || courtQuery.trim() || null,
        skill_level: skill || null,
        goals,
        notifications_enabled: notifications,
        onboarding_completed_at: ts,
      })
      try { localStorage.setItem(ONBOARDING_DONE_KEY, '1') } catch { /* ignore */ }
      if (notifications && typeof Notification !== 'undefined' && Notification.permission === 'default') {
        try { await Notification.requestPermission() } catch { /* permission prompt unavailable */ }
      }
      navigate('/', { replace: true })
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save onboarding.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="space-y-4 pb-4" data-testid="onboarding-page">
      <BrandLockup variant="horizontal" className="h-8 w-auto" />
      <div>
        <div className="flex items-center justify-between gap-3">
          <p className="text-[13px] font-semibold text-muted">{step} of 5</p>
          <p className="text-[13px] font-semibold text-muted">{STEPS[step - 1]}</p>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
          <div className="h-full rounded-full bg-brand-fill" style={{ width: (step / 5) * 100 + '%' }} />
        </div>
      </div>

      {step === 1 && (
        <div className="space-y-3">
          <h1 className="page-title">Who are you on court?</h1>
          <div className="space-y-2">
            {ONBOARDING_ROLES.map((item) => {
              const selected = role === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setRole(item.id)}
                  aria-pressed={selected}
                  className={'card flex min-h-14 w-full items-center justify-between text-left ' + (selected ? 'border-brand-fill bg-brand-soft' : '')}
                >
                  <span>
                    <span className="block text-[17px] font-extrabold text-fg">{item.label}</span>
                    <span className="block text-[13px] font-semibold text-muted">{item.detail}</span>
                  </span>
                  {selected && <span aria-hidden className="h-2.5 w-2.5 rounded-full bg-brand-fill" />}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-3">
          <h1 className="page-title">Your player profile</h1>
          <label className="block text-xs font-semibold text-muted">Full name
            <input className="input min-h-11" value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" />
          </label>
          <label className="block text-xs font-semibold text-muted">Username
            <input className="input min-h-11" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="lagos_buckets" autoCapitalize="none" />
          </label>
          <div>
            <span className="block text-xs font-semibold text-muted">Position</span>
            <div className="mt-1.5 grid grid-cols-5 gap-1.5">
              {POSITIONS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPosition(p)}
                  aria-pressed={position === p}
                  className={'min-h-11 rounded-xl text-xs font-extrabold ' + (position === p ? 'bg-brand-fill text-brand-ink' : 'border border-line bg-surface-2 text-fg')}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
          <HeightInputs valueCm={heightCm} onChange={setHeightCm} idPrefix="onboarding-page-height" />
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-muted">Weight (kg)
              <input className="input min-h-11" type="number" inputMode="decimal" min={25} max={250} value={weightKg} onChange={(e) => setWeightKg(e.target.value)} />
            </label>
            <label className="block text-xs font-semibold text-muted">Jersey #
              <input className="input min-h-11" type="number" inputMode="numeric" min={0} max={99} value={jersey} onChange={(e) => setJersey(e.target.value)} />
            </label>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="space-y-3">
          <h1 className="page-title">Where do you play?</h1>
          <label className="block text-xs font-semibold text-muted">State
            <CustomSelect
              aria-label="State"
              value={stateName}
              onChange={(v) => { setStateName(v); setHomeCourt('') }}
              options={NIGERIAN_STATES.map((s) => ({ value: s, label: s }))}
            />
          </label>
          <label className="block text-xs font-semibold text-muted">City / Area
            <input className="input min-h-11" value={city} onChange={(e) => setCity(e.target.value)} placeholder="Yaba" />
          </label>
          <label className="block text-xs font-semibold text-muted">Home court
            <input
              className="input min-h-11"
              value={courtQuery}
              onChange={(e) => { setCourtQuery(e.target.value); setHomeCourt(e.target.value) }}
              placeholder="Search or type a court"
            />
          </label>
          {courts.length > 0 && (
            <ul className="space-y-1.5">
              {courts.map((c) => (
                <li key={c.slug}>
                  <button
                    type="button"
                    className={'flex min-h-11 w-full items-center rounded-xl border px-3 text-left text-sm font-semibold ' + (homeCourt === c.name ? 'border-brand-fill bg-brand-soft' : 'border-line bg-surface')}
                    onClick={() => { setHomeCourt(c.name); setCourtQuery(c.name); if (!city) setCity(c.area) }}
                  >
                    {c.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {step === 4 && (
        <div className="space-y-3">
          <h1 className="page-title">How do you play?</h1>
          <div>
            <span className="block text-xs font-semibold text-muted">Skill level</span>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              {SKILL_LEVELS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={skill === s.id}
                  onClick={() => setSkill(s.id)}
                  className={'min-h-11 rounded-xl text-sm font-extrabold ' + (skill === s.id ? 'bg-brand-fill text-brand-ink' : 'border border-line bg-surface text-fg')}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className="block text-xs font-semibold text-muted">Goals</span>
            <div className="mt-1.5 space-y-2">
              {ONBOARDING_GOALS.map((g) => {
                const on = goals.includes(g)
                return (
                  <button
                    key={g}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleGoal(g)}
                    className={'flex min-h-11 w-full items-center rounded-xl border px-3 text-left text-sm font-semibold ' + (on ? 'border-brand-fill bg-brand-soft' : 'border-line bg-surface')}
                  >
                    {g}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {step === 5 && (
        <div className="space-y-3">
          <h1 className="page-title">You’re set</h1>
          <div className="card space-y-1" data-testid="onboarding-summary">
            <p className="text-[17px] font-extrabold text-fg">{fullName.trim() || (username ? '@' + normalizeHandle(username) : 'Your card')}</p>
            <p className="text-[13px] font-semibold text-muted">
              {[role ? ONBOARDING_ROLES.find((r) => r.id === role)?.label : null, position || null, jersey ? '#' + jersey : null].filter(Boolean).join(' · ') || 'Profile saved on this device'}
            </p>
            <p className="text-[13px] font-semibold text-muted">
              {[homeCourt || courtQuery || null, city || null, stateName].filter(Boolean).join(' · ')}
            </p>
          </div>
          <label className="card flex min-h-14 items-center justify-between gap-3">
            <span>
              <span className="block text-sm font-bold text-fg">Notifications</span>
              <span className="block text-[13px] font-semibold text-muted">Court and competition updates</span>
            </span>
            <input
              type="checkbox"
              className="h-6 w-6 accent-[var(--brand-fill)]"
              checked={notifications}
              onChange={(e) => setNotifications(e.target.checked)}
              aria-label="Enable notifications"
            />
          </label>
        </div>
      )}

      {err && <p role="alert" className="text-xs font-semibold text-danger">{err}</p>}

      <div className="flex gap-2 pt-1">
        {step > 1 && (
          <button type="button" className="btn-ghost min-h-12 flex-1" onClick={() => { setErr(null); setStep((s) => s - 1) }}>
            Back
          </button>
        )}
        {step < 5 ? (
          <button type="button" className="btn-brand min-h-12 flex-1" onClick={next}>Continue</button>
        ) : (
          <button type="button" className="btn-brand min-h-12 flex-1" disabled={saving} onClick={() => void finish()}>
            {saving ? 'Saving…' : 'Enter goodStat'}
          </button>
        )}
      </div>
    </section>
  )
}
