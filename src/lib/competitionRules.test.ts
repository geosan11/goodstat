import { describe, expect, it } from 'vitest'
import {
  EMPTY_COMPETITION_RULES_DRAFT,
  validateCompetitionRules,
  validateCompetitionRulesDraft,
  deriveEventMaxPlayers,
  type CompetitionRulesDraft,
  CREATION_DEFAULT_TEAM_ENTRY_FEE_NGN,
  MIN_TEAM_THRESHOLD,
  MIN_TEAM_WARNING,
  PRIZE_PERCENT,
  PRIZE_PERCENT_OPTIONS,
  TARGET_TEAM_COUNT,
  CREATION_DEFAULT_TEAM_MAX_PLAYERS,
  competitionRulesToDraft,
  computeLivePrizePool,
} from './competitionRules'

const mixed: CompetitionRulesDraft = {
  ...EMPTY_COMPETITION_RULES_DRAFT,
  gender_division: 'mixed',
  male_team_count: '10',
  male_min_players: '7',
  male_max_players: '10',
  female_team_count: '6',
  female_min_players: '7',
  female_max_players: '8',
}

describe('validateCompetitionRulesDraft', () => {
  it('always counts the coach toward the roster cap', () => {
    expect(EMPTY_COMPETITION_RULES_DRAFT.coach_counts_toward_cap).toBe(true)
    const res = validateCompetitionRulesDraft(mixed)
    expect(res.ok).toBe(true)
    expect(res.rules?.coach_counts_toward_cap).toBe(true)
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

  it('accepts a valid mixed event and keeps separate male/female min and max players', () => {
    const res = validateCompetitionRulesDraft({ ...mixed, custom_rules: 'Line 1\nLine 2' })
    expect(res.ok).toBe(true)
    expect(res.rules).toMatchObject({
      gender_division: 'mixed',
      male_team_count: 10,
      male_min_players: 7,
      male_max_players: 10,
      female_team_count: 6,
      female_min_players: 7,
      female_max_players: 8,
      prize_percent: 50,
      custom_rules: 'Line 1\nLine 2',
    })
    expect(deriveEventMaxPlayers(res.rules!)).toBe(148)
  })

  it('accepts a valid all-male event and drops female fields', () => {
    const res = validateCompetitionRulesDraft({
      ...mixed,
      gender_division: 'all_male',
      female_team_count: '6',
      female_min_players: '3',
      female_max_players: '8',
    })
    expect(res.ok).toBe(true)
    expect(res.rules).toMatchObject({
      gender_division: 'all_male',
      male_team_count: 10,
      male_min_players: 7,
      male_max_players: 10,
      female_team_count: null,
      female_min_players: null,
      female_max_players: null,
      prize_percent: 50,
    })
  })

  it('accepts a valid all-female event and drops male fields', () => {
    const res = validateCompetitionRulesDraft({
      ...mixed,
      gender_division: 'all_female',
      male_team_count: '',
      male_min_players: '',
      male_max_players: '',
    })
    expect(res.ok).toBe(true)
    expect(res.rules).toMatchObject({
      gender_division: 'all_female',
      male_team_count: null,
      male_min_players: null,
      male_max_players: null,
      female_team_count: 6,
      female_min_players: 7,
      female_max_players: 8,
    })
  })

  it('requires team counts and min/max players for each active division', () => {
    const res = validateCompetitionRulesDraft({
      ...EMPTY_COMPETITION_RULES_DRAFT,
      gender_division: 'mixed',
    })
    expect(res.ok).toBe(false)
    expect(res.errors.male_team_count).toMatch(/required/)
    expect(res.errors.male_min_players).toMatch(/required/)
    expect(res.errors.male_max_players).toMatch(/required/)
    expect(res.errors.female_team_count).toMatch(/required/)
    expect(res.errors.female_min_players).toMatch(/required/)
    expect(res.errors.female_max_players).toMatch(/required/)
  })

  for (const bad of ['0', '-2', '2.5', 'abc']) {
    it(`rejects team count "${bad}"`, () => {
      const res = validateCompetitionRulesDraft({ ...mixed, male_team_count: bad })
      expect(res.ok).toBe(false)
      expect(res.errors.male_team_count).toBeTruthy()
    })
  }

  it('enforces roster min 1–20 / max 1–30 with max_players >= min_players per division', () => {
    expect(validateCompetitionRulesDraft({ ...mixed, male_min_players: '0' }).errors.male_min_players).toBeTruthy()
    expect(validateCompetitionRulesDraft({ ...mixed, male_min_players: '6' }).errors.male_min_players).toBeFalsy()
    expect(validateCompetitionRulesDraft({ ...mixed, male_max_players: '21' }).errors.male_max_players).toBeFalsy()
    expect(validateCompetitionRulesDraft({ ...mixed, male_max_players: '31' }).errors.male_max_players).toBeTruthy()
    expect(validateCompetitionRulesDraft({ ...mixed, male_min_players: '8', male_max_players: '7' }).errors.male_max_players).toMatch(/at least/i)
    expect(validateCompetitionRulesDraft({ ...mixed, female_min_players: '5' }).errors.female_min_players).toBeFalsy()
    expect(validateCompetitionRulesDraft({ ...mixed, female_max_players: '12' }).errors.female_max_players).toBeFalsy()
    expect(validateCompetitionRulesDraft({ ...mixed, female_min_players: '9', female_max_players: '8' }).errors.female_max_players).toMatch(/at least/i)
    expect(validateCompetitionRulesDraft({ ...mixed, male_min_players: '5', male_max_players: '12' }).ok).toBe(true)
  })

  it('defaults the prize share to 50% and accepts any integer 0–100', () => {
    expect(EMPTY_COMPETITION_RULES_DRAFT.prize_percent).toBe(50)
    expect(validateCompetitionRulesDraft(mixed).rules?.prize_percent).toBe(50)
    expect(validateCompetitionRulesDraft({ ...mixed, prize_percent: 70 }).rules?.prize_percent).toBe(70)
    expect(validateCompetitionRulesDraft({ ...mixed, prize_percent: 60 as never }).rules?.prize_percent).toBe(60)
    expect(validateCompetitionRulesDraft({ ...mixed, prize_percent: 0 as never }).rules?.prize_percent).toBe(0)
    expect(validateCompetitionRulesDraft({ ...mixed, prize_percent: 100 as never }).rules?.prize_percent).toBe(100)
    expect(validateCompetitionRulesDraft({ ...mixed, prize_percent: 101 as never }).rules?.prize_percent).toBe(50)
  })

  it('validateCompetitionRules defaults legacy roster_size and missing prize_percent to 50%', () => {
    const res = validateCompetitionRules({ gender_division: 'all_male', male_team_count: 8, roster_size: 10, min_female_players: 0, coach_counts_toward_cap: false })
    expect(res.ok).toBe(true)
    expect(res.rules?.prize_percent).toBe(50)
    expect(res.rules?.male_min_players).toBe(10)
    expect(res.rules?.male_max_players).toBe(10)
  })

  it('forces the coach-counts-toward-cap rule even for legacy draft values', () => {
    expect(validateCompetitionRulesDraft({ ...mixed, coach_counts_toward_cap: false }).rules?.coach_counts_toward_cap).toBe(true)
  })
})

describe('prize percentage model', () => {
  const mixedRules = { gender_division: 'mixed' as const, male_team_count: 10, female_team_count: 6, prize_percent: 50 as const }

  it('exports PRIZE_PERCENT = 50 and the prize-share options', () => {
    expect(PRIZE_PERCENT).toBe(50)
    expect([...PRIZE_PERCENT_OPTIONS]).toEqual([0, 25, 50, 75, 100])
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
  it('targets ₦480,000 = ₦30,000 flat per team × 16 teams with an 8-team minimum', () => {
    expect(CREATION_DEFAULT_TEAM_ENTRY_FEE_NGN).toBe(30_000)
    expect(TARGET_TEAM_COUNT).toBe(16)
    expect(CREATION_DEFAULT_TEAM_MAX_PLAYERS).toBe(10)
    expect(CREATION_DEFAULT_TEAM_ENTRY_FEE_NGN * TARGET_TEAM_COUNT).toBe(480_000)
    expect(CREATION_DEFAULT_TEAM_ENTRY_FEE_NGN * TARGET_TEAM_COUNT).toBe(30_000 * 16)
    expect(MIN_TEAM_THRESHOLD).toBe(8)
    expect(MIN_TEAM_WARNING).toBe('Below 8-team minimum — review rules or cancel manually.')
  })

  it('prefills the edit draft from saved rules and defaults when there are none', () => {
    expect(competitionRulesToDraft(null)).toEqual(EMPTY_COMPETITION_RULES_DRAFT)
    const draft = competitionRulesToDraft({
      gender_division: 'mixed',
      male_team_count: 10,
      male_min_players: 7,
      male_max_players: 10,
      female_team_count: 6,
      female_min_players: 7,
      female_max_players: 8,
      roster_size: 10,
      min_female_players: 0,
      coach_counts_toward_cap: true,
      prize_percent: 70,
      custom_rules: 'Hi',
    })
    expect(draft).toMatchObject({
      gender_division: 'mixed',
      male_team_count: '10',
      male_min_players: '7',
      male_max_players: '10',
      female_team_count: '6',
      female_min_players: '7',
      female_max_players: '8',
      coach_counts_toward_cap: true,
      prize_percent: 70,
      custom_rules: 'Hi',
    })
  })
})
