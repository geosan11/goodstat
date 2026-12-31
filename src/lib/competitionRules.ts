import type { CompetitionRules, GenderDivision } from './types'

export const GENDER_DIVISIONS: { value: GenderDivision; label: string }[] = [
  { value: 'all_female', label: 'All Female' },
  { value: 'all_male', label: 'All Male' },
  { value: 'mixed', label: 'Mixed' },
]

export const CUSTOM_RULES_MAX = 2000

/** Default share of collected entry fees paid out as prizes. */
export const PRIZE_PERCENT = 50
/** Preset prize-share options shown to organizers. Any integer 0–100 is valid. */
export const PRIZE_PERCENT_OPTIONS = [0, 25, 50, 75, 100] as const

/** Within each division the derived prize pool splits 70% winner / 30% runner-up. */
export const DIVISION_WINNER_SHARE = 0.7

/** Minimum-team threshold (manual review only — never auto-cancels or auto-changes rules). */
/** Flat team entry fee creation default (₦30,000 per team, never per player). */
export const CREATION_DEFAULT_TEAM_ENTRY_FEE_NGN = 30_000
/** @deprecated use CREATION_DEFAULT_TEAM_ENTRY_FEE_NGN — kept so older imports keep working. */
export const TEAM_ENTRY_FEE_NGN = CREATION_DEFAULT_TEAM_ENTRY_FEE_NGN
export const ENTRY_FEE_PER_PLAYER_NGN = CREATION_DEFAULT_TEAM_ENTRY_FEE_NGN
export const TARGET_TEAM_COUNT = 16
export const TARGET_PLAYERS_PER_TEAM = 10
/** Creation defaults for new events only (relaxed DB range is 1–20 min / 1–30 max). */
export const CREATION_DEFAULT_TEAM_MIN_PLAYERS = 7
export const CREATION_DEFAULT_TEAM_MAX_PLAYERS = 10
/** Legacy aliases kept so older imports keep working; prefer the CREATION_DEFAULT_* names. */
export const TEAM_MIN_PLAYERS = CREATION_DEFAULT_TEAM_MIN_PLAYERS
export const TEAM_MAX_PLAYERS = CREATION_DEFAULT_TEAM_MAX_PLAYERS
export const COACH_COUNTS_TOWARD_CAP_DEFAULT = true
export const MIN_TEAM_THRESHOLD = 8
export const MIN_TEAM_WARNING = 'Below 8-team minimum — review rules or cancel manually.'

/** Server-enforced roster range (matches migration 0034): min 1–20, max 1–30, max >= min. */
export const ROSTER_MIN_ABSOLUTE = 1
export const ROSTER_MIN_MAX = 20
export const ROSTER_MAX_ABSOLUTE = 1
export const ROSTER_MAX_MAX = 30

/** Legacy events saved before the percentage model (or with a bad value) fall back to PRIZE_PERCENT.
 *  Any integer 0–100 is accepted; missing/invalid values become 50. */
export function resolvePrizePercent(value: unknown): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : Number(value)
  if (!Number.isInteger(n) || n < 0 || n > 100) return PRIZE_PERCENT
  return n
}

export function divisionLabel(d: GenderDivision): string {
  return GENDER_DIVISIONS.find((g) => g.value === d)?.label ?? d
}

export const hasMaleDivision = (d: GenderDivision | '' | null | undefined) => d === 'all_male' || d === 'mixed'
export const hasFemaleDivision = (d: GenderDivision | '' | null | undefined) => d === 'all_female' || d === 'mixed'

/** Raw form values (strings straight from the inputs) for the competition rules section. */
export interface CompetitionRulesDraft {
  gender_division: GenderDivision | ''
  male_team_count: string
  male_min_players: string
  male_max_players: string
  female_team_count: string
  female_min_players: string
  female_max_players: string
  coach_counts_toward_cap: boolean
  /** Share of collected entry fees paid as prizes: any integer 0–100. */
  prize_percent: number
  custom_rules: string
}

