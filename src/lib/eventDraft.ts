import type { GenderDivision } from './types'
import {
  PRIZE_PERCENT,
  CREATION_DEFAULT_TEAM_ENTRY_FEE_NGN,
  CREATION_DEFAULT_TEAM_MAX_PLAYERS,
  CREATION_DEFAULT_TEAM_MIN_PLAYERS,
  ROSTER_MIN_ABSOLUTE,
  ROSTER_MAX_MAX,
  type CompetitionRulesDraft,
} from './competitionRules'

/** Typed draft for the Event-Launch Chatbot (scoped to + Launch Event only). */
export interface EventDraft {
  title: string
  court_name: string
  /** datetime-local value (YYYY-MM-DDTHH:mm) or empty. */
  event_date: string
  /** Flat team entry fee creation default (₦ per team, never per player). 0 = free. */
  team_fee_ngn: number
  max_teams: number | null
  gender_division: GenderDivision | ''
  male_team_count: string
  male_min_players: string
  male_max_players: string
  female_team_count: string
  female_min_players: string
  female_max_players: string
  coach_counts_toward_cap: true
  prize_percent: number
  custom_rules: string
  jersey_notes: string
  bank_account_info: string
  /** Spectator pricing stays separate from team entry. */
  ticket_tiers: { SPECTATOR_REG: number; SPECTATOR_VIP: number; SNACK_PACK: number }
  ticket_cap_reg: number
  ticket_cap_vip: number
  ticket_cap_snack: number
}

export const DEFAULT_EVENT_DRAFT: EventDraft = {
  title: '',
  court_name: '',
  event_date: '',
  team_fee_ngn: CREATION_DEFAULT_TEAM_ENTRY_FEE_NGN,
  max_teams: null,
  gender_division: '',
  male_team_count: '',
  male_min_players: String(CREATION_DEFAULT_TEAM_MIN_PLAYERS),
  male_max_players: String(CREATION_DEFAULT_TEAM_MAX_PLAYERS),
  female_team_count: '',
  female_min_players: String(CREATION_DEFAULT_TEAM_MIN_PLAYERS),
  female_max_players: String(CREATION_DEFAULT_TEAM_MAX_PLAYERS),
  coach_counts_toward_cap: true,
  prize_percent: PRIZE_PERCENT,
  custom_rules: '',
  jersey_notes: '',
  bank_account_info: '',
  ticket_tiers: { SPECTATOR_REG: 1000, SPECTATOR_VIP: 2500, SNACK_PACK: 2000 },
  ticket_cap_reg: 100,
  ticket_cap_vip: 50,
  ticket_cap_snack: 100,
}

/** Shape returned by POST /api/ai/extract-form. */
export interface AiEventFields {
  title?: string
  court_name?: string
  event_date?: string
  team_fee_ngn?: number
  max_teams?: number | null
  gender_division?: GenderDivision | null
  male_team_count?: number | null
  female_team_count?: number | null
  male_min_players?: number
  male_max_players?: number
  female_min_players?: number
  female_max_players?: number
  coach_counts_toward_cap?: true
  prize_percent?: number
  jersey_notes?: string | null
  bank_account_info?: string | null
  custom_rules?: string | null
  ticket_tiers?: { SPECTATOR_REG?: number; SPECTATOR_VIP?: number; SNACK_PACK?: number }
  ticket_cap_reg?: number
  ticket_cap_vip?: number
  ticket_cap_snack?: number
}

function clampRoster(raw: string | number | undefined, fallback: number): string {
  const n = Number(raw)
  if (!Number.isFinite(n)) return String(fallback)
  return String(Math.min(ROSTER_MAX_MAX, Math.max(ROSTER_MIN_ABSOLUTE, Math.round(n))))
}

function numStr(v: number | null | undefined): string {
  return v === null || v === undefined || !Number.isFinite(Number(v)) ? '' : String(Math.round(Number(v)))
}

