import { describe, expect, it } from 'vitest'
import {
  EMPTY_COMPETITION_RULES_DRAFT, validateCompetitionRules, validateCompetitionRulesDraft, type CompetitionRulesDraft,
  ENTRY_FEE_PER_PLAYER_NGN, ENTRY_FEE_TARGET_NGN, MIN_TEAM_THRESHOLD, MIN_TEAM_WARNING, PRIZE_PERCENT, PRIZE_PERCENT_OPTIONS,
  TARGET_PLAYERS_PER_TEAM, TARGET_TEAM_COUNT, competitionRulesToDraft, computeLivePrizePool,
} from './competitionRules'

const mixed: CompetitionRulesDraft = {
  ...EMPTY_COMPETITION_RULES_DRAFT,
  gender_division: 'mixed',
  male_team_count: '10',
  female_team_count: '6',
  roster_size: '8',
  min_female_players: '2',
}

describe('validateCompetitionRulesDraft', () => {
  it('defaults the coach toggle to off (coach does not count)', () => {
    expect(EMPTY_COMPETITION_RULES_DRAFT.coach_counts_toward_cap).toBe(false)
    const res = validateCompetitionRulesDraft(mixed)
    expect(res.ok).toBe(true)
    expect(res.rules?.coach_counts_toward_cap).toBe(false)
  })

  it('requires a gender division', () => {
    const res = validateCompetitionRulesDraft({ ...mixed, gender_division: '' })
    expect(res.ok).toBe(false)
    expect(res.errors.gender_division).toMatch(/division/i)
    expect(res.rules).toBeNull()
  })

  it('rejects an unknown division value', () => {
    const res = validateCompetitionRules({ gender_division: 'open' as never, roster_size: 8, min_female_players: 0 })
    expect(res.ok).toBe(false)
    expect(res.errors.gender_division).toBeTruthy()
  })

  it('accepts a valid mixed event and keeps both divisions', () => {
    const res = validateCompetitionRulesDraft({ ...mixed, custom_rules: 'Line 1\nLine 2' })
    expect(res.ok).toBe(true)
    expect(res.rules).toMatchObject({
      gender_division: 'mixed', male_team_count: 10, female_team_count: 6, roster_size: 8, min_female_players: 2,
      prize_percent: 50,
      custom_rules: 'Line 1\nLine 2',
    })
  })

  it('accepts a valid all-male event, forces 0 minimum female players and drops female fields', () => {
    const res = validateCompetitionRulesDraft({
      ...mixed, gender_division: 'all_male', female_team_count: '6', min_female_players: '3',
    })
    expect(res.ok).toBe(true)
    expect(res.rules).toMatchObject({ gender_division: 'all_male', male_team_count: 10, female_team_count: null, min_female_players: 0, prize_percent: 50 })
  })

  it('accepts a valid all-female event and defaults a blank minimum female count to the roster size', () => {
    const res = validateCompetitionRulesDraft({ ...mixed, gender_division: 'all_female', male_team_count: '', min_female_players: '' })
    expect(res.ok).toBe(true)
    expect(res.rules).toMatchObject({ gender_division: 'all_female', male_team_count: null, female_team_count: 6, min_female_players: 8 })
  })

  it('requires team counts for each active division', () => {
    const res = validateCompetitionRulesDraft({ ...mixed, male_team_count: '', female_team_count: '' })
    expect(res.ok).toBe(false)
    expect(res.errors.male_team_count).toMatch(/required/)
    expect(res.errors.female_team_count).toMatch(/required/)
  })

  for (const bad of ['0', '-2', '2.5', 'abc']) {
    it(`rejects team count "${bad}"`, () => {
      const res = validateCompetitionRulesDraft({ ...mixed, male_team_count: bad })
      expect(res.ok).toBe(false)
      expect(res.errors.male_team_count).toBeTruthy()
    })
  }

  it('requires a positive integer roster size', () => {
    for (const bad of ['', '0', '-1', '7.5']) {
      const res = validateCompetitionRulesDraft({ ...mixed, roster_size: bad })
      expect(res.ok).toBe(false)
      expect(res.errors.roster_size).toBeTruthy()
    }
  })

  it('rejects a minimum female count above the roster size', () => {
    const res = validateCompetitionRulesDraft({ ...mixed, roster_size: '8', min_female_players: '9' })
    expect(res.ok).toBe(false)
    expect(res.errors.min_female_players).toMatch(/cannot be more/)
  })

  it('allows minimum female players equal to the roster size', () => {
    expect(validateCompetitionRulesDraft({ ...mixed, roster_size: '8', min_female_players: '8' }).ok).toBe(true)
  })

  it('rejects negative or decimal minimum female players, and a blank one for mixed', () => {
    expect(validateCompetitionRulesDraft({ ...mixed, min_female_players: '-1' }).errors.min_female_players).toBeTruthy()
    expect(validateCompetitionRulesDraft({ ...mixed, min_female_players: '1.5' }).errors.min_female_players).toBeTruthy()
    expect(validateCompetitionRulesDraft({ ...mixed, min_female_players: '' }).errors.min_female_players).toBeTruthy()
  })

  it('defaults the prize share to 50% and keeps 70% when selected', () => {
    expect(EMPTY_COMPETITION_RULES_DRAFT.prize_percent).toBe(50)
    expect(validateCompetitionRulesDraft(mixed).rules?.prize_percent).toBe(50)
    expect(validateCompetitionRulesDraft({ ...mixed, prize_percent: 70 }).rules?.prize_percent).toBe(70)
    expect(validateCompetitionRulesDraft({ ...mixed, prize_percent: 60 as never }).rules?.prize_percent).toBe(50)
  })

  it('validateCompetitionRules defaults a legacy saved event without prize_percent to 50%', () => {
    const res = validateCompetitionRules({ gender_division: 'all_male', male_team_count: 8, roster_size: 10, min_female_players: 0, coach_counts_toward_cap: false })
    expect(res.ok).toBe(true)
    expect(res.rules?.prize_percent).toBe(50)
  })

  it('keeps the coach toggle when turned on', () => {
    expect(validateCompetitionRulesDraft({ ...mixed, coach_counts_toward_cap: true }).rules?.coach_counts_toward_cap).toBe(true)
  })
})

