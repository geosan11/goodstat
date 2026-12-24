import { useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { addRosterLocal, createGameLocal, db, getLocalUserId } from '../db/dexie'
import { buildRoster, parsePlayerNames, STARTERS_PER_SIDE } from '../lib/roster'
import { useAuth } from '../auth/AuthProvider'
import { canCreateGame, FREE_GAME_LIMIT, partitionGameHistory } from '../lib/plans'
import { trackEvent } from '../lib/analytics'
import { UpgradeCard } from '../components/UpgradeCard'
import { OnboardingFlow } from '../components/OnboardingFlow'
import { StoriesStrip } from '../components/StoriesStrip'
import { focusStartGame } from '../lib/startGame'
import {
  DEFAULT_PERIOD_FORMAT, DEFAULT_TARGET_SCORE, MAX_TARGET_SCORE, TARGET_PRESETS,
  formatPeriodBadge, periodCount,
} from '../lib/periods'
import {
  DEFAULT_PERIOD_MINUTES, MAX_PERIOD_MINUTES, MIN_PERIOD_MINUTES, PERIOD_MINUTE_PRESETS, clockPeriodLabel,
} from '../lib/clock'
import type { PeriodFormat, PeriodMode } from '../lib/types'

export function HomePage() {
  const { user, configured } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  useEffect(() => {
    const wantsStart = location.hash === '#start-game' || Boolean((location.state as { startGame?: boolean } | null)?.startGame)
    if (!wantsStart) return
    const id = window.setTimeout(() => {
      focusStartGame()
      if (location.state) navigate(location.pathname, { replace: true, state: null })
    }, 60)
    return () => window.clearTimeout(id)
  }, [location.hash, location.state, location.pathname, navigate])
  const [uid, setUid] = useState<string | null>(null)
  useEffect(() => { void getLocalUserId(user?.id ?? null).then(setUid) }, [user?.id])

  const profile = useLiveQuery(() => (uid ? db.profiles.get(uid) : undefined), [uid])
  const games = useLiveQuery(() => db.games.orderBy('played_at').reverse().toArray(), [], [])
  const teams = useLiveQuery(() => db.teams.toArray(), [], [])

  const [title, setTitle] = useState('')
  const [court, setCourt] = useState('')
  const [selectedTeamId, setSelectedTeamId] = useState('')
  const [targetChoice, setTargetChoice] = useState<string>(String(DEFAULT_TARGET_SCORE))
  const [customTarget, setCustomTarget] = useState('')
  const [periodFormat, setPeriodFormat] = useState<PeriodFormat>(DEFAULT_PERIOD_FORMAT)
  const [startLater, setStartLater] = useState(false)
  const [periodMode, setPeriodMode] = useState<PeriodMode>('points')
  const [minutesChoice, setMinutesChoice] = useState<string>(String(DEFAULT_PERIOD_MINUTES))
  const [customMinutes, setCustomMinutes] = useState('')
  const [formErr, setFormErr] = useState<string | null>(null)
  const [homeLabel, setHomeLabel] = useState('')
  const [awayLabel, setAwayLabel] = useState('')
  const [homeNames, setHomeNames] = useState('')
  const [awayNames, setAwayNames] = useState('')

  const targetScore = targetChoice === 'custom' ? Math.round(Number(customTarget)) : Number(targetChoice)
  const targetWhole = targetChoice !== 'custom' || /^\d+$/.test(customTarget.trim())
  const targetValid = targetWhole && Number.isFinite(targetScore) && targetScore > 0 && targetScore <= MAX_TARGET_SCORE
  const minutes = minutesChoice === 'custom' ? Number(customMinutes) : Number(minutesChoice)
  const minutesValid = Number.isInteger(minutes) && minutes >= MIN_PERIOD_MINUTES && minutes <= MAX_PERIOD_MINUTES
  const timeMode = periodMode === 'time'
  const periodWord = periodFormat === 'halves' ? 'half' : 'quarter'

  const allowedToCreate = canCreateGame(games.length, profile)
  const { visible, lockedCount } = partitionGameHistory(games, profile)
  const teamNameById = new Map(teams.map((t) => [t.id, t.name]))

  async function addGame(e: FormEvent) {
    e.preventDefault()
    if (!allowedToCreate) return
    if (!targetValid) { setFormErr('Enter a whole-number target score between 1 and ' + MAX_TARGET_SCORE + '.'); return }
    if (timeMode && !minutesValid) { setFormErr('Enter a time per ' + periodWord + ' between ' + MIN_PERIOD_MINUTES + ' and ' + MAX_PERIOD_MINUTES + ' minutes.'); return }
    setFormErr(null)
    const actor = await getLocalUserId(user?.id ?? null)
    const teamId = selectedTeamId || null
    const game = await createGameLocal({
      created_by: actor,
      team_id: teamId,
      title: title || (teamId ? (teamNameById.get(teamId) ?? 'Team game') : 'Pickup game'),
      court_name: court,
      status: startLater ? 'scheduled' : 'live',
      target_score: targetScore,
      period_format: periodFormat,
      period_mode: periodMode,
      period_duration_seconds: (minutesValid ? minutes : DEFAULT_PERIOD_MINUTES) * 60,
      home_label: homeLabel,
      away_label: awayLabel,
    })
    const roster = buildRoster(homeNames, awayNames)
    if (roster.length > 0) await addRosterLocal(game.id, roster)
    if (!startLater) void trackEvent('game_started', { game_id: game.id, is_team_game: Boolean(teamId) })
    setTitle('')
    setCourt('')
    setSelectedTeamId('')
    setHomeNames('')
    setAwayNames('')
    setHomeLabel('')
    setAwayLabel('')
    navigate('/games/' + game.id)
  }

  return (
    <section className="space-y-5">
      <StoriesStrip />

      <div className="flex items-baseline justify-between">
        <h1 className="text-2xl font-black">Games</h1>
        {configured && !user && <Link to="/auth" className="link-quiet text-sm">Sign in</Link>}
      </div>

      <OnboardingFlow />

      {allowedToCreate ? (
        <form id="start-game" onSubmit={(e) => void addGame(e)} className="card scroll-mt-20 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-black">Start a game</h2>
            {profile?.subscription_status !== 'active' && (
              <span className="text-sm font-semibold text-brand-muted">
                {games.length}/{FREE_GAME_LIMIT} free test games
              </span>
            )}
          </div>
          <label className="block text-xs font-bold text-muted">
            Team (optional)
            <select
              className="input min-h-11 text-sm font-normal"
              aria-label="Select team"
              value={selectedTeamId}
              onChange={(e) => setSelectedTeamId(e.target.value)}
            >
              <option value="">Pickup game (no team)</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </label>
          <input className="input min-h-11" placeholder="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Game title" />
          <input className="input min-h-11" placeholder="Court (optional)" value={court} onChange={(e) => setCourt(e.target.value)} aria-label="Court name" />
          <details className="rounded-xl border border-line px-3 py-1" data-testid="game-format-options">
            <summary className="flex min-h-11 cursor-pointer items-center text-xs font-bold text-muted">
              Game format · To {targetValid ? targetScore : '…'} · {periodFormat === 'halves' ? 'Halves' : 'Quarters'} · {timeMode ? 'Timed' + (minutesValid ? ' ' + minutes + ' min' : '') : 'By points'}{startLater ? ' · Start later' : ''}
            </summary>
            <div className="space-y-3 pb-2 pt-1">
              <div role="radiogroup" aria-label="Target score" className="space-y-1">
                <span className="block text-xs font-bold text-muted">Play to</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {TARGET_PRESETS.map((t) => (
                    <button key={t} type="button" role="radio" aria-checked={targetChoice === String(t)}
                      onClick={() => setTargetChoice(String(t))}
                      className={'min-h-11 rounded-xl border text-sm font-black ' + (targetChoice === String(t) ? 'border-fg bg-fg text-bg' : 'border-line bg-surface')}>
                      {t}
                    </button>
                  ))}
                  <button type="button" role="radio" aria-checked={targetChoice === 'custom'}
                    onClick={() => setTargetChoice('custom')}
                    className={'min-h-11 rounded-xl border text-xs font-black ' + (targetChoice === 'custom' ? 'border-fg bg-fg text-bg' : 'border-line bg-surface')}>
                    Custom
                  </button>
                </div>
                {targetChoice === 'custom' && (
                  <input className="input min-h-11" type="number" inputMode="numeric" min={1} max={MAX_TARGET_SCORE}
                    aria-label="Custom target score" placeholder={'Custom target, 1–' + MAX_TARGET_SCORE + ' (e.g. 120)'} step={1}
                    value={customTarget} onChange={(e) => setCustomTarget(e.target.value)} />
                )}
              </div>
              <div role="radiogroup" aria-label="Period mode" className="space-y-1">
                <span className="block text-xs font-bold text-muted">Periods advance by</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {([['points', 'Points (score thresholds)'], ['time', 'Time (clock only)']] as [PeriodMode, string][]).map(([m, label]) => (
                    <button key={m} type="button" role="radio" aria-checked={periodMode === m}
                      onClick={() => setPeriodMode(m)}
                      className={'min-h-11 rounded-xl border px-2 text-xs font-bold ' + (periodMode === m ? 'border-fg bg-fg text-bg' : 'border-line bg-surface')}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {timeMode && (
                <div role="radiogroup" aria-label={'Time per ' + periodWord} className="space-y-1" data-testid="period-duration-options">
                  <span className="block text-xs font-bold text-muted">Minutes per {periodWord}</span>
                  <div className="grid grid-cols-5 gap-1.5">
                    {PERIOD_MINUTE_PRESETS.map((m) => (
                      <button key={m} type="button" role="radio" aria-checked={minutesChoice === String(m)}
                        onClick={() => setMinutesChoice(String(m))}
                        className={'min-h-11 rounded-xl border text-sm font-black ' + (minutesChoice === String(m) ? 'border-fg bg-fg text-bg' : 'border-line bg-surface')}>
                        {m}
                      </button>
                    ))}
                    <button type="button" role="radio" aria-checked={minutesChoice === 'custom'}
                      onClick={() => setMinutesChoice('custom')}
                      className={'min-h-11 rounded-xl border text-xs font-black ' + (minutesChoice === 'custom' ? 'border-fg bg-fg text-bg' : 'border-line bg-surface')}>
                      Custom
                    </button>
                  </div>
                  {minutesChoice === 'custom' && (
                    <input className="input min-h-11" type="number" inputMode="numeric" min={MIN_PERIOD_MINUTES} max={MAX_PERIOD_MINUTES} step={1}
                      aria-label={'Custom minutes per ' + periodWord} placeholder={'Custom minutes (' + MIN_PERIOD_MINUTES + '–' + MAX_PERIOD_MINUTES + ')'}
                      value={customMinutes} onChange={(e) => setCustomMinutes(e.target.value)} />
                  )}
                </div>
              )}
              <div role="radiogroup" aria-label="Period format" className="space-y-1">
                <span className="block text-xs font-bold text-muted">Periods</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['quarters', 'halves'] as PeriodFormat[]).map((f) => (
                    <button key={f} type="button" role="radio" aria-checked={periodFormat === f}
                      onClick={() => setPeriodFormat(f)}
                      className={'min-h-11 rounded-xl border px-2 text-xs font-bold ' + (periodFormat === f ? 'border-fg bg-fg text-bg' : 'border-line bg-surface')}>
                      {f === 'halves' ? 'Halves (2)' : 'Quarters (4)'}
                    </button>
                  ))}
                </div>
                {!timeMode && targetValid && (
                  <p className="text-[11px] text-muted" data-testid="period-bands-preview">
                    {Array.from({ length: periodCount(periodFormat) }, (_, i) => formatPeriodBadge(i + 1, targetScore, periodFormat)).join(' · ')}
                  </p>
                )}
                {!timeMode && (
                  <p className="text-[11px] text-muted">Periods change when the leading score passes each threshold. Each period&apos;s elapsed time is recorded.</p>
                )}
                {timeMode && (
                  <p className="text-[11px] text-muted" data-testid="period-bands-preview">
                    {Array.from({ length: periodCount(periodFormat) }, (_, i) => clockPeriodLabel(periodFormat, i + 1) + (minutesValid ? ' · ' + minutes + ':00' : '')).join(' · ')}
                    {' · periods change by the clock only, never by score. The target score is advisory: reaching it does not end a period or the game.'}
                  </p>
                )}
              </div>
              <label className="flex min-h-11 items-center gap-2 text-xs font-bold text-muted">
                <input type="checkbox" className="h-5 w-5" checked={startLater} onChange={(e) => setStartLater(e.target.checked)} />
                Set up now, start later (shows a Start Game button on court)
              </label>
            </div>
          </details>
          {formErr && <p role="alert" className="text-xs text-live">{formErr}</p>}
          <details className="rounded-xl border border-line px-3 py-1" data-testid="manual-roster">
            <summary className="flex min-h-11 cursor-pointer items-center text-xs font-bold text-muted">
              Players (no signup needed){(parsePlayerNames(homeNames).length + parsePlayerNames(awayNames).length) > 0 ? ' · ' + (parsePlayerNames(homeNames).length + parsePlayerNames(awayNames).length) + ' added' : ' · type names'}
            </summary>
            <div className="space-y-3 pb-2 pt-1">
              <p className="text-[11px] text-muted">
                Type names separated by commas or new lines. The first {STARTERS_PER_SIDE} on each side start on court; the rest go to the bench.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-xs font-bold text-muted">
                  Home side name
                  <input className="input min-h-11 text-sm font-normal" placeholder="Home" maxLength={30}
                    aria-label="Home side name" value={homeLabel} onChange={(e) => setHomeLabel(e.target.value)} />
                </label>
                <label className="block text-xs font-bold text-muted">
                  Away side name
                  <input className="input min-h-11 text-sm font-normal" placeholder="Away" maxLength={30}
                    aria-label="Away side name" value={awayLabel} onChange={(e) => setAwayLabel(e.target.value)} />
                </label>
              </div>
              <label className="block text-xs font-bold text-muted">
                {homeLabel.trim() || 'Home'} players
                <textarea className="input min-h-20 text-sm font-normal" rows={3}
                  placeholder="e.g. Tunde, Chidi, Femi, Bola, Seyi, Dapo"
                  aria-label="Home players" value={homeNames} onChange={(e) => setHomeNames(e.target.value)} />
                <RosterCount text={homeNames} />
              </label>
              <label className="block text-xs font-bold text-muted">
                {awayLabel.trim() || 'Away'} players
                <textarea className="input min-h-20 text-sm font-normal" rows={3}
                  placeholder="e.g. Kunle, Emeka, Yusuf, Ibrahim, Musa"
                  aria-label="Away players" value={awayNames} onChange={(e) => setAwayNames(e.target.value)} />
                <RosterCount text={awayNames} />
              </label>
            </div>
          </details>
          <button className="btn min-h-11 w-full" type="submit">{startLater ? 'Create game (start later)' : 'Start game & open Quick-Log'}</button>
          <p className="text-xs text-muted">Saved on this device first, then synced in batches</p>
        </form>
      ) : (
        <UpgradeCard
          title="Free test game limit reached"
          description={'Free accounts can log up to ' + FREE_GAME_LIMIT + ' test games. Upgrade to Pro for unlimited games and full history.'}
        />
      )}

      {visible.length === 0 ? (
        <p className="text-sm text-muted">No games yet. Tap Start game, add players, then tap +2. Works offline.</p>
      ) : (
        <ul className="space-y-3">
          {visible.map((g) => {
            const isLive = g.status === 'live'
            const overline = (isLive ? (g.title ?? 'Pickup game') + ' live card' : g.status === 'completed' ? 'Final' : 'Scheduled')
            return (
            <li key={g.id}>
              <Link to={'/games/' + g.id} className="card flex min-h-20 items-center justify-between gap-3 transition-colors hover:bg-surface-2/40">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="overline truncate">{overline}</span>
                    {isLive && (
                      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#6e0d25] px-2.5 py-0.5 text-xs font-bold text-white">
                        <span className="h-1.5 w-1.5 rounded-full bg-white" aria-hidden /> Live
                      </span>
                    )}
                  </div>
                  <p className="mt-1 truncate text-xl font-black">{g.title ?? 'Pickup game'}</p>
                  <p className="truncate text-sm text-muted">
                    {g.court_name ?? 'Court not set'} · {new Date(g.played_at).toLocaleDateString()}
                    {' · ' + (g.team_id ? (teamNameById.get(g.team_id) ?? 'Team') : 'Pickup')}
                  </p>
                </div>
                <div className="shrink-0 text-center">
                  <p className="flex items-baseline justify-center gap-2 text-3xl font-black tabular-nums tracking-tight">
                    <span>{g.home_score}</span><span className="text-2xl text-muted">–</span><span>{g.away_score}</span>
                  </p>
                  <p className="mt-0.5 flex justify-center gap-5 text-[10px] font-bold uppercase tracking-wider text-muted">
                    <span className="max-w-[4.5rem] truncate">{g.home_label?.trim() || 'Home'}</span>
                    <span className="max-w-[4.5rem] truncate">{g.away_label?.trim() || 'Away'}</span>
                  </p>
                  <span className="sr-only">{g.status}</span>
                </div>
              </Link>
            </li>
            )
          })}
        </ul>
      )}

      {lockedCount > 0 && (
        <UpgradeCard
          compact
          title={lockedCount + ' older ' + (lockedCount === 1 ? 'game' : 'games') + ' in your history'}
          description="Full game history is unlocked with goodStat Pro (₦2,000/month)."
        />
      )}

      <p className="pt-2 text-center text-xs text-muted">
        <Link to="/privacy" className="underline underline-offset-2">Privacy Policy</Link>
      </p>
    </section>
  )
}

function RosterCount({ text }: { text: string }) {
  const n = parsePlayerNames(text).length
  if (n === 0) return null
  const starters = Math.min(n, STARTERS_PER_SIDE)
  return (
    <span className="mt-1 block text-[11px] font-semibold text-muted">
      {starters} starter{starters === 1 ? '' : 's'}{n > starters ? ' · ' + (n - starters) + ' on bench' : ''}
    </span>
  )
}
