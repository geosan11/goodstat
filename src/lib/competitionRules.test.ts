import { describe, expect, it } from 'vitest'
import {
  EMPTY_COMPETITION_RULES_DRAFT, validateCompetitionRules, validateCompetitionRulesDraft, type CompetitionRulesDraft,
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
    const res = validateCompetitionRulesDraft({ ...mixed, male_prize_winner_ngn: '500000', female_prize_runner_up_ngn: '100000', custom_rules: 'Line 1\nLine 2' })
    expect(res.ok).toBe(true)
    expect(res.rules).toMatchObject({
      gender_division: 'mixed', male_team_count: 10, female_team_count: 6, roster_size: 8, min_female_players: 2,
      male_prize_winner_ngn: 500000, male_prize_runner_up_ngn: null, female_prize_winner_ngn: null, female_prize_runner_up_ngn: 100000,
      custom_rules: 'Line 1\nLine 2',
    })
  })

  it('accepts a valid all-male event, forces 0 minimum female players and drops female fields', () => {
    const res = validateCompetitionRulesDraft({
      ...mixed, gender_division: 'all_male', female_team_count: '6', min_female_players: '3', female_prize_winner_ngn: '50',
    })
    expect(res.ok).toBe(true)
    expect(res.rules).toMatchObject({ gender_division: 'all_male', male_team_count: 10, female_team_count: null, min_female_players: 0, female_prize_winner_ngn: null })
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

  it('rejects negative prize amounts but allows blank prizes', () => {
    const res = validateCompetitionRulesDraft({ ...mixed, male_prize_winner_ngn: '-5' })
    expect(res.ok).toBe(false)
    expect(res.errors.male_prize_winner_ngn).toBeTruthy()
    expect(validateCompetitionRulesDraft(mixed).ok).toBe(true)
  })

  it('keeps the coach toggle when turned on', () => {
    expect(validateCompetitionRulesDraft({ ...mixed, coach_counts_toward_cap: true }).rules?.coach_counts_toward_cap).toBe(true)
  })
})
