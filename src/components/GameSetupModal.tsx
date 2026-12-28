import { SheetModal } from './SheetModal'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/dexie'
import {
  DEFAULT_PERIOD_FORMAT, DEFAULT_TARGET_SCORE, MAX_TARGET_SCORE, TARGET_PRESETS,
  formatPeriodBadge, periodCount,
} from '../lib/periods'
import {
  DEFAULT_PERIOD_MINUTES, MAX_PERIOD_MINUTES, MIN_PERIOD_MINUTES, PERIOD_MINUTE_PRESETS,
} from '../lib/clock'
import { STARTERS_PER_SIDE } from '../lib/roster'
import {
  SIDE_SIZES, courtLayoutLabel, defaultCourtLayoutFor, formatLabel, validateSideRoster,
  type CourtLayout, type SideSize,
} from '../lib/scrimmage'
import type { PeriodFormat, PeriodMode, Side } from '../lib/types'
import { PlayerAvatar, useProfileAvatars } from './PlayerAvatar'
import { BackButton } from './BackButton'
import { GAME_POSITIONS } from '../lib/gamePosition'
import { CustomSelect } from './CustomSelect'
import { CourtLocationPicker, emptyCompetitionDraft, type CompetitionLocationDraft } from './CourtLocationPicker'

export interface SetupPlayer {
  name: string
  /** Set for the signed-in account so the game player links to their profile. */
  user_id: string | null
  side: Side
  /** Game-day position 1–5 (stored in game_players.jersey_number). */
  position?: number | null
}

export interface GameSetupResult {
  target_score: number
  period_format: PeriodFormat
  period_mode: PeriodMode
  period_duration_seconds: number
  home_label: string
  away_label: string
  players: SetupPlayer[]
  competition?: CompetitionLocationDraft
  /** Players per side (1v1..5v5). Default 5. */
  side_size?: SideSize
  court_layout?: CourtLayout
}

const SIDE_PRESETS: [string, string][] = [['Team A', 'Team B'], ['White', 'Black'], ['Home', 'Away']]

const pill = (active: boolean) =>
  'min-h-11 rounded-xl border px-3 py-2.5 text-sm font-bold ' + (active ? 'border-fg bg-fg text-bg' : 'border-line bg-surface')

interface DraftPlayer { key: string; name: string; user_id: string | null; included: boolean; side: Side; isMe: boolean; position: number | null }

