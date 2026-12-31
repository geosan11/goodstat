/**
 * Event-launch AI form extraction (server-only).
 * Primary provider: DeepSeek API. Standby: Google Gemini API.
 * API keys are read from process.env only — never exposed as VITE_* variables.
 */

export type AiProviderName = 'deepseek' | 'gemini'

export interface AiEnv {
  AI_PROVIDER?: string
  DEEPSEEK_API_KEY?: string
  DEEPSEEK_MODEL?: string
  GEMINI_API_KEY?: string
  GOOGLE_API_KEY?: string
  GEMINI_MODEL?: string
}

export interface EventAiFields {
  title?: string
  court_name?: string
  event_date?: string
  team_fee_ngn: number
  max_teams?: number | null
  gender_division?: 'all_male' | 'all_female' | 'mixed' | null
  male_team_count?: number | null
  female_team_count?: number | null
  male_min_players: number
  male_max_players: number
  female_min_players: number
  female_max_players: number
  coach_counts_toward_cap: true
  prize_percent: number
  jersey_notes?: string | null
  bank_account_info?: string | null
  custom_rules?: string | null
  ticket_tiers: { SPECTATOR_REG: number; SPECTATOR_VIP: number; SNACK_PACK: number }
  ticket_cap_reg: number
  ticket_cap_vip: number
  ticket_cap_snack: number
}

export interface AiExtractResponse {
  ok: boolean
  status: number
  provider?: AiProviderName
  fields?: EventAiFields
  missingQuestions?: string[]
  assistantReply?: string
  code?: string
  error?: string
}

export const CREATION_DEFAULT_TEAM_FEE_NGN = 30_000
/** @deprecated use CREATION_DEFAULT_TEAM_ENTRY_FEE_NGN. */
export const EVENT_TEAM_FEE_NGN = 30_000
/** @deprecated use CREATION_DEFAULT_TEAM_MIN_PLAYERS. */
export const EVENT_TEAM_MIN_PLAYERS = 7
/** @deprecated use CREATION_DEFAULT_TEAM_MAX_PLAYERS. */
export const EVENT_TEAM_MAX_PLAYERS = 10
export const AI_TIMEOUT_MS = 20_000

const DEFAULT_TICKET_TIERS = { SPECTATOR_REG: 1000, SPECTATOR_VIP: 2500, SNACK_PACK: 2000 }

export function resolveAiProvider(env: AiEnv): AiProviderName | null {
  const desired = (env.AI_PROVIDER ?? '').trim().toLowerCase()
  const hasDeepSeek = Boolean(env.DEEPSEEK_API_KEY?.trim())
  const hasGemini = Boolean((env.GEMINI_API_KEY ?? env.GOOGLE_API_KEY)?.trim())
  if (desired === 'gemini') return hasGemini ? 'gemini' : hasDeepSeek ? 'deepseek' : null
  // Default primary is DeepSeek; Gemini is the automatic standby when DeepSeek is absent.
  if (desired === 'deepseek' || desired === '') return hasDeepSeek ? 'deepseek' : hasGemini ? 'gemini' : null
  return hasDeepSeek ? 'deepseek' : hasGemini ? 'gemini' : null
}

function str(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined
  const t = v.trim().slice(0, max)
  return t || undefined
}

function intOrNull(v: unknown, min: number, max: number): number | null | undefined {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n) || !Number.isInteger(n)) return undefined
  if (n < min || n > max) return Math.min(max, Math.max(min, n))
  return n
}

function clampRoster(minV: unknown, maxV: unknown, fallbackMin: number, fallbackMax: number): { min: number; max: number } {
  let min = Number.isFinite(Number(minV)) ? Math.round(Number(minV)) : fallbackMin
  let max = Number.isFinite(Number(maxV)) ? Math.round(Number(maxV)) : fallbackMax
  min = Math.min(20, Math.max(1, min))
  max = Math.min(30, Math.max(1, max))
  if (max < min) max = min
  return { min, max }
}

