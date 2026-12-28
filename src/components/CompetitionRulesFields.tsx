import {
  CUSTOM_RULES_MAX, GENDER_DIVISIONS, hasFemaleDivision, hasMaleDivision,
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
  label, value, onChange, error, id, min = 0, placeholder, prefix,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  error?: string
  id: string
  min?: number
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

      {(male || female) && (
        <div className={'grid gap-3 ' + (male && female ? 'grid-cols-2' : 'grid-cols-1')}>
          {male && (
            <NumberField id="male-team-count" label="Male teams" min={1} placeholder="e.g. 10"
              value={value.male_team_count} error={errors.male_team_count} onChange={(v) => set('male_team_count', v)} />
          )}
          {female && (
            <NumberField id="female-team-count" label="Female teams" min={1} placeholder="e.g. 6"
              value={value.female_team_count} error={errors.female_team_count} onChange={(v) => set('female_team_count', v)} />
          )}
        </div>
      )}

      <div className={'grid gap-3 ' + (division === 'all_male' ? 'grid-cols-1' : 'grid-cols-2')}>
        <NumberField id="roster-size" label="Required players per team" min={1} placeholder="e.g. 8"
          value={value.roster_size} error={errors.roster_size} onChange={(v) => set('roster_size', v)} />
        {division !== 'all_male' && (
          <NumberField id="min-female-players" label="Minimum female players per team" min={0}
            placeholder={division === 'all_female' ? 'Defaults to roster' : 'e.g. 2'}
            value={value.min_female_players} error={errors.min_female_players} onChange={(v) => set('min_female_players', v)} />
        )}
      </div>

      <div className="flex min-h-11 items-center justify-between gap-3">
        <span id="coach-cap-label" className="text-xs font-semibold text-fg">
          Coach counts toward roster cap
          <span className="block font-normal text-muted">{value.coach_counts_toward_cap ? 'Coach is included in the cap' : 'Coach is not included (default)'}</span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={value.coach_counts_toward_cap}
          aria-labelledby="coach-cap-label"
          data-testid="coach-cap-toggle"
          onClick={() => set('coach_counts_toward_cap', !value.coach_counts_toward_cap)}
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full px-1"
        >
          <span className={'relative inline-flex h-7 w-12 items-center rounded-full transition-colors ' + (value.coach_counts_toward_cap ? 'bg-brand-fill' : 'bg-surface')}>
            <span aria-hidden className={'h-5 w-5 rounded-full bg-white shadow transition-transform duration-150 ease-out ' + (value.coach_counts_toward_cap ? 'translate-x-6' : 'translate-x-1')} />
          </span>
        </button>
      </div>

      {male && (
        <div>
          <p className="text-xs font-semibold text-muted">Male prize pool</p>
          <div className="grid grid-cols-2 gap-3">
            <NumberField id="male-prize-winner" label="Winner (₦)" prefix="₦" placeholder="Optional"
              value={value.male_prize_winner_ngn} error={errors.male_prize_winner_ngn} onChange={(v) => set('male_prize_winner_ngn', v)} />
            <NumberField id="male-prize-runner-up" label="Runner-up (₦)" prefix="₦" placeholder="Optional"
              value={value.male_prize_runner_up_ngn} error={errors.male_prize_runner_up_ngn} onChange={(v) => set('male_prize_runner_up_ngn', v)} />
          </div>
        </div>
      )}
      {female && (
        <div>
          <p className="text-xs font-semibold text-muted">Female prize pool</p>
          <div className="grid grid-cols-2 gap-3">
            <NumberField id="female-prize-winner" label="Winner (₦)" prefix="₦" placeholder="Optional"
              value={value.female_prize_winner_ngn} error={errors.female_prize_winner_ngn} onChange={(v) => set('female_prize_winner_ngn', v)} />
            <NumberField id="female-prize-runner-up" label="Runner-up (₦)" prefix="₦" placeholder="Optional"
              value={value.female_prize_runner_up_ngn} error={errors.female_prize_runner_up_ngn} onChange={(v) => set('female_prize_runner_up_ngn', v)} />
          </div>
        </div>
      )}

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
