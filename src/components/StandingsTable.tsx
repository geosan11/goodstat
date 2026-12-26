import { useState } from 'react'
import { Link } from 'react-router-dom'
import { initials } from '../lib/roster'
import { PlayerAvatar } from './PlayerAvatar'
import { formatPct, PLAYER_CATEGORIES, type FormResult, type PlayerStatKey } from '../lib/standings'

export type StandingsMode = 'overall' | 'form'
export type StandingsVariant = 'players' | 'courts' | 'teams'

/** A normalised row the table can render for players, courts or teams. */
export interface StandingsRow {
  id: string
  name: string
  avatarUrl?: string | null
  verified?: boolean
  mp: number
  w?: number
  l?: number
  pct?: number
  form?: FormResult[]
  /** Courts mode. */
  players?: number
  avgPts?: number
  /** Player stat-category mode. */
  statTotal?: number
  statAvg?: number
  /** e.g. points differential shown under team names is omitted; kept for future use. */
  sub?: string | null
}

export interface StandingsTableProps {
  rows: StandingsRow[]
  variant: StandingsVariant
  /** Section heading, e.g. the court or conference name in the reference design. */
  title?: string
  /** Player leaderboard category pills (players variant only). */
  category?: PlayerCategory
  onCategoryChange?: (c: PlayerCategory) => void
  mode?: StandingsMode
  onModeChange?: (m: StandingsMode) => void
  /** Row id to tint (e.g. the signed-in player). */
  highlightId?: string | null
  emptyText?: string
}

export type PlayerCategory = 'overall' | 'form' | PlayerStatKey


const pillBase = 'h-8 shrink-0 rounded-full px-3 text-[11px] font-bold uppercase tracking-[0.06em] transition-colors'
const pillActive = 'bg-[#6e0d25] text-white shadow-sm'
const pillIdle = 'bg-surface-2 text-muted hover:text-fg'

function Pill({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} className={pillBase + ' ' + (active ? pillActive : pillIdle)}>
      {label}
    </button>
  )
}

function RankBadge({ rank }: { rank: number }) {
  return (
    <span
      className={'inline-flex h-6 min-w-6 items-center justify-center rounded-md px-1 text-xs font-black tabular-nums '
        + (rank === 1 ? 'bg-[#6e0d25] text-white' : 'bg-surface-2 text-fg')}
      aria-label={'Rank ' + rank}
    >
      {rank}.
    </span>
  )
}

function RowAvatar({ row, variant }: { row: StandingsRow; variant: StandingsVariant }) {
  if (variant !== 'courts' || row.avatarUrl) {
    return <PlayerAvatar name={row.name} avatarUrl={row.avatarUrl} size="sm" className="!h-8 !w-8" />
  }
  return (
    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-[10px] font-black text-brand" aria-hidden>
      {variant === 'courts' ? '📍' : initials(row.name)}
    </span>
  )
}

function FormPills({ form }: { form: FormResult[] }) {
  if (form.length === 0) return <span className="text-xs text-muted">—</span>
  return (
    <span className="inline-flex gap-1" aria-label={'Form, oldest to newest: ' + form.join(' ')}>
      {form.map((r, i) => (
        <span
          key={i}
          className={'inline-flex h-5 w-5 items-center justify-center rounded text-[10px] font-black text-white '
            + (r === 'W' ? 'bg-ok' : 'bg-live')}
        >
          {r}
        </span>
      ))}
    </span>
  )
}

const th = 'px-2 py-2 text-right text-[10px] font-semibold uppercase tracking-[0.08em] text-muted'
const td = 'px-2 py-2.5 text-right text-sm tabular-nums'

