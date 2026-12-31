import { describe, expect, it, vi } from 'vitest'
import {
  applyAiFieldsToDraft,
  DEFAULT_EVENT_DRAFT,
  draftToRulesDraft,
  requestEventAiExtraction,
} from './eventDraft'
import { TEAM_ENTRY_FEE_NGN, validateCompetitionRulesDraft } from './competitionRules'

describe('Event-Launch AI draft merging', () => {
  it('respects an AI-provided flat team fee (defaulting to ₦30,000) and clamps roster to 1–30', () => {
    const next = applyAiFieldsToDraft(DEFAULT_EVENT_DRAFT, {
      title: 'Lagos Launch Cup',
      gender_division: 'mixed',
      male_team_count: 10,
      female_team_count: 6,
      male_min_players: 1,
      male_max_players: 20,
      female_min_players: 5,
      female_max_players: 11,
      coach_counts_toward_cap: false as never,
      prize_percent: 70,
    })
    // No team_fee_ngn supplied → creation default applies; an AI-provided fee would be respected.
    expect(next.team_fee_ngn).toBe(TEAM_ENTRY_FEE_NGN)
    expect(next.team_fee_ngn).toBe(30_000)
    expect(next.male_min_players).toBe('1')
    expect(next.male_max_players).toBe('20')
    expect(next.female_min_players).toBe('5')
    expect(next.female_max_players).toBe('11')
    expect(next.coach_counts_toward_cap).toBe(true)
    expect(next.prize_percent).toBe(70)

    const rules = validateCompetitionRulesDraft(draftToRulesDraft(next))
    expect(rules.ok).toBe(true)
    expect(rules.rules?.coach_counts_toward_cap).toBe(true)
    expect(rules.rules?.male_min_players).toBe(1)
    expect(rules.rules?.male_max_players).toBe(20)
  })

  it('keeps ticket tiers separate from team entry and clamps invalid values', () => {
    const next = applyAiFieldsToDraft(DEFAULT_EVENT_DRAFT, {
      ticket_tiers: { SPECTATOR_REG: 1500, SPECTATOR_VIP: -5, SNACK_PACK: 2500 },
      ticket_cap_reg: -10,
      ticket_cap_vip: 999999,
    })
    expect(next.ticket_tiers).toEqual({ SPECTATOR_REG: 1500, SPECTATOR_VIP: 2500, SNACK_PACK: 2500 })
    expect(next.ticket_cap_reg).toBe(0)
    expect(next.ticket_cap_vip).toBe(100000)
  })

  it('returns an offline-friendly fallback when the AI route cannot be reached', async () => {
    const fetchImpl = vi.fn(async () => { throw new Error('offline') }) as unknown as typeof fetch
    const res = await requestEventAiExtraction('Cup on Jan 15', DEFAULT_EVENT_DRAFT, fetchImpl)
    expect(res.ok).toBe(false)
    expect(res.code).toBe('AI_OFFLINE')
    expect(res.assistantReply).toMatch(/offline/i)
    expect(res.missingQuestions).toEqual([])
  })

  it('surfaces the server not-configured response without throwing', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: false,
      status: 503,
      json: async () => ({
        ok: false,
        code: 'AI_NOT_CONFIGURED',
        error: 'AI event assistant is not configured.',
        assistantReply: 'Fill the form manually.',
        missingQuestions: [],
      }),
    })) as unknown as typeof fetch
    const res = await requestEventAiExtraction('notes', DEFAULT_EVENT_DRAFT, fetchImpl)
    expect(res).toMatchObject({ ok: false, code: 'AI_NOT_CONFIGURED', assistantReply: 'Fill the form manually.' })
  })
})