describe('prize percentage model', () => {
  const mixedRules = { gender_division: 'mixed' as const, male_team_count: 10, female_team_count: 6, prize_percent: 50 as const }

  it('exports PRIZE_PERCENT = 50 and the 50/70 options', () => {
    expect(PRIZE_PERCENT).toBe(50)
    expect([...PRIZE_PERCENT_OPTIONS]).toEqual([50, 70])
  })

  it('all_male gives the whole pool to the male division, 70/30 winner and runner-up', () => {
    const pool = computeLivePrizePool({ ...mixedRules, gender_division: 'all_male' }, 200000)
    expect(pool.totalPrizePoolNgn).toBe(100000)
    expect(pool.male).toEqual({ totalNgn: 100000, winnerNgn: 70000, runnerUpNgn: 30000 })
    expect(pool.female).toBeNull()
  })

  it('all_female gives the whole pool to the female division', () => {
    const pool = computeLivePrizePool({ ...mixedRules, gender_division: 'all_female', prize_percent: 70 }, 200000)
    expect(pool.prizePercent).toBe(70)
    expect(pool.totalPrizePoolNgn).toBe(140000)
    expect(pool.female).toEqual({ totalNgn: 140000, winnerNgn: 98000, runnerUpNgn: 42000 })
    expect(pool.male).toBeNull()
  })

  it('mixed splits proportionally by team counts', () => {
    const pool = computeLivePrizePool(mixedRules, 160000)
    expect(pool.totalPrizePoolNgn).toBe(80000)
    expect(pool.male?.totalNgn).toBe(50000)
    expect(pool.female?.totalNgn).toBe(30000)
  })

  it('mixed splits 50/50 when counts are equal or missing', () => {
    const equal = computeLivePrizePool({ ...mixedRules, male_team_count: 8, female_team_count: 8 }, 100001)
    expect(equal.totalPrizePoolNgn).toBe(50001)
    expect(equal.male!.totalNgn + equal.female!.totalNgn).toBe(equal.totalPrizePoolNgn)
    expect(Math.abs(equal.male!.totalNgn - equal.female!.totalNgn)).toBeLessThanOrEqual(1)
    const missing = computeLivePrizePool({ ...mixedRules, male_team_count: null, female_team_count: 6 }, 100000)
    expect(missing.male?.totalNgn).toBe(25000)
    expect(missing.female?.totalNgn).toBe(25000)
  })

  it('never drifts on rounding: divisions sum to the pool and winner + runner-up sum to the division', () => {
    for (const collected of [1, 3, 7, 999, 12345, 333333, 480001]) {
      for (const pct of [50, 70] as const) {
        const pool = computeLivePrizePool({ gender_division: 'mixed', male_team_count: 7, female_team_count: 3, prize_percent: pct }, collected)
        expect(pool.male!.totalNgn + pool.female!.totalNgn).toBe(pool.totalPrizePoolNgn)
        for (const d of [pool.male!, pool.female!]) expect(d.winnerNgn + d.runnerUpNgn).toBe(d.totalNgn)
      }
    }
  })

  it('treats missing or invalid collected fees as ₦0 and legacy rules as 50%', () => {
    expect(computeLivePrizePool({ gender_division: 'all_male' }, Number.NaN).totalPrizePoolNgn).toBe(0)
    expect(computeLivePrizePool({ gender_division: 'all_male' }, -50).totalPrizePoolNgn).toBe(0)
    expect(computeLivePrizePool({ gender_division: 'all_male' }, 1000).prizePercent).toBe(50)
  })
})

describe('minimum team threshold constants', () => {
  it('targets ₦480,000 = ₦3,000 × 16 teams × 10 players with an 8-team minimum', () => {
    expect(ENTRY_FEE_PER_PLAYER_NGN).toBe(3000)
    expect(TARGET_TEAM_COUNT).toBe(16)
    expect(TARGET_PLAYERS_PER_TEAM).toBe(10)
    expect(ENTRY_FEE_TARGET_NGN).toBe(480_000)
    expect(ENTRY_FEE_TARGET_NGN).toBe(3000 * 16 * 10)
    expect(MIN_TEAM_THRESHOLD).toBe(8)
    expect(MIN_TEAM_WARNING).toBe('Below 8-team minimum — review rules or cancel manually.')
  })

  it('prefills the edit draft from saved rules and defaults when there are none', () => {
    expect(competitionRulesToDraft(null)).toEqual(EMPTY_COMPETITION_RULES_DRAFT)
    const draft = competitionRulesToDraft({ gender_division: 'mixed', male_team_count: 10, female_team_count: 6, roster_size: 8, min_female_players: 2, coach_counts_toward_cap: true, prize_percent: 70, custom_rules: 'Hi' })
    expect(draft).toMatchObject({ gender_division: 'mixed', male_team_count: '10', female_team_count: '6', roster_size: '8', min_female_players: '2', coach_counts_toward_cap: true, prize_percent: 70, custom_rules: 'Hi' })
  })
})