/** Safely merges AI-extracted fields into the draft (flat per-team creation default + relaxed 1–30 roster + coach cap enforced). */
export function applyAiFieldsToDraft(draft: EventDraft, fields: Partial<AiEventFields>): EventDraft {
  const gender = fields.gender_division === 'all_male' || fields.gender_division === 'all_female' || fields.gender_division === 'mixed'
    ? fields.gender_division
    : draft.gender_division
  const tiers = fields.ticket_tiers ?? {}
  // Accept 0 (free) but reject null/missing and negative values; fall back to the draft's existing tier price.
  const price = (v: unknown, dflt: number) => {
    const n = Number(v)
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : dflt
  }
  const cap = (v: unknown, dflt: number) => (Number.isFinite(Number(v)) ? Math.min(100000, Math.max(0, Math.round(Number(v)))) : dflt)
  return {
    ...draft,
    title: fields.title !== undefined ? String(fields.title).slice(0, 100) : draft.title,
    court_name: fields.court_name !== undefined ? String(fields.court_name).slice(0, 100) : draft.court_name,
    event_date: fields.event_date !== undefined ? String(fields.event_date) : draft.event_date,
    team_fee_ngn: fields.team_fee_ngn !== undefined ? Math.max(0, Math.round(Number(fields.team_fee_ngn))) : CREATION_DEFAULT_TEAM_ENTRY_FEE_NGN,
    max_teams: fields.max_teams !== undefined ? fields.max_teams : draft.max_teams,
    gender_division: gender,
    male_team_count: fields.male_team_count !== undefined ? numStr(fields.male_team_count) : draft.male_team_count,
    female_team_count: fields.female_team_count !== undefined ? numStr(fields.female_team_count) : draft.female_team_count,
    male_min_players: fields.male_min_players !== undefined ? clampRoster(fields.male_min_players, CREATION_DEFAULT_TEAM_MIN_PLAYERS) : draft.male_min_players,
    male_max_players: fields.male_max_players !== undefined ? clampRoster(fields.male_max_players, CREATION_DEFAULT_TEAM_MAX_PLAYERS) : draft.male_max_players,
    female_min_players: fields.female_min_players !== undefined ? clampRoster(fields.female_min_players, CREATION_DEFAULT_TEAM_MIN_PLAYERS) : draft.female_min_players,
    female_max_players: fields.female_max_players !== undefined ? clampRoster(fields.female_max_players, CREATION_DEFAULT_TEAM_MAX_PLAYERS) : draft.female_max_players,
    coach_counts_toward_cap: true,
    prize_percent: fields.prize_percent !== undefined ? Math.min(100, Math.max(0, Math.round(Number(fields.prize_percent)))) : draft.prize_percent,
    custom_rules: fields.custom_rules !== undefined ? String(fields.custom_rules ?? '') : draft.custom_rules,
    jersey_notes: fields.jersey_notes !== undefined ? String(fields.jersey_notes ?? '') : draft.jersey_notes,
    bank_account_info: fields.bank_account_info !== undefined ? String(fields.bank_account_info ?? '') : draft.bank_account_info,
    ticket_tiers: {
      SPECTATOR_REG: price(tiers.SPECTATOR_REG, draft.ticket_tiers.SPECTATOR_REG),
      SPECTATOR_VIP: price(tiers.SPECTATOR_VIP, draft.ticket_tiers.SPECTATOR_VIP),
      SNACK_PACK: price(tiers.SNACK_PACK, draft.ticket_tiers.SNACK_PACK),
    },
    ticket_cap_reg: cap(fields.ticket_cap_reg, draft.ticket_cap_reg),
    ticket_cap_vip: cap(fields.ticket_cap_vip, draft.ticket_cap_vip),
    ticket_cap_snack: cap(fields.ticket_cap_snack, draft.ticket_cap_snack),
  }
}

export function draftToRulesDraft(draft: EventDraft): CompetitionRulesDraft {
  return {
    gender_division: draft.gender_division,
    male_team_count: draft.male_team_count,
    male_min_players: draft.male_min_players,
    male_max_players: draft.male_max_players,
    female_team_count: draft.female_team_count,
    female_min_players: draft.female_min_players,
    female_max_players: draft.female_max_players,
    coach_counts_toward_cap: true,
    prize_percent: draft.prize_percent,
    custom_rules: draft.custom_rules,
  }
}

export const AI_EXTRACT_ENDPOINT = '/api/ai/extract-form'

export interface AiExtractApiResult {
  ok: boolean
  provider?: 'deepseek' | 'gemini'
  fields?: Partial<AiEventFields>
  missingQuestions?: string[]
  assistantReply?: string
  code?: string
  error?: string
}

/** Calls the server AI route (keys stay server-side). Never throws. */
export async function requestEventAiExtraction(
  text: string,
  currentDraft: EventDraft,
  fetchImpl: typeof fetch = fetch,
): Promise<AiExtractApiResult> {
  try {
    const res = await fetchImpl(AI_EXTRACT_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, currentDraft }),
    })
    const data = (await res.json().catch(() => ({}))) as AiExtractApiResult
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        code: data.code ?? (res.status === 503 ? 'AI_NOT_CONFIGURED' : 'AI_ERROR'),
        error: data.error ?? 'AI event assistant is unavailable right now.',
        assistantReply: data.assistantReply ?? 'AI helper is offline — fill the form manually below.',
        missingQuestions: data.missingQuestions ?? [],
      }
    }
    return {
      ok: true,
      provider: data.provider,
      fields: data.fields ?? {},
      missingQuestions: Array.isArray(data.missingQuestions) ? data.missingQuestions.slice(0, 5) : [],
      assistantReply: data.assistantReply ?? 'Draft ready — review and apply it below.',
    }
  } catch {
    return {
      ok: false,
      code: 'AI_OFFLINE',
      error: 'AI helper is offline right now — fill the form manually; your draft stays saved on this device.',
      assistantReply: 'AI helper is offline right now — fill the form manually below.',
      missingQuestions: [],
    }
  }
}