/** Flashscore-inspired standings table in goodStat's burgundy + monochrome theme. */
export function StandingsTable({
  rows, variant, title, category, onCategoryChange, mode, onModeChange, highlightId, emptyText,
}: StandingsTableProps) {
  const [innerMode, setInnerMode] = useState<StandingsMode>('overall')
  const [innerCat, setInnerCat] = useState<PlayerCategory>('overall')
  const cat: PlayerCategory = variant === 'players' ? (category ?? innerCat) : (mode ?? innerMode)
  const setCat = (c: PlayerCategory) => {
    setInnerCat(c)
    onCategoryChange?.(c)
    if (c === 'overall' || c === 'form') { setInnerMode(c); onModeChange?.(c) }
  }
  const statMode = variant === 'players' && cat !== 'overall' && cat !== 'form'
  const formMode = cat === 'form'
  const nameHeader = variant === 'courts' ? 'Court' : variant === 'teams' ? 'Team' : 'Player'

  return (
    <section className="card !p-0 overflow-hidden" data-testid="standings-table" data-variant={variant}>
      {variant !== 'courts' && (
        <div className="flex flex-wrap gap-2 px-4 pb-2 pt-5" role="group" aria-label="Standings view">
          {variant === 'players'
            ? PLAYER_CATEGORIES.map((c) => <Pill key={c.key} active={cat === c.key} label={c.label} onClick={() => setCat(c.key)} />)
            : (['overall', 'form'] as const).map((m) => <Pill key={m} active={cat === m} label={m} onClick={() => setCat(m)} />)}
        </div>
      )}

      {title && (
        <h2 className="section-title mx-4 mt-3 rounded-xl bg-surface-2 px-4 py-2.5" data-testid="standings-title">{title}</h2>
      )}

      {rows.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-muted" data-testid="standings-table-empty">{emptyText ?? 'No completed games yet.'}</p>
      ) : (
        <div className="overflow-x-auto px-2 pb-3 pt-2">
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className="w-10 px-2 py-2 text-left text-[11px] font-semibold uppercase text-muted">#</th>
                <th scope="col" className="px-2 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">{nameHeader}</th>
                <th scope="col" className={th}>MP</th>
                {variant === 'courts' ? (
                  <>
                    <th scope="col" className={th}>Players</th>
                    <th scope="col" className={th}>Avg Pts</th>
                  </>
                ) : statMode ? (
                  <>
                    <th scope="col" className={th}>Tot</th>
                    <th scope="col" className={th}>Avg</th>
                  </>
                ) : formMode ? (
                  <>
                    <th scope="col" className="px-2 py-2 text-center text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Last 5</th>
                    <th scope="col" className={th}>PCT</th>
                  </>
                ) : (
                  <>
                    <th scope="col" className={th}>W</th>
                    <th scope="col" className={th}>L</th>
                    <th scope="col" className={th}>PCT</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => {
                const rank = i + 1
                const highlighted = Boolean(highlightId && row.id === highlightId)
                // Court Players rows open that player's stats. row.id is the standings player key
                // ('u:<user_id>' or 'n:<guest name>'), which computePlayerProfileStats resolves directly.
                const playerHref = variant === 'players' ? '/players/' + encodeURIComponent(row.id) : null
                const nameContent = (
                  <>
                    <RowAvatar row={row} variant={variant} />
                    <span className="truncate text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{row.name}</span>
                    {row.verified && (
                      <span
                        data-testid="standings-verified-badge"
                        title="Verified Hooper (Hooper Pro)"
                        aria-label="Verified Hooper"
                        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-brand-fill text-[10px] font-black text-white"
                      >
                        ✓
                      </span>
                    )}
                    {highlighted && <span className="sr-only">(you)</span>}
                  </>
                )
                return (
                  <tr
                    key={row.id}
                    data-testid="standings-row"
                    data-highlight={highlighted ? 'true' : undefined}
                    className={'border-b border-line/60 last:border-0 ' + (highlighted ? 'bg-brand-soft' : '') + (playerHref ? ' transition-colors hover:bg-surface-2/60' : '')}
                  >
                    <td className="px-2 py-2.5"><RankBadge rank={rank} /></td>
                    <td className="px-2 py-2.5">
                      {playerHref ? (
                        <Link
                          to={playerHref}
                          className="flex min-h-8 min-w-0 items-center gap-2.5 rounded-md hover:underline focus-visible:underline"
                          aria-label={row.name + ', view player stats'}
                          data-testid="standings-player-link"
                        >
                          {nameContent}
                        </Link>
                      ) : (
                        <span className="flex min-w-0 items-center gap-2.5">{nameContent}</span>
                      )}
                    </td>
                    <td className={td}>{row.mp}</td>
                    {variant === 'courts' ? (
                      <>
                        <td className={td}>{row.players ?? 0}</td>
                        <td className={td + ' font-bold'}>{(row.avgPts ?? 0).toFixed(1)}</td>
                      </>
                    ) : statMode ? (
                      <>
                        <td className={td}>{row.statTotal ?? 0}</td>
                        <td className={td + ' font-black'}>{(row.statAvg ?? 0).toFixed(1)}</td>
                      </>
                    ) : formMode ? (
                      <>
                        <td className="px-2 py-2.5 text-center"><FormPills form={row.form ?? []} /></td>
                        <td className={td + ' font-bold'}>{formatPct(row.pct ?? 0)}</td>
                      </>
                    ) : (
                      <>
                        <td className={td}>{row.w ?? 0}</td>
                        <td className={td}>{row.l ?? 0}</td>
                        <td className={td + ' font-bold'}>{formatPct(row.pct ?? 0)}</td>
                      </>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
