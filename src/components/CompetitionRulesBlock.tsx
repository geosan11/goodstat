import type { CompetitionRules } from '../lib/types'
import { divisionLabel, hasFemaleDivision, hasMaleDivision } from '../lib/competitionRules'
import { formatNaira } from '../lib/events'

function Row({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5" data-testid={testId}>
      <dt className="text-xs font-semibold text-muted">{label}</dt>
      <dd className="text-right text-sm font-bold text-fg tabular-nums">{value}</dd>
    </div>
  )
}

function PrizeRows({ title, winner, runnerUp, prefix }: { title: string; winner?: number | null; runnerUp?: number | null; prefix: string }) {
  if (winner == null && runnerUp == null) return null
  return (
    <div className="pt-2" data-testid={prefix + '-prizes'}>
      <p className="overline">{title}</p>
      <dl>
        {winner != null && <Row label="Winner" value={formatNaira(winner)} />}
        {runnerUp != null && <Row label="Runner-up" value={formatNaira(runnerUp)} />}
      </dl>
    </div>
  )
}

/** Read-only competition rules on the Event Detail Overview tab. Renders nothing for legacy events. */
export function CompetitionRulesBlock({ rules }: { rules?: CompetitionRules | null }) {
  if (!rules || !rules.gender_division) return null
  const male = hasMaleDivision(rules.gender_division)
  const female = hasFemaleDivision(rules.gender_division)
  const teams = (n: number) => n + (n === 1 ? ' team' : ' teams')
  return (
    <section data-testid="competition-rules-block" aria-labelledby="event-rules-heading" className="card space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="event-rules-heading" className="section-title">Competition rules</h2>
        <span data-testid="rules-division" className="text-xs font-extrabold text-brand">{divisionLabel(rules.gender_division)}</span>
      </div>
      <dl>
        {male && rules.male_team_count != null && <Row label="Male teams" value={teams(rules.male_team_count)} testId="rules-male-teams" />}
        {female && rules.female_team_count != null && <Row label="Female teams" value={teams(rules.female_team_count)} testId="rules-female-teams" />}
        <Row label="Players per team" value={String(rules.roster_size)} testId="rules-roster-size" />
        {rules.gender_division !== 'all_male' && (
          <Row label="Minimum female players" value={String(rules.min_female_players)} testId="rules-min-female" />
        )}
        <Row
          label="Coach"
          value={rules.coach_counts_toward_cap ? 'Coach counts toward cap' : 'Coach excluded from cap'}
          testId="rules-coach"
        />
      </dl>
      {male && <PrizeRows title="Male prize pool" winner={rules.male_prize_winner_ngn} runnerUp={rules.male_prize_runner_up_ngn} prefix="male" />}
      {female && <PrizeRows title="Female prize pool" winner={rules.female_prize_winner_ngn} runnerUp={rules.female_prize_runner_up_ngn} prefix="female" />}
      {rules.custom_rules && rules.custom_rules.trim() && (
        <div className="pt-2">
          <p className="overline">Other rules</p>
          <p data-testid="rules-custom" className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-fg">{rules.custom_rules}</p>
        </div>
      )}
    </section>
  )
}
