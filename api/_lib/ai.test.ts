import { describe, expect, it, vi } from 'vitest'
import {
  buildMissingQuestions,
  extractEventFormWithAi,
  resolveAiProvider,
  sanitizeEventAiFields,
} from './ai.js'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status })
}

describe('AI provider selection (DeepSeek primary, Gemini standby)', () => {
  it('prefers DeepSeek, falls back to Gemini when DeepSeek key is absent', () => {
    expect(resolveAiProvider({ DEEPSEEK_API_KEY: 'ds', GEMINI_API_KEY: 'gm' })).toBe('deepseek')
    expect(resolveAiProvider({ GEMINI_API_KEY: 'gm' })).toBe('gemini')
    expect(resolveAiProvider({ GOOGLE_API_KEY: 'gm' })).toBe('gemini')
    expect(resolveAiProvider({})).toBeNull()
  })

  it('honours AI_PROVIDER=gemini standby toggle and falls back if its key is missing', () => {
    expect(resolveAiProvider({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'gm', DEEPSEEK_API_KEY: 'ds' })).toBe('gemini')
    expect(resolveAiProvider({ AI_PROVIDER: 'gemini', DEEPSEEK_API_KEY: 'ds' })).toBe('deepseek')
    expect(resolveAiProvider({ AI_PROVIDER: 'deepseek', GEMINI_API_KEY: 'gm' })).toBe('gemini')
  })
})

describe('sanitizeEventAiFields', () => {
  it('respects an AI-provided flat team fee and clamps roster to 1–30 / prize to 0–100', () => {
    const fields = sanitizeEventAiFields({
      title: '  Lagos Cup  ',
      team_fee_ngn: 3000,
      male_min_players: 2,
      male_max_players: 40,
      female_min_players: 8,
      female_max_players: 5,
      coach_counts_toward_cap: false,
      prize_percent: 99,
      event_date: '2027-01-15 09:30',
    })
    expect(fields.title).toBe('Lagos Cup')
    // AI-provided fee is respected; missing/invalid falls back to the creation default.
    expect(fields.team_fee_ngn).toBe(3000)
    expect(fields.male_min_players).toBe(2)
    expect(fields.male_max_players).toBe(30)
    expect(fields.female_min_players).toBe(8)
    expect(fields.female_max_players).toBe(8)
    expect(fields.coach_counts_toward_cap).toBe(true)
    expect(fields.prize_percent).toBe(99)
    expect(fields.event_date).toBe('2027-01-15T09:30')
  })

  it('builds concise missing-field questions', () => {
    const blank = sanitizeEventAiFields({})
    expect(buildMissingQuestions(blank)).toEqual(expect.arrayContaining([
      expect.stringMatching(/called/i),
      expect.stringMatching(/court or venue/i),
      expect.stringMatching(/date and time/i),
      expect.stringMatching(/divisions/i),
    ]))
    const full = sanitizeEventAiFields({
      title: 'Cup', court_name: 'Rowe Park', event_date: '2027-01-15T09:00', gender_division: 'mixed',
      male_team_count: 8, female_team_count: 4,
    })
    expect(buildMissingQuestions(full)).toEqual([])
  })
})