export const EMPTY_COMPETITION_RULES_DRAFT: CompetitionRulesDraft = {
  gender_division: '',
  male_team_count: '',
  male_min_players: '',
  male_max_players: '',
  female_team_count: '',
  female_min_players: '',
  female_max_players: '',
  coach_counts_toward_cap: true,
  prize_percent: PRIZE_PERCENT,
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
 * Validate the competition rules form with per-division male/female min & max players.
 * Locked goodStat tournament rules:
 * - A gender division is required.
 * - Each active division requires: team_count >= 1 and roster min/max within 1–30 (min 1–20, max 1–30,
 *   with max_players >= min_players). The coach always counts toward the cap.
 * - prize_percent is 0–100; anything else (including legacy events without it) becomes 50.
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
  const rosterInt = (raw: string, field: CompetitionRulesField, label: string): number | null => {
    const n = positiveInt(raw, field, label)
    if (n === null) return null
    // Min players: 1–20. Max players: 1–30 (enforced per-field below).
    if (n < ROSTER_MIN_ABSOLUTE || n > ROSTER_MAX_MAX) {
      errors[field] = `${label} must be between ${ROSTER_MIN_ABSOLUTE} and ${ROSTER_MAX_MAX}.`
      return null
    }
    return n
  }

  const maleTeams = male ? positiveInt(draft.male_team_count, 'male_team_count', 'Male team count') : null
  const maleMin = male ? rosterInt(draft.male_min_players, 'male_min_players', 'Male min players') : null
  const maleMax = male ? rosterInt(draft.male_max_players, 'male_max_players', 'Male max players') : null
  if (male && maleMin !== null && maleMax !== null && maleMax < maleMin) {
    errors.male_max_players = 'Male max players must be at least Male min players.'
  }
  if (male && maleMin !== null && maleMin > ROSTER_MIN_MAX) {
    errors.male_min_players = `Male min players must be at most ${ROSTER_MIN_MAX}.`
  }
  if (male && maleMax !== null && maleMax > ROSTER_MAX_MAX) {
    errors.male_max_players = `Male max players must be at most ${ROSTER_MAX_MAX}.`
  }

  const femaleTeams = female ? positiveInt(draft.female_team_count, 'female_team_count', 'Female team count') : null
  const femaleMin = female ? rosterInt(draft.female_min_players, 'female_min_players', 'Female min players') : null
  const femaleMax = female ? rosterInt(draft.female_max_players, 'female_max_players', 'Female max players') : null
  if (female && femaleMin !== null && femaleMax !== null && femaleMax < femaleMin) {
    errors.female_max_players = 'Female max players must be at least Female min players.'
  }
  if (female && femaleMin !== null && femaleMin > ROSTER_MIN_MAX) {
    errors.female_min_players = `Female min players must be at most ${ROSTER_MIN_MAX}.`
  }
  if (female && femaleMax !== null && femaleMax > ROSTER_MAX_MAX) {
    errors.female_max_players = `Female max players must be at most ${ROSTER_MAX_MAX}.`
  }

  if (Object.keys(errors).length > 0 || !division) return { ok: false, errors, rules: null }

  const maxRoster = Math.max(maleMax ?? 0, femaleMax ?? 0, 1)
  const custom = draft.custom_rules.replace(/\r\n/g, '\n').slice(0, CUSTOM_RULES_MAX)
  const rules: CompetitionRules = {
    gender_division: division,
    male_team_count: male ? maleTeams : null,
    male_min_players: male ? maleMin : null,
    male_max_players: male ? maleMax : null,
    female_team_count: female ? femaleTeams : null,
    female_min_players: female ? femaleMin : null,
    female_max_players: female ? femaleMax : null,
    roster_size: maxRoster,
    min_female_players: division === 'all_female' ? (femaleMin ?? maxRoster) : 0,
    coach_counts_toward_cap: true,
    prize_percent: resolvePrizePercent(draft.prize_percent),
    custom_rules: custom.trim() ? custom : null,
  }
  return { ok: true, errors: {}, rules }
}

/** Validate an already-built CompetitionRules object (supports legacy roster_size fallback). */
export function validateCompetitionRules(rules: Partial<CompetitionRules> | null | undefined): CompetitionRulesValidation {
  const s = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v))
  const fallback = rules?.roster_size
  const male = hasMaleDivision(rules?.gender_division)
  const female = hasFemaleDivision(rules?.gender_division)
  return validateCompetitionRulesDraft({
    gender_division: (rules?.gender_division ?? '') as GenderDivision | '',
    male_team_count: s(rules?.male_team_count),
    male_min_players: s(rules?.male_min_players ?? (male ? fallback : null)),
    male_max_players: s(rules?.male_max_players ?? (male ? fallback : null)),
    female_team_count: s(rules?.female_team_count),
    female_min_players: s(rules?.female_min_players ?? (female ? fallback : null)),
    female_max_players: s(rules?.female_max_players ?? (female ? fallback : null)),
    coach_counts_toward_cap: true,
    prize_percent: resolvePrizePercent(rules?.prize_percent),
    custom_rules: rules?.custom_rules ?? '',
  })
}

/** Prefill the rules form from saved rules (or defaults when the event has none yet). */
export function competitionRulesToDraft(rules: CompetitionRules | null | undefined): CompetitionRulesDraft {
  if (!rules) return { ...EMPTY_COMPETITION_RULES_DRAFT }
  const s = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v))
  const fallback = rules.roster_size
  const male = hasMaleDivision(rules.gender_division)
  const female = hasFemaleDivision(rules.gender_division)
  return {
    gender_division: rules.gender_division ?? '',
    male_team_count: s(rules.male_team_count),
    male_min_players: s(rules.male_min_players ?? (male ? fallback : null)),
    male_max_players: s(rules.male_max_players ?? (male ? fallback : null)),
    female_team_count: s(rules.female_team_count),
    female_min_players: s(rules.female_min_players ?? (female ? fallback : null)),
    female_max_players: s(rules.female_max_players ?? (female ? fallback : null)),
    coach_counts_toward_cap: true,
    prize_percent: resolvePrizePercent(rules.prize_percent),
    custom_rules: rules.custom_rules ?? '',
  }
}

