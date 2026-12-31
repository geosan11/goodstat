import {
  CUSTOM_RULES_MAX, GENDER_DIVISIONS, PRIZE_PERCENT_OPTIONS,
  ROSTER_MIN_ABSOLUTE, ROSTER_MIN_MAX, ROSTER_MAX_MAX,
  hasFemaleDivision, hasMaleDivision, resolvePrizePercent,
  type CompetitionRulesDraft, type CompetitionRulesErrors,
} from '../lib/competitionRules'

interface Props {
  value: CompetitionRulesDraft
  errors: CompetitionRulesErrors
  onChange: (next: CompetitionRulesDraft) => void
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null
  return <p id={id} role="alert" className="mt-1 text-xs font-semibold text-danger">{message}</p>
}

function NumberField({
  label, value, onChange, error, id, min = 0, max, placeholder, prefix,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  error?: string
  id: string
  min?: number
  max?: number
  placeholder?: string
  prefix?: string
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-semibold text-muted">
        {label}
        <span className="relative block">
          {prefix && <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 mt-[2px] -translate-y-1/2 text-sm text-muted">{prefix}</span>}
          <input
            id={id}
            type="number"
            inputMode="numeric"
            min={min}
            max={max}
            step={1}
            placeholder={prefix ? undefined : placeholder}
            className={'input min-h-[36px] text-sm font-normal tabular-nums' + (prefix ? ' pl-9' : '')}
            value={value}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? id + '-error' : undefined}
            onChange={(e) => onChange(e.target.value)}
          />
        </span>
      </label>
      <FieldError id={id + '-error'} message={error} />
    </div>
  )
}

