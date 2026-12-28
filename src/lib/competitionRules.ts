import type { CompetitionRules, GenderDivision } from './types'

export const GENDER_DIVISIONS: { value: GenderDivision; label: string }[] = [
  { value: 'all_female', label: 'All Female' },
  { value: 'all_male', label: 'All Male' },
  { value: 'mixed', label: 'Mixed' },
]

export const CUSTOM_RULES_MAX = 2000

export function divisionLabel(d: GenderDivision): string {
  return GENDER_DIVISIONS.find((g) => g.value === d)?.label ?? d
}

export const hasMaleDivision = (d: GenderDivision | '' | null | undefined) => d === 'all_male' || d === 'mixed'
export const hasFemaleDivision = (d: GenderDivision | '' | null | undefined) => d === 'all_female' || d === 'mixed'

/** Raw form values (strings straight from the inputs) for the competition rules section. */
export interface CompetitionRulesDraft {
  gender_division: GenderDivision | ''
  male_team_count: string
  female_team_count: string
  roster_size: string
  min_female_players: string
  coach_counts_toward_cap: boolean
  male_prize_winner_ngn: string
  male_prize_runner_up_ngn: string
  female_prize_winner_ngn: string
  female_prize_runner_up_ngn: string
  custom_rules: string
}

export const EMPTY_COMPETITION_RULES_DRAFT: CompetitionRulesDraft = {
  gender_division: '',
  male_team_count: '',
  female_team_count: '',
  roster_size: '',
  min_female_players: '',
  coach_counts_toward_cap: false,
  male_prize_winner_ngn: '',
  male_prize_runner_up_ngn: '',
  female_prize_winner_ngn: '',
  female_prize_runner_up_ngn: '',
  custom_rules: '',
}

export type CompetitionRulesField = keyof CompetitionRulesDraft
export type CompetitionRulesErrors = Partial<Record<CompetitionRulesField, string>>

function parseNumber(raw: string): number | null {
  const t = raw.trim()
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : NaN
}

export interface CompetitionRulesValidation {
  ok: boolean
  errors: CompetitionRulesErrors
  /** Normalised rules, only when ok. */
  rules: CompetitionRules | null
}

/**
 * Validate the competition rules form.
 * - A gender division is required.
 * - Team counts for each active division must be positive integers.
 * - roster_size must be a positive integer; min_female_players a non-negative integer,
 *   and roster_size >= min_female_players. All-male events always use 0 minimum female players;
 *   all-female events default a blank minimum to the roster size.
 * - Prize amounts, when given, must be non-negative numbers.
 */
export function validateCompetitionRulesDraft(draft: CompetitionRulesDraft): CompetitionRulesValidation {
  const errors: CompetitionRulesErrors = {}
  const division = draft.gender_division
  if (division !== 'all_female' && division !== 'all_male' && division !== 'mixed') {
    errors.gender_division = 'Choose a gender division.'
  }
  const male = hasMaleDivision(division)
  const female = hasFemaleDivision(division)

  const positiveInt = (raw: string, field: CompetitionRulesField, label: string): number | null => {
    const n = parseNumber(raw)
    if (n === null) { errors[field] = label + ' is required.'; return null }
    if (!Number.isInteger(n) || n < 1) { errors[field] = label + ' must be a whole number of at least 1.'; return null }
    return n
  }

  const maleTeams = male ? positiveInt(draft.male_team_count, 'male_team_count', 'Male team count') : null
  const femaleTeams = female ? positiveInt(draft.female_team_count, 'female_team_count', 'Female team count') : null
  const roster = positiveInt(draft.roster_size, 'roster_size', 'Required players per team')

  let minFemale = 0
  if (division !== 'all_male') {
    const raw = parseNumber(draft.min_female_players)
    if (raw === null) {
      if (division === 'all_female' && roster !== null) minFemale = roster
      else if (division === 'mixed') errors.min_female_players = 'Minimum female players is required (use 0 for none).'
    } else if (!Number.isInteger(raw) || raw < 0) {
      errors.min_female_players = 'Minimum female players must be a whole number of 0 or more.'
    } else {
      minFemale = raw
    }
    if (roster !== null && minFemale > roster && !errors.min_female_players) {
      errors.min_female_players = 'Minimum female players cannot be more than the required players per team.'
    }
  }

  const prize = (raw: string, field: CompetitionRulesField, label: string): number | null => {
    const n = parseNumber(raw)
    if (n === null) return null
    if (Number.isNaN(n) || n < 0) { errors[field] = label + ' must be ₦0 or more.'; return null }
    return Math.round(n)
  }
  const maleWin = male ? prize(draft.male_prize_winner_ngn, 'male_prize_winner_ngn', 'Male winner prize') : null
  const maleRun = male ? prize(draft.male_prize_runner_up_ngn, 'male_prize_runner_up_ngn', 'Male runner-up prize') : null
  const femaleWin = female ? prize(draft.female_prize_winner_ngn, 'female_prize_winner_ngn', 'Female winner prize') : null
  const femaleRun = female ? prize(draft.female_prize_runner_up_ngn, 'female_prize_runner_up_ngn', 'Female runner-up prize') : null

  if (Object.keys(errors).length > 0 || !division) return { ok: false, errors, rules: null }

  const custom = draft.custom_rules.replace(/\r\n/g, '\n').slice(0, CUSTOM_RULES_MAX)
  const rules: CompetitionRules = {
    gender_division: division,
    male_team_count: male ? maleTeams : null,
    female_team_count: female ? femaleTeams : null,
    roster_size: roster as number,
    min_female_players: minFemale,
    coach_counts_toward_cap: Boolean(draft.coach_counts_toward_cap),
    male_prize_winner_ngn: maleWin,
    male_prize_runner_up_ngn: maleRun,
    female_prize_winner_ngn: femaleWin,
    female_prize_runner_up_ngn: femaleRun,
    custom_rules: custom.trim() ? custom : null,
  }
  return { ok: true, errors: {}, rules }
}

/** Validate an already-built CompetitionRules object (e.g. before saving). */
export function validateCompetitionRules(rules: Partial<CompetitionRules> | null | undefined): CompetitionRulesValidation {
  const s = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v))
  return validateCompetitionRulesDraft({
    gender_division: (rules?.gender_division ?? '') as GenderDivision | '',
    male_team_count: s(rules?.male_team_count),
    female_team_count: s(rules?.female_team_count),
    roster_size: s(rules?.roster_size),
    min_female_players: s(rules?.min_female_players),
    coach_counts_toward_cap: rules?.coach_counts_toward_cap ?? false,
    male_prize_winner_ngn: s(rules?.male_prize_winner_ngn),
    male_prize_runner_up_ngn: s(rules?.male_prize_runner_up_ngn),
    female_prize_winner_ngn: s(rules?.female_prize_winner_ngn),
    female_prize_runner_up_ngn: s(rules?.female_prize_runner_up_ngn),
    custom_rules: rules?.custom_rules ?? '',
  })
}