function validEventDate(v: unknown): string | undefined {
  if (typeof v !== 'string' || !v.trim()) return undefined
  const raw = v.trim()
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`
  const ms = Date.parse(raw)
  if (Number.isNaN(ms)) return undefined
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Sanitises arbitrary model output into a safe EventLaunchDraft field set. */
export function sanitizeEventAiFields(raw: unknown, current?: Partial<EventAiFields> | null): EventAiFields {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const base = (current && typeof current === 'object' ? current : {}) as Partial<EventAiFields>

  const genderRaw = str(rec.gender_division, 20) ?? base.gender_division ?? null
  const gender = genderRaw === 'all_male' || genderRaw === 'all_female' || genderRaw === 'mixed' ? genderRaw : null

  const maleRoster = clampRoster(
    rec.male_min_players ?? base.male_min_players,
    rec.male_max_players ?? base.male_max_players,
    EVENT_TEAM_MIN_PLAYERS,
    EVENT_TEAM_MAX_PLAYERS,
  )
  const femaleRoster = clampRoster(
    rec.female_min_players ?? base.female_min_players,
    rec.female_max_players ?? base.female_max_players,
    EVENT_TEAM_MIN_PLAYERS,
    EVENT_TEAM_MAX_PLAYERS,
  )

  const prizeNum = Number(rec.prize_percent ?? base.prize_percent ?? 50)
  const prize = Number.isFinite(prizeNum) && prizeNum >= 0 && prizeNum <= 100 ? Math.round(prizeNum) : 50

  const rawTiers = (rec.ticket_tiers && typeof rec.ticket_tiers === 'object' ? rec.ticket_tiers : {}) as Record<string, unknown>
  const baseTiers = base.ticket_tiers ?? DEFAULT_TICKET_TIERS
  const tierPrice = (key: keyof typeof DEFAULT_TICKET_TIERS) => {
    const n = Number(rawTiers[key] ?? baseTiers[key] ?? DEFAULT_TICKET_TIERS[key])
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : DEFAULT_TICKET_TIERS[key]
  }
  const cap = (key: 'ticket_cap_reg' | 'ticket_cap_vip' | 'ticket_cap_snack', dflt: number) => {
    const n = Number(rec[key] ?? base[key] ?? dflt)
    return Number.isFinite(n) ? Math.min(100000, Math.max(0, Math.round(n))) : dflt
  }

  const maxTeams = intOrNull(rec.max_teams ?? base.max_teams, 1, 64)

  return {
    title: str(rec.title, 100) ?? base.title,
    court_name: str(rec.court_name, 100) ?? base.court_name,
    event_date: validEventDate(rec.event_date) ?? base.event_date,
    // Flat per-team entry fee (creation default ₦30,000; 0 = free). Never per-player.
    team_fee_ngn: (() => {
      const v = Number(rec.team_fee_ngn ?? base.team_fee_ngn)
      return Number.isFinite(v) && v >= 0 ? Math.round(v) : CREATION_DEFAULT_TEAM_FEE_NGN
    })(),
    max_teams: maxTeams === undefined ? (base.max_teams ?? null) : maxTeams,
    gender_division: gender,
    male_team_count: intOrNull(rec.male_team_count ?? base.male_team_count, 1, 64) ?? null,
    female_team_count: intOrNull(rec.female_team_count ?? base.female_team_count, 1, 64) ?? null,
    male_min_players: maleRoster.min,
    male_max_players: maleRoster.max,
    female_min_players: femaleRoster.min,
    female_max_players: femaleRoster.max,
    coach_counts_toward_cap: true,
    prize_percent: prize,
    jersey_notes: str(rec.jersey_notes, 400) ?? base.jersey_notes ?? null,
    bank_account_info: str(rec.bank_account_info, 400) ?? base.bank_account_info ?? null,
    custom_rules: str(rec.custom_rules, 2000) ?? base.custom_rules ?? null,
    ticket_tiers: {
      SPECTATOR_REG: tierPrice('SPECTATOR_REG'),
      SPECTATOR_VIP: tierPrice('SPECTATOR_VIP'),
      SNACK_PACK: tierPrice('SNACK_PACK'),
    },
    ticket_cap_reg: cap('ticket_cap_reg', 100),
    ticket_cap_vip: cap('ticket_cap_vip', 50),
    ticket_cap_snack: cap('ticket_cap_snack', 100),
  }
}

export function buildMissingQuestions(fields: EventAiFields): string[] {
  const q: string[] = []
  if (!fields.title) q.push('What should the event be called?')
  if (!fields.court_name) q.push('Which court or venue will host the event?')
  if (!fields.event_date) q.push('What date and time should the event start? (e.g. 2027-01-15T09:00)')
  if (!fields.gender_division) {
    q.push('Which divisions should we run — all male, all female, or mixed?')
  } else {
    const needsMale = fields.gender_division === 'all_male' || fields.gender_division === 'mixed'
    const needsFemale = fields.gender_division === 'all_female' || fields.gender_division === 'mixed'
    if (needsMale && !fields.male_team_count) q.push('How many male/co-ed teams should be allowed?')
    if (needsFemale && !fields.female_team_count) q.push('How many female teams should be allowed?')
  }
  return q.slice(0, 5)
}

const SYSTEM_PROMPT = `You extract structured JSON for a goodStat basketball tournament event launch form.
Return ONLY a JSON object with this shape:
{
  "fields": {
    "title": string?, "court_name": string?, "event_date": string? (YYYY-MM-DDTHH:mm),
    "gender_division": "all_male"|"all_female"|"mixed"|null,
    "male_team_count": number|null, "female_team_count": number|null,
    "max_teams": number|null,
    "male_min_players": number (1-20), "male_max_players": number (1-30, >= min),
    "female_min_players": number (1-20), "female_max_players": number (1-30, >= min),
    "jersey_notes": string|null, "bank_account_info": string|null, "custom_rules": string|null,
    "ticket_tiers": { "SPECTATOR_REG": number, "SPECTATOR_VIP": number, "SNACK_PACK": number },
    "ticket_cap_reg": number, "ticket_cap_vip": number, "ticket_cap_snack": number
  },
  "missingQuestions": string[],
  "assistantReply": string
}
Rules:
- Team entry is a flat fee per team (never per player). Default ₦30,000 per team; 0 means free.
- Roster: min 1-20 players, max 1-30 players, max must be >= min. The coach counts toward the cap.
- Prize share: any integer 0-100 (% of collected entry fees paid as prizes).
- Spectator tickets are separate from team entry: Regular ₦1,000, VIP ₦2,500, Fuel Pack ₦2,000 unless the user explicitly overrides a ticket price (0 = free).
- If the user gives a date without a time, use 09:00. Use 24h local time.
- Put genuinely missing/ambiguous fields in missingQuestions (max 4, short).
- assistantReply is a concise friendly summary of what you understood and what is still needed.`

function buildUserPrompt(text: string, currentDraft: Record<string, unknown> | undefined, todayIso: string): string {
  return [
    'Today is ' + todayIso + '.',
    currentDraft ? 'Current form draft (merge only explicit updates): ' + JSON.stringify(currentDraft) : '',
    'User pasted notes/messages:',
    text,
  ].filter(Boolean).join('\n\n')
}

function parseModelJson(content: string): Record<string, unknown> | null {
  let raw = content.trim()
  raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start >= 0 && end > start) raw = raw.slice(start, end + 1)
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null
  } catch {
    return null
  }
}

async function fetchWithTimeout(fetchImpl: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS)
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

async function callDeepSeek(env: AiEnv, system: string, user: string, fetchImpl: typeof fetch): Promise<string> {
  const model = env.DEEPSEEK_MODEL?.trim() || 'deepseek-chat'
  const res = await fetchWithTimeout(fetchImpl, 'https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + env.DEEPSEEK_API_KEY!.trim(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
  })
  const json = (await res.json().catch(() => null)) as {
    choices?: { message?: { content?: string } }[]
    error?: { message?: string }
  } | null
  if (!res.ok) throw new Error(json?.error?.message || 'DeepSeek request failed (' + res.status + ')')
  const content = json?.choices?.[0]?.message?.content
  if (typeof content !== 'string' || !content.trim()) throw new Error('DeepSeek returned an empty response.')
  return content
}

async function callGemini(env: AiEnv, system: string, user: string, fetchImpl: typeof fetch): Promise<string> {
  const key = (env.GEMINI_API_KEY ?? env.GOOGLE_API_KEY ?? '').trim()
  const model = env.GEMINI_MODEL?.trim() || 'gemini-2.0-flash'
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(key)
  const res = await fetchWithTimeout(fetchImpl, url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
    }),
  })
  const json = (await res.json().catch(() => null)) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[]
    error?: { message?: string }
  } | null
  if (!res.ok) throw new Error(json?.error?.message || 'Gemini request failed (' + res.status + ')')
  const content = json?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
  if (!content.trim()) throw new Error('Gemini returned an empty response.')
  return content
}

export async function extractEventFormWithAi(input: {
  text: string
  currentDraft?: Record<string, unknown>
  env: AiEnv
  fetchImpl?: typeof fetch
  todayIso?: string
}): Promise<AiExtractResponse> {
  const text = input.text.trim()
  if (!text) {
    return { ok: false, status: 400, code: 'EMPTY_TEXT', error: 'Paste a message or event notes to extract.' }
  }
  if (text.length > 8000) {
    return { ok: false, status: 400, code: 'TEXT_TOO_LONG', error: 'Keep pasted notes under 8,000 characters.' }
  }
  const provider = resolveAiProvider(input.env)
  if (!provider) {
    return {
      ok: false,
      status: 503,
      code: 'AI_NOT_CONFIGURED',
      error: 'AI event assistant is not configured. Add DEEPSEEK_API_KEY (primary) or GEMINI_API_KEY (standby) in Vercel environment variables.',
      assistantReply: 'AI helper is offline right now — paste the details into the form manually, or try again once the server key is configured.',
      missingQuestions: [],
    }
  }
  const fetchImpl = input.fetchImpl ?? fetch
  const todayIso = input.todayIso ?? new Date().toISOString()
  const userPrompt = buildUserPrompt(text, input.currentDraft, todayIso)
  let content: string
  try {
    content = provider === 'deepseek'
      ? await callDeepSeek(input.env, SYSTEM_PROMPT, userPrompt, fetchImpl)
      : await callGemini(input.env, SYSTEM_PROMPT, userPrompt, fetchImpl)
  } catch (err) {
    return {
      ok: false,
      status: 502,
      provider,
      code: 'AI_PROVIDER_ERROR',
      error: err instanceof Error ? err.message : 'AI provider request failed.',
      assistantReply: 'The AI provider could not be reached. You can fill the form manually and try again.',
      missingQuestions: [],
    }
  }
  const parsed = parseModelJson(content)
  if (!parsed) {
    return {
      ok: false,
      status: 502,
      provider,
      code: 'AI_INVALID_RESPONSE',
      error: 'The AI provider returned an unreadable response. Please try again.',
      assistantReply: 'I could not parse that response — please try rephrasing or fill the form manually.',
      missingQuestions: [],
    }
  }
  const current = input.currentDraft as Partial<EventAiFields> | undefined
  const fields = sanitizeEventAiFields(parsed.fields ?? parsed, current)
  const modelQuestions = Array.isArray(parsed.missingQuestions)
    ? parsed.missingQuestions.filter((q): q is string => typeof q === 'string' && q.trim().length > 0).map((q) => q.trim().slice(0, 160))
    : []
  const computed = buildMissingQuestions(fields)
  const missingQuestions = [...new Set([...computed, ...modelQuestions])].slice(0, 5)
  const assistantReply = typeof parsed.assistantReply === 'string' && parsed.assistantReply.trim()
    ? parsed.assistantReply.trim().slice(0, 600)
    : 'I prepared a draft below. Review it and tap Apply to Form or Launch Event when ready.'

  return { ok: true, status: 200, provider, fields, missingQuestions, assistantReply }
}