/** Roster bounds configured on an event's rules, defaulting to the 1–30 DB constraints. */
export function rosterBoundsFromRules(rules: CompetitionRules | null | undefined): { min: number; max: number } {
  const mins: number[] = []
  const maxs: number[] = []
  const male = hasMaleDivision(rules?.gender_division ?? '')
  const female = hasFemaleDivision(rules?.gender_division ?? '')
  if (male) {
    if (rules?.male_min_players != null) mins.push(rules.male_min_players)
    if (rules?.male_max_players != null) maxs.push(rules.male_max_players)
  }
  if (female) {
    if (rules?.female_min_players != null) mins.push(rules.female_min_players)
    if (rules?.female_max_players != null) maxs.push(rules.female_max_players)
  }
  const fallback = rules?.roster_size ?? CREATION_DEFAULT_TEAM_MIN_PLAYERS
  const min = mins.length > 0 ? Math.min(...mins) : fallback
  const max = maxs.length > 0 ? Math.max(...maxs) : (rules?.roster_size ?? CREATION_DEFAULT_TEAM_MAX_PLAYERS)
  return {
    min: Math.min(ROSTER_MIN_MAX, Math.max(ROSTER_MIN_ABSOLUTE, Math.round(min || ROSTER_MIN_ABSOLUTE))),
    max: Math.min(ROSTER_MAX_MAX, Math.max(ROSTER_MIN_ABSOLUTE, Math.round(max || ROSTER_MAX_ABSOLUTE))),
  }
}

/** Derive total player capacity from configured divisions (clamped for legacy events.max_players). */
export function deriveEventMaxPlayers(rules: CompetitionRules): number {
  const maleCap = hasMaleDivision(rules.gender_division)
    ? (rules.male_team_count ?? 0) * (rules.male_max_players ?? rules.roster_size ?? 0)
    : 0
  const femaleCap = hasFemaleDivision(rules.gender_division)
    ? (rules.female_team_count ?? 0) * (rules.female_max_players ?? rules.roster_size ?? 0)
    : 0
  const total = maleCap + femaleCap
  return Math.max(2, Math.min(500, total || 24))
}

export interface DivisionPrize {
  /** This division's share of the total prize pool. */
  totalNgn: number
  winnerNgn: number
  runnerUpNgn: number
}

export interface LivePrizePool {
  prizePercent: number
  collectedEntryFeesNgn: number
  totalPrizePoolNgn: number
  male: DivisionPrize | null
  female: DivisionPrize | null
}

function divisionPrize(totalNgn: number): DivisionPrize {
  const winnerNgn = Math.round(totalNgn * DIVISION_WINNER_SHARE)
  return { totalNgn, winnerNgn, runnerUpNgn: totalNgn - winnerNgn }
}

/**
 * Live prize pool = collected entry fees × prize_percent, split across the configured divisions.
 * mixed: proportional to male vs female team counts (50/50 when equal, or when either count is missing).
 * Rounding never drifts: male + female === total, and winner + runner-up === division total.
 */
export function computeLivePrizePool(
  rules: Pick<CompetitionRules, 'gender_division' | 'male_team_count' | 'female_team_count' | 'prize_percent'>,
  collectedEntryFeesNgn: number,
): LivePrizePool {
  const prizePercent = resolvePrizePercent(rules.prize_percent)
  const collected = Number.isFinite(collectedEntryFeesNgn) ? Math.max(0, Math.round(collectedEntryFeesNgn)) : 0
  const totalPrizePoolNgn = Math.round(collected * (prizePercent / 100))
  const d = rules.gender_division
  let male: DivisionPrize | null = null
  let female: DivisionPrize | null = null
  if (d === 'all_male') {
    male = divisionPrize(totalPrizePoolNgn)
  } else if (d === 'all_female') {
    female = divisionPrize(totalPrizePoolNgn)
  } else if (d === 'mixed') {
    const m = rules.male_team_count
    const f = rules.female_team_count
    const valid = typeof m === 'number' && typeof f === 'number' && m > 0 && f > 0
    const maleTotal = valid ? Math.round((totalPrizePoolNgn * m) / (m + f)) : Math.round(totalPrizePoolNgn / 2)
    male = divisionPrize(maleTotal)
    female = divisionPrize(totalPrizePoolNgn - maleTotal)
  }
  return { prizePercent, collectedEntryFeesNgn: collected, totalPrizePoolNgn, male, female }
}