export function GameSetupModal({
  open, teamId, teamName, signedInUserId, accountName, onCancel, onCreate,
}: {
  open: boolean
  teamId: string | null
  teamName: string | null
  /** Auth user id when signed in; null for guests. */
  signedInUserId: string | null
  accountName: string | null
  onCancel: () => void
  onCreate: (result: GameSetupResult) => Promise<void>
}) {
  const [step, setStep] = useState<1 | 2>(1)
  const [periodFormat, setPeriodFormat] = useState<PeriodFormat>(DEFAULT_PERIOD_FORMAT)
  const [periodMode, setPeriodMode] = useState<PeriodMode>('points')
  const [targetChoice, setTargetChoice] = useState<string>(String(DEFAULT_TARGET_SCORE))
  const [customTarget, setCustomTarget] = useState('')
  const [minutesChoice, setMinutesChoice] = useState<string>(String(DEFAULT_PERIOD_MINUTES))
  const [customMinutes, setCustomMinutes] = useState('')
  const [players, setPlayers] = useState<DraftPlayer[]>([])
  const [newName, setNewName] = useState('')
  const [homeLabel, setHomeLabel] = useState('Team A')
  const [awayLabel, setAwayLabel] = useState('Team B')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [showCompetition, setShowCompetition] = useState(false)
  const [competition, setCompetition] = useState<CompetitionLocationDraft>(() => emptyCompetitionDraft())
  const [sideSize, setSideSize] = useState<SideSize>(5)
  const [courtLayout, setCourtLayout] = useState<CourtLayout>('full')
  const courtTouched = useRef(false)
  const seeded = useRef(false)
  const avatars = useProfileAvatars()

  // Suggestions: saved team roster members + recent players on this device.
  const suggestions = useLiveQuery(async () => {
    const out: { name: string; user_id: string | null }[] = []
    if (teamId) {
      const members = await db.team_members.where('team_id').equals(teamId).toArray()
      for (const m of members) {
        const p = await db.profiles.get(m.user_id)
        const name = p?.display_name?.trim() || p?.handle?.trim()
        if (name) out.push({ name, user_id: m.user_id })
      }
    }
    const recent = (await db.game_players.toArray()).sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 200)
    for (const gp of recent) {
      const name = gp.guest_name?.trim()
      if (name) out.push({ name, user_id: gp.user_id ?? null })
    }
    return out
  }, [teamId, open], [])

  // Reset each time the modal opens; pre-include the signed-in account.
  useEffect(() => {
    if (!open) { seeded.current = false; return }
    setStep(1)
    setErr(null)
    setNewName('')
    setHomeLabel('Team A')
    setAwayLabel('Team B')
    setShowCompetition(false)
    setCompetition(emptyCompetitionDraft())
    setSideSize(5)
    setCourtLayout('full')
    courtTouched.current = false
    if (!seeded.current) {
      seeded.current = true
      const me = accountName?.trim()
      setPlayers(signedInUserId && me
        ? [{ key: 'me', name: me, user_id: signedInUserId, included: true, side: 'home', isMe: true, position: null }]
        : [])
    }
  }, [open, signedInUserId, accountName])

  const timeMode = periodMode === 'time'
  const periodWord = periodFormat === 'halves' ? 'half' : 'quarter'
  const targetScore = targetChoice === 'custom' ? Math.round(Number(customTarget)) : Number(targetChoice)
  const targetValid = (targetChoice !== 'custom' || /^\d+$/.test(customTarget.trim()))
    && Number.isFinite(targetScore) && targetScore > 0 && targetScore <= MAX_TARGET_SCORE
  const minutes = minutesChoice === 'custom' ? Number(customMinutes) : Number(minutesChoice)
  const minutesValid = Number.isInteger(minutes) && minutes >= MIN_PERIOD_MINUTES && minutes <= MAX_PERIOD_MINUTES

  const included = players.filter((p) => p.included)
  const chips = useMemo(() => {
    const seen = new Set(players.map((p) => p.name.toLowerCase()))
    const out: { name: string; user_id: string | null }[] = []
    for (const s of suggestions) {
      const k = s.name.toLowerCase()
      if (seen.has(k)) continue
      seen.add(k)
      out.push(s)
      if (out.length >= 12) break
    }
    return out
  }, [suggestions, players])

  if (!open) return null

  function addName(raw: string, user_id: string | null = null) {
    const name = raw.trim().slice(0, 40)
    if (!name) return
    setPlayers((prev) => {
      const existing = prev.find((p) => p.name.toLowerCase() === name.toLowerCase())
      if (existing) return prev.map((p) => (p === existing ? { ...p, included: true } : p))
      return [...prev, { key: 'p' + Date.now() + Math.random(), name, user_id, included: true, side: 'home', isMe: false, position: null }]
    })
  }

  function toggle(key: string) {
    setPlayers((prev) => prev.map((p) => (p.key === key ? { ...p, included: !p.included } : p)))
  }

  function goNext() {
    if (!targetValid) { setErr('Enter a whole-number target score between 1 and ' + MAX_TARGET_SCORE + '.'); return }
    if (timeMode && !minutesValid) { setErr('Enter a time per ' + periodWord + ' between ' + MIN_PERIOD_MINUTES + ' and ' + MAX_PERIOD_MINUTES + ' minutes.'); return }
    setErr(null)
    if (newName.trim()) { addName(newName); setNewName('') }
    // Pre-balance: alternate Side 1 / Side 2 in listed order.
    setPlayers((prev) => {
      let i = 0
      const pending = newName.trim() && !prev.some((p) => p.name.toLowerCase() === newName.trim().toLowerCase())
        ? [...prev, { key: 'p' + Date.now(), name: newName.trim().slice(0, 40), user_id: null, included: true, side: 'home' as Side, isMe: false, position: null }]
        : prev
      return pending.map((p) => (p.included ? { ...p, side: i++ % 2 === 0 ? 'home' : 'away' } : p))
    })
    setStep(2)
  }

  function chooseSideSize(n: SideSize) {
    setSideSize(n)
    if (!courtTouched.current) setCourtLayout(defaultCourtLayoutFor(n))
    setErr(null)
  }

  const rosterError = validateSideRoster(included, sideSize)

  async function create() {
    if (busy) return
    if (rosterError) { setErr(rosterError); return }
    setBusy(true)
    try {
      await onCreate({
        target_score: targetScore,
        period_format: periodFormat,
        period_mode: periodMode,
        period_duration_seconds: (minutesValid ? minutes : DEFAULT_PERIOD_MINUTES) * 60,
        home_label: homeLabel.trim() || 'Home',
        away_label: awayLabel.trim() || 'Away',
        players: included.map((p) => ({ name: p.name, user_id: p.user_id, side: p.side, ...(p.position ? { position: p.position } : {}) })),
        side_size: sideSize,
        court_layout: courtLayout,
        ...(showCompetition && (competition.is_competition || competition.venue_lat != null || competition.scheduled_start_at || competition.venue_name.trim())
          ? { competition }
          : {}),
      })
    } finally {
      setBusy(false)
    }
  }

  const homeName = homeLabel.trim() || 'Side 1'
  const awayName = awayLabel.trim() || 'Side 2'
  const homeCount = included.filter((p) => p.side === 'home').length
  const awayCount = included.length - homeCount
  const activePreset = SIDE_PRESETS.find(([a, b]) => a === homeLabel && b === awayLabel)

  return (
    <SheetModal
      open={open}
      onClose={onCancel}
      ariaLabel={step === 1 ? 'Game setup: format and players' : 'Game setup: assign sides'}
      backdropTestId="game-setup-backdrop"
      backdropLabel="Close game setup"
      testId="game-setup-modal"
      dataStep={step}
      containerClassName="flex items-end justify-center sm:items-center"
      panelClassName="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-line bg-bg card sm:rounded-3xl"
    >
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0 flex-1">
            <p className="eyebrow">Step {step} of 2{teamName ? ' · ' + teamName : ''}</p>
            <h2 className="mt-1 truncate text-xl font-bold tracking-tight">{step === 1 ? 'Game format & players' : 'Assign sides'}</h2>
          </div>
          <button type="button" aria-label="Close game setup" onClick={onCancel}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line text-lg font-black">×</button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {step === 1 ? (
            <>
              <div role="radiogroup" aria-label="Side format" className="space-y-2" data-testid="setup-side-format">
                <span className="block text-xs font-bold text-muted">Side format</span>
                <div className="grid grid-cols-5 gap-2">
                  {SIDE_SIZES.map((n) => (
                    <button key={n} type="button" role="radio" aria-checked={sideSize === n} onClick={() => chooseSideSize(n)}
                      data-testid={'setup-format-' + n}
                      className={'h-8 min-h-8 rounded-full border px-2 text-xs font-bold ' + (sideSize === n ? 'border-fg bg-fg text-bg' : 'border-line bg-surface')}>
                      {formatLabel(n)}
                    </button>
                  ))}
                </div>
              </div>
              <div role="radiogroup" aria-label="Court size" className="space-y-2" data-testid="setup-court-layout">
                <span className="block text-xs font-bold text-muted">Court</span>
                <div className="grid grid-cols-2 gap-2">
                  {(['half', 'full'] as CourtLayout[]).map((c) => (
                    <button key={c} type="button" role="radio" aria-checked={courtLayout === c}
                      onClick={() => { courtTouched.current = true; setCourtLayout(c) }}
                      data-testid={'setup-court-' + c}
                      className={'h-8 min-h-8 rounded-full border px-3 text-xs font-bold ' + (courtLayout === c ? 'border-fg bg-fg text-bg' : 'border-line bg-surface')}>
                      {courtLayoutLabel(c)}
                    </button>
                  ))}
                </div>
              </div>
              <div role="radiogroup" aria-label="Periods" className="space-y-2">
                <span className="block text-xs font-bold text-muted">Periods</span>
                <div className="grid grid-cols-2 gap-2.5">
                  {(['quarters', 'halves'] as PeriodFormat[]).map((f) => (
                    <button key={f} type="button" role="radio" aria-checked={periodFormat === f} onClick={() => setPeriodFormat(f)} className={pill(periodFormat === f)}>
                      {f === 'halves' ? 'Halves' : 'Quarters'}
                    </button>
                  ))}
                </div>
              </div>
              <div role="radiogroup" aria-label="Period mode" className="space-y-2">
                <span className="block text-xs font-bold text-muted">Periods advance by</span>
                <div className="grid grid-cols-2 gap-2.5">
                  {([['points', 'By points'], ['time', 'By time']] as [PeriodMode, string][]).map(([m, label]) => (
                    <button key={m} type="button" role="radio" aria-checked={periodMode === m} onClick={() => setPeriodMode(m)} className={pill(periodMode === m)}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {timeMode && (
                <div role="radiogroup" aria-label={'Time per ' + periodWord} className="space-y-1" data-testid="period-duration-options">
                  <span className="block text-xs font-bold text-muted">Minutes per {periodWord}</span>
                  <div className="grid grid-cols-5 gap-2">
                    {PERIOD_MINUTE_PRESETS.map((m) => (
                      <button key={m} type="button" role="radio" aria-checked={minutesChoice === String(m)} onClick={() => setMinutesChoice(String(m))} className={pill(minutesChoice === String(m))}>{m}</button>
                    ))}
                    <button type="button" role="radio" aria-checked={minutesChoice === 'custom'} onClick={() => setMinutesChoice('custom')} className={pill(minutesChoice === 'custom')}>Custom</button>
                  </div>
                  {minutesChoice === 'custom' && (
                    <input className="input min-h-11" type="number" inputMode="numeric" min={MIN_PERIOD_MINUTES} max={MAX_PERIOD_MINUTES} step={1}
                      aria-label={'Custom minutes per ' + periodWord} placeholder={'Custom minutes (' + MIN_PERIOD_MINUTES + '–' + MAX_PERIOD_MINUTES + ')'}
                      value={customMinutes} onChange={(e) => setCustomMinutes(e.target.value)} />
                  )}
                </div>
              )}
              <div role="radiogroup" aria-label="Target score" className="space-y-2">
                <span className="block text-xs font-bold text-muted">{timeMode ? 'Target score (advisory)' : 'Play to'}</span>
                <div className="grid grid-cols-3 gap-2">
                  {TARGET_PRESETS.map((t) => (
                    <button key={t} type="button" role="radio" aria-checked={targetChoice === String(t)} onClick={() => setTargetChoice(String(t))} className={pill(targetChoice === String(t))}>{t}</button>
                  ))}
                  <button type="button" role="radio" aria-checked={targetChoice === 'custom'} onClick={() => setTargetChoice('custom')} className={pill(targetChoice === 'custom')}>Custom</button>
                </div>
                {targetChoice === 'custom' && (
                  <input className="input min-h-11" type="number" inputMode="numeric" min={1} max={MAX_TARGET_SCORE} step={1}
                    aria-label="Custom target score" placeholder={'Custom target, 1–' + MAX_TARGET_SCORE + ' (e.g. 120)'}
                    value={customTarget} onChange={(e) => setCustomTarget(e.target.value)} />
                )}
                <p className="text-[11px] text-muted" data-testid="setup-format-summary">
                  {periodFormat === 'halves' ? 'Halves' : 'Quarters'} · {timeMode
                    ? (minutesValid ? minutes + ' min each · clock only' : 'timed')
                    : targetValid
                      ? Array.from({ length: periodCount(periodFormat) }, (_, i) => formatPeriodBadge(i + 1, targetScore, periodFormat)).join(' · ')
                      : 'To …'}
                  {!timeMode && targetValid ? ' · To ' + targetScore : ''}
                </p>
              </div>

              <div className="space-y-2" data-testid="setup-competition-section">
                <button
                  type="button"
                  aria-expanded={showCompetition}
                  onClick={() => setShowCompetition((v) => !v)}
                  className="flex min-h-10 w-full items-center justify-between rounded-xl border border-line bg-surface px-3.5 py-2 text-left text-xs font-bold text-fg"
                >
                  <span>📍 Competition &amp; Court Location {competition.is_competition ? '· On' : '(optional)'}</span>
                  <span className="text-muted">{showCompetition ? 'Hide' : '+ Add'}</span>
                </button>
                {showCompetition && (
                  <CourtLocationPicker value={competition} onChange={setCompetition} />
                )}
              </div>

              <div className="space-y-3" data-testid="setup-players">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs font-bold text-muted">Players</span>
                  <span className="text-[11px] font-bold text-muted">{included.length} selected · optional</span>
                </div>
                {signedInUserId && players.some((p) => p.isMe) && (
                  <p className="text-[11px] text-muted">You&apos;re added from your account. No need to type your name.</p>
                )}
                {players.length > 0 && (
                  <ul className="flex flex-wrap gap-1.5" aria-label="Selected players">
                    {players.map((p) => (
                      <li key={p.key}>
                        <button type="button" aria-pressed={p.included} onClick={() => toggle(p.key)}
                          className={'inline-flex min-h-10 items-center gap-2 rounded-full border py-1.5 pl-1.5 pr-3.5 text-xs font-bold ' + (p.included ? 'border-fg bg-fg text-bg' : 'border-line bg-surface text-muted line-through')}>
                          <PlayerAvatar name={p.name} avatarUrl={avatars.forName(p.name, p.user_id)} size="xs" />
                          <span>{p.included ? '✓ ' : ''}{p.name}{p.isMe ? ' (you)' : ''}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {chips.length > 0 && (
                  <div className="space-y-2">
                    <span className="block text-[11px] font-bold text-muted">{teamId ? 'Team roster & recent players' : 'Recent players'}</span>
                    <div className="flex flex-wrap gap-1.5" data-testid="setup-suggestions">
                      {chips.map((c) => (
                        <button key={c.name} type="button" onClick={() => addName(c.name, c.user_id)}
                          className="inline-flex min-h-10 items-center gap-2 rounded-full border border-line bg-surface py-1.5 pl-1.5 pr-3.5 text-xs font-bold">
                          <PlayerAvatar name={c.name} avatarUrl={avatars.forName(c.name, c.user_id)} size="xs" />
                          <span>+ {c.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="flex gap-2.5">
                  <input className="input min-h-11 min-w-0 flex-1" placeholder="Add player name" aria-label="Add player name" value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addName(newName); setNewName('') } }} />
                  <button type="button" className="btn-ghost min-h-11 shrink-0 px-4 text-sm font-black" onClick={() => { addName(newName); setNewName('') }}>+ Add</button>
                </div>
              </div>
              {err && <p role="alert" className="text-xs text-danger">{err}</p>}
            </>
          ) : (
            <>
              <div className="space-y-1.5">
                <span className="block text-xs font-bold text-muted">Side names</span>
                <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Side name presets">
                  {SIDE_PRESETS.map(([a, b]) => (
                    <button key={a} type="button" aria-pressed={activePreset?.[0] === a}
                      onClick={() => { setHomeLabel(a); setAwayLabel(b) }} className={pill(activePreset?.[0] === a)}>
                      {a} / {b}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-xs font-bold text-muted">
                    Side 1 name
                    <input className="input min-h-11 text-sm font-normal" maxLength={30} aria-label="Side 1 name" value={homeLabel} onChange={(e) => setHomeLabel(e.target.value)} />
                  </label>
                  <label className="block text-xs font-bold text-muted">
                    Side 2 name
                    <input className="input min-h-11 text-sm font-normal" maxLength={30} aria-label="Side 2 name" value={awayLabel} onChange={(e) => setAwayLabel(e.target.value)} />
                  </label>
                </div>
              </div>

              <div className="flex items-center justify-center gap-2 text-xs font-black" data-testid="side-counts">
                <span className="rounded-full border border-fg bg-fg px-3 py-1 text-bg">{homeName} ({homeCount})</span>
                <span className="text-muted">·</span>
                <span className="rounded-full px-3 py-1 text-white" style={{ background: '#E63D3A' }}>{awayName} ({awayCount})</span>
              </div>

              {included.length === 0 ? (
                <p className="rounded-xl border border-line bg-surface px-3 py-3 text-center text-xs font-bold text-muted">
                  No players yet. You can add players on the court in Quick-Log.
                </p>
              ) : (
                <ul className="space-y-3" aria-label="Assign players to sides">
                  {included.map((p) => (
                    <li key={p.key} className="space-y-2.5 rounded-xl border border-line bg-surface px-4 py-3" data-testid="assign-row">
                      <span className="block break-words text-base font-bold leading-snug" data-testid="assign-name">{p.name}{p.isMe ? ' (you)' : ''}</span>
                      <div className="flex items-center justify-between gap-3">
                      <CustomSelect
                        variant="pill"
                        className="shrink-0"
                        aria-label={'Position today for ' + p.name}
                        value={p.position == null ? '' : String(p.position)}
                        onChange={(val) => { const v = val === '' ? null : Number(val); setPlayers((prev) => prev.map((x) => (x.key === p.key ? { ...x, position: v } : x))) }}
                        options={[{ value: '', label: 'Pos' }, ...GAME_POSITIONS.map((o) => ({ value: String(o.value), label: o.label }))]}
                      />
                      <div className="flex shrink-0 overflow-hidden rounded-full border border-line" role="group" aria-label={'Side for ' + p.name}>
                        <button type="button" aria-pressed={p.side === 'home'}
                          onClick={() => setPlayers((prev) => prev.map((x) => (x.key === p.key ? { ...x, side: 'home' } : x)))}
                          className={'min-h-10 max-w-[6rem] truncate px-3 text-xs font-black ' + (p.side === 'home' ? 'bg-fg text-bg' : 'text-muted')}>
                          {homeName}
                        </button>
                        <button type="button" aria-pressed={p.side === 'away'}
                          onClick={() => setPlayers((prev) => prev.map((x) => (x.key === p.key ? { ...x, side: 'away' } : x)))}
                          className={'min-h-10 max-w-[6rem] truncate px-3 text-xs font-black ' + (p.side === 'away' ? 'text-white' : 'text-muted')}
                          style={p.side === 'away' ? { background: '#E63D3A' } : undefined}>
                          {awayName}
                        </button>
                      </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-[11px] text-muted" data-testid="setup-starters-note">
                {formatLabel(sideSize)} · {courtLayoutLabel(courtLayout)} · The first {sideSize < 5 ? sideSize : STARTERS_PER_SIDE} on each side start on court; the rest go to the bench.
              </p>
              {rosterError && <p role="alert" className="text-xs font-bold text-danger" data-testid="setup-roster-error">{rosterError}</p>}
            </>
          )}
        </div>

        <div className="flex gap-3 border-t border-line px-5 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          {step === 1 ? (
            <>
              <button type="button" className="btn-ghost min-h-12 shrink-0 px-5 text-sm font-black" onClick={onCancel}>Cancel</button>
              <button type="button" className="btn min-h-12 flex-1 text-sm font-black" onClick={goNext}>Next: Assign sides</button>
            </>
          ) : (
            <>
              <BackButton onClick={() => setStep(1)} className="min-h-12 shrink-0 px-5 text-sm" />
              <button type="button" className="btn min-h-12 flex-1 text-sm font-black" disabled={busy || Boolean(rosterError)} onClick={() => void create()}>Open Quick-Log</button>
            </>
          )}
        </div>
    </SheetModal>
  )
}