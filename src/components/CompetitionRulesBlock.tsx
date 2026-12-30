import type { CompetitionRules } from '../lib/types'
import { computeLivePrizePool, divisionLabel, hasFemaleDivision, hasMaleDivision, type DivisionPrize } from '../lib/competitionRules'
import { formatNaira } from '../lib/events'

function Row({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5" data-testid={testId}>
      <dt className="text-xs font-semibold text-muted">{label}</dt>
      <dd className="text-right text-sm font-bold text-fg tabular-nums">{value}</dd>
    </div>
  )
}

function PrizeRows({ title, prize, prefix }: { title: string; prize: DivisionPrize; prefix: string }) {
  return (
    <div className="pt-2" data-testid={prefix + '-prizes'}>
      <p className="overline">{title}</p>
      <dl>
        <Row label="Division share" value={formatNaira(prize.totalNgn)} testId={prefix + '-division-total'} />
        <Row label="Winner (70% of division)" value={formatNaira(prize.winnerNgn)} testId={prefix + '-winner'} />
        <Row label="Runner-up (30% of division)" value={formatNaira(prize.runnerUpNgn)} testId={prefix + '-runner-up'} />
      </dl>
    </div>
  )
}

/**
 * Read-only competition rules on the Event Detail Overview tab. Renders nothing for legacy events.
 * Prizes are computed live: prize_percent% of collected entry fees, split across configured divisions.
 */
export function CompetitionRulesBlock({ rules, collectedEntryFeesNgn = 0, showPaymentFigures = false }: { rules?: CompetitionRules | null; collectedEntryFeesNgn?: number; showPaymentFigures?: boolean }) {
  if (!rules || !rules.gender_division) return null
  const male = hasMaleDivision(rules.gender_division)
  const female = hasFemaleDivision(rules.gender_division)
  const pool = computeLivePrizePool(rules, showPaymentFigures ? collectedEntryFeesNgn : 0)
  const teams = (n: number) => n + (n === 1 ? ' team' : ' teams')
  return (
    <section data-testid="competition-rules-block" aria-labelledby="event-rules-heading" className="card space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="event-rules-heading" className="section-title">Competition rules</h2>
        <span data-testid="rules-division" className="text-xs font-extrabold text-brand">{divisionLabel(rules.gender_division)}</span>
      </div>
      <dl>
        {male && rules.male_team_count != null && <Row label="Male teams" value={teams(rules.male_team_count)} testId="rules-male-teams" />}
        {male && (rules.male_min_players != null || rules.male_max_players != null) && (
          <Row
            label="Male roster (min–max)"
            value={`${rules.male_min_players ?? rules.roster_size}–${rules.male_max_players ?? rules.roster_size} players`}
            testId="rules-male-roster"
          />
        )}
        {female && rules.female_team_count != null && <Row label="Female teams" value={teams(rules.female_team_count)} testId="rules-female-teams" />}
        {female && (rules.female_min_players != null || rules.female_max_players != null) && (
          <Row
            label="Female roster (min–max)"
            value={`${rules.female_min_players ?? rules.roster_size}–${rules.female_max_players ?? rules.roster_size} players`}
            testId="rules-female-roster"
          />
        )}
        {rules.male_min_players == null && rules.male_max_players == null && rules.female_min_players == null && rules.female_max_players == null && (
          <Row label="Players per team" value={String(rules.roster_size)} testId="rules-roster-size" />
        )}
        <Row
          label="Coach"
          value={rules.coach_counts_toward_cap ? 'Coach counts toward cap' : 'Coach excluded from cap'}
          testId="rules-coach"
        />
      </dl>
      {showPaymentFigures ? (
        <>
        <div className="pt-2" data-testid="live-prize-pool">
          <p className="overline">Prize pool</p>
          <dl>
            <Row
              label={pool.prizePercent + '% of collected entry fees'}
              value={formatNaira(pool.totalPrizePoolNgn)}
              testId="prize-pool-total"
            />
            <Row label="Collected entry fees" value={formatNaira(pool.collectedEntryFeesNgn)} testId="prize-pool-collected" />
          </dl>
          <p className="text-[11px] text-muted" data-testid="prize-pool-derived-note">
            Winner and runner-up amounts are derived from the {pool.prizePercent}% prize share and update as entry fees are collected.
          </p>
        </div>
        {male && pool.male && <PrizeRows title="Male division prizes" prize={pool.male} prefix="male" />}
        {female && pool.female && <PrizeRows title="Female division prizes" prize={pool.female} prefix="female" />}
        </>
      ) : (
        <div className="pt-2" data-testid="private-prize-terms">
          <p className="overline">Prize pool</p>
          <p className="mt-1 text-sm font-bold text-fg">
            Prize pool: {pool.prizePercent}% of entry fees · Winner 70% / Runner-up 30%
          </p>
          {male && female && (
            <p className="mt-1 text-[11px] text-muted">
              Split between the male and female divisions
              {rules.male_team_count && rules.female_team_count && rules.male_team_count > 0 && rules.female_team_count > 0
                ? ' in proportion to their configured team counts.'
                : ' equally.'}
            </p>
          )}
        </div>
      )}
      {rules.custom_rules && rules.custom_rules.trim() && (
        <div className="pt-2">
          <p className="overline">Other rules</p>
          <p data-testid="rules-custom" className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-fg">{rules.custom_rules}</p>
        </div>
      )}
    </section>
  )
}