describe('extractEventFormWithAi', () => {
  const providerJson = JSON.stringify({
    fields: {
      title: 'GoodStat Lagos Launch Cup',
      court_name: 'Rowe Park Sports Centre',
      event_date: '2027-01-15 09:00',
      gender_division: 'mixed',
      male_team_count: 10,
      female_team_count: 6,
      team_fee_ngn: 3000,
      male_min_players: 5,
      male_max_players: 12,
      jersey_notes: 'Burgundy and white reversible jerseys',
      ticket_tiers: { SPECTATOR_REG: 1000, SPECTATOR_VIP: 2500, SNACK_PACK: 2000 },
      ticket_cap_reg: 120,
    },
    missingQuestions: ['How many male teams?'],
    assistantReply: 'Got it — mixed tournament at Rowe Park on Jan 15.',
  })

  it('calls DeepSeek chat completions with server key and returns sanitized fields', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ choices: [{ message: { content: providerJson } }] }))
    const res = await extractEventFormWithAi({
      text: 'Lagos cup at Rowe Park Jan 15 9am mixed 10 male teams, 6 female teams, tickets 1000/2500/2000',
      env: { DEEPSEEK_API_KEY: 'ds-secret', DEEPSEEK_MODEL: 'deepseek-chat' },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      todayIso: '2026-12-30T00:00:00.000Z',
    })
    expect(res).toMatchObject({
      ok: true,
      status: 200,
      provider: 'deepseek',
      fields: {
        title: 'GoodStat Lagos Launch Cup',
        court_name: 'Rowe Park Sports Centre',
        event_date: '2027-01-15T09:00',
        team_fee_ngn: 3000,
        male_min_players: 5,
        male_max_players: 12,
        coach_counts_toward_cap: true,
        gender_division: 'mixed',
        male_team_count: 10,
        female_team_count: 6,
        ticket_cap_reg: 120,
        ticket_cap_vip: 50,
      },
      assistantReply: 'Got it — mixed tournament at Rowe Park on Jan 15.',
    })
    expect(res.missingQuestions).toEqual(['Got it — mixed tournament at Rowe Park on Jan 15.'].slice(0, 0).concat(['How many male teams?']))
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.deepseek.com/chat/completions')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer ds-secret')
    const body = JSON.parse(String(init.body)) as { model: string; response_format: { type: string }; messages: { role: string; content: string }[] }
    expect(body.model).toBe('deepseek-chat')
    expect(body.response_format.type).toBe('json_object')
    expect(body.messages[0].content).toMatch(/30,000 per team/i)
    expect(body.messages[1].content).toContain('Lagos cup at Rowe Park')
  })

  it('uses Gemini standby with the same adapter contract', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({
      candidates: [{ content: { parts: [{ text: providerJson }] } }],
    }))
    const res = await extractEventFormWithAi({
      text: 'Lagos cup at Rowe Park Jan 15 9am',
      env: { AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'gm-secret', GEMINI_MODEL: 'gemini-2.0-flash' },
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    expect(res).toMatchObject({ ok: true, provider: 'gemini', fields: { team_fee_ngn: 3000 } })
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent')
    expect(url).toContain('key=gm-secret')
    const body = JSON.parse(String(init.body)) as { systemInstruction: { parts: { text: string }[] }; generationConfig: { responseMimeType: string } }
    expect(body.generationConfig.responseMimeType).toBe('application/json')
    expect(body.systemInstruction.parts[0].text).toMatch(/30,000 per team/i)
  })

  it('returns clean offline/unconfigured and provider-error responses', async () => {
    const off = await extractEventFormWithAi({ text: 'some event notes', env: {} })
    expect(off).toMatchObject({ ok: false, status: 503, code: 'AI_NOT_CONFIGURED' })
    expect(String(off.assistantReply)).toMatch(/offline|manually/i)

    const empty = await extractEventFormWithAi({ text: '   ', env: { DEEPSEEK_API_KEY: 'ds' } })
    expect(empty).toMatchObject({ ok: false, status: 400, code: 'EMPTY_TEXT' })

    const failingFetch = vi.fn(async () => jsonResponse({ error: { message: 'rate limited' } }, 429))
    const err = await extractEventFormWithAi({
      text: 'Lagos cup at Rowe Park Jan 15 9am',
      env: { DEEPSEEK_API_KEY: 'ds' },
      fetchImpl: failingFetch as unknown as typeof fetch,
    })
    expect(err).toMatchObject({ ok: false, status: 502, provider: 'deepseek', code: 'AI_PROVIDER_ERROR' })

    const badJson = vi.fn(async () => jsonResponse({ choices: [{ message: { content: 'not json at all' } }] }))
    const invalid = await extractEventFormWithAi({
      text: 'Lagos cup at Rowe Park Jan 15 9am',
      env: { DEEPSEEK_API_KEY: 'ds' },
      fetchImpl: badJson as unknown as typeof fetch,
    })
    expect(invalid).toMatchObject({ ok: false, status: 502, code: 'AI_INVALID_RESPONSE' })
  })
})