/** Organizer-filled structured competition rules inside the event creation form. */
export function CompetitionRulesFields({ value, errors, onChange }: Props) {
  const set = <K extends keyof CompetitionRulesDraft>(key: K, v: CompetitionRulesDraft[K]) => onChange({ ...value, [key]: v })
  const division = value.gender_division
  const male = hasMaleDivision(division)
  const female = hasFemaleDivision(division)

  return (
    <section data-testid="competition-rules-fields" aria-labelledby="competition-rules-heading" className="space-y-4 rounded-2xl bg-surface-2/50 p-4">
      <div>
        <h3 id="competition-rules-heading" className="section-title">Competition rules</h3>
        <p className="mt-0.5 text-xs text-muted">Divisions, team counts, roster rules and prizes. Shown on the event overview.</p>
      </div>

      <div>
        <span id="gender-division-label" className="block text-xs font-semibold text-muted">Gender division</span>
        <div role="radiogroup" aria-labelledby="gender-division-label" className="mt-1.5 grid grid-cols-3 gap-1.5">
          {GENDER_DIVISIONS.map((d) => {
            const active = division === d.value
            return (
              <button
                key={d.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => set('gender_division', d.value)}
                className={
                  'min-h-[32px] rounded-xl px-2 text-xs font-extrabold transition-colors ' +
                  (active ? 'bg-brand-fill text-white' : 'bg-surface text-fg')
                }
              >
                {d.label}
              </button>
            )
          })}
        </div>
        <FieldError id="gender-division-error" message={errors.gender_division} />
      </div>

      {male && (
        <div className="space-y-2 rounded-xl bg-surface/60 p-3">
          <p className="text-xs font-extrabold uppercase tracking-wider text-muted">Male division</p>
          <div className="grid grid-cols-3 gap-2">
            <NumberField id="male-team-count" label="Male teams" min={1} placeholder="e.g. 10"
              value={value.male_team_count} error={errors.male_team_count} onChange={(v) => set('male_team_count', v)} />
            <NumberField id="male-min-players" label="Male min players" min={ROSTER_MIN_ABSOLUTE} max={ROSTER_MIN_MAX} placeholder={'e.g. 7'}
              value={value.male_min_players} error={errors.male_min_players} onChange={(v) => set('male_min_players', v)} />
            <NumberField id="male-max-players" label="Male max players" min={ROSTER_MIN_ABSOLUTE} max={ROSTER_MAX_MAX} placeholder={'e.g. 10'}
              value={value.male_max_players} error={errors.male_max_players} onChange={(v) => set('male_max_players', v)} />
          </div>
        </div>
      )}

      {female && (
        <div className="space-y-2 rounded-xl bg-surface/60 p-3">
          <p className="text-xs font-extrabold uppercase tracking-wider text-muted">Female division</p>
          <div className="grid grid-cols-3 gap-2">
            <NumberField id="female-team-count" label="Female teams" min={1} placeholder="e.g. 6"
              value={value.female_team_count} error={errors.female_team_count} onChange={(v) => set('female_team_count', v)} />
            <NumberField id="female-min-players" label="Female min players" min={ROSTER_MIN_ABSOLUTE} max={ROSTER_MIN_MAX} placeholder={'e.g. 7'}
              value={value.female_min_players} error={errors.female_min_players} onChange={(v) => set('female_min_players', v)} />
            <NumberField id="female-max-players" label="Female max players" min={ROSTER_MIN_ABSOLUTE} max={ROSTER_MAX_MAX} placeholder={'e.g. 10'}
              value={value.female_max_players} error={errors.female_max_players} onChange={(v) => set('female_max_players', v)} />
          </div>
        </div>
      )}

      <div className="flex min-h-11 items-center justify-between gap-3" data-testid="coach-cap-locked">
        <span className="text-xs font-semibold text-fg">
          Coach counts toward roster cap
          <span className="block font-normal text-muted">Coach is always included in the {ROSTER_MIN_ABSOLUTE}–{ROSTER_MAX_MAX} player cap.</span>
        </span>
        <span className="shrink-0 rounded-full bg-brand-soft px-2.5 py-1 text-[10px] font-extrabold uppercase text-brand">Locked</span>
      </div>

      <div>
        <span id="prize-percent-label" className="block text-xs font-semibold text-muted">Prize pool share</span>
        <div role="radiogroup" aria-labelledby="prize-percent-label" data-testid="prize-percent-selector" className="mt-1.5 grid grid-cols-2 gap-1.5">
          {PRIZE_PERCENT_OPTIONS.map((pct) => {
            const active = resolvePrizePercent(value.prize_percent) === pct
            return (
              <button
                key={pct}
                type="button"
                role="radio"
                aria-checked={active}
                data-testid={'prize-percent-' + pct}
                onClick={() => set('prize_percent', pct)}
                className={
                  'min-h-[32px] rounded-xl px-2 text-xs font-extrabold transition-colors ' +
                  (active ? 'bg-brand-fill text-white' : 'bg-surface text-fg')
                }
              >
                {pct}%
              </button>
            )
          })}
        </div>
        <label className="block text-xs font-semibold text-muted mt-2">Custom prize share (0–100)</label>
        <input
          id="custom-prize-percent"
          type="number"
          min={0}
          max={100}
          step={1}
          value={String(resolvePrizePercent(value.prize_percent))}
          onChange={(e) => {
            const n = Number(e.target.value)
            if (Number.isFinite(n) && n >= 0 && n <= 100) set('prize_percent', Math.round(n))
          }}
          className="input mt-1 min-h-[36px] text-sm font-normal tabular-nums"
          placeholder="Enter 0–100"
        />
        <p className="mt-1 text-xs text-muted">
          {resolvePrizePercent(value.prize_percent)}% of total collected entry fees, split across the divisions above. Each division pays 70% to the winner and 30% to the runner-up.
        </p>
      </div>

      <label htmlFor="custom-rules" className="block text-xs font-semibold text-muted">
        Custom rules (optional)
        <textarea
          id="custom-rules"
          rows={4}
          maxLength={CUSTOM_RULES_MAX}
          className="input min-h-24 text-sm font-normal"
          placeholder={'Anything else players should know, e.g.\nGames are 4 x 8 minute quarters.'}
          value={value.custom_rules}
          onChange={(e) => set('custom_rules', e.target.value)}
        />
      </label>
    </section>
  )
}
