import { useState } from 'react'
import { applyAiFieldsToDraft, requestEventAiExtraction, type EventDraft } from '../lib/eventDraft'
import { formatNaira } from '../lib/events'
import { TEAM_ENTRY_FEE_NGN, TEAM_MAX_PLAYERS, TEAM_MIN_PLAYERS, divisionLabel } from '../lib/competitionRules'

interface Props {
  draft: EventDraft
  onDraftChange: (draft: EventDraft) => void
  onApplyToForm: (draft: EventDraft) => void
  onLaunch: (draft: EventDraft) => Promise<void> | void
}

/**
 * Event-Launch Chatbot & AI form-filler. Mounted ONLY inside the + Launch Event flow.
 * Extraction never publishes: the user must review the Draft Preview Card, Apply to Form,
 * or explicitly confirm Launch Event.
 */
export function EventLaunchChatbot({ draft, onDraftChange, onApplyToForm, onLaunch }: Props) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [launching, setLaunching] = useState(false)
  const [confirmLaunch, setConfirmLaunch] = useState(false)
  const [provider, setProvider] = useState<'deepseek' | 'gemini' | null>(null)
  const [assistantReply, setAssistantReply] = useState<string | null>(null)
  const [missingQuestions, setMissingQuestions] = useState<string[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function handleExtract() {
    if (busy) return
    setBusy(true)
    setError(null)
    setNotice(null)
    const res = await requestEventAiExtraction(text, draft)
    setBusy(false)
    if (!res.ok) {
      setProvider(null)
      setError(res.assistantReply ?? res.error ?? 'AI helper is unavailable right now.')
      setMissingQuestions([])
      return
    }
    const next = applyAiFieldsToDraft(draft, res.fields ?? {})
    onDraftChange(next)
    setProvider(res.provider ?? null)
    setAssistantReply(res.assistantReply ?? null)
    setMissingQuestions(res.missingQuestions ?? [])
    setNotice('Draft filled by AI — review the preview below and apply or launch explicitly.')
  }

  async function handleConfirmLaunch() {
    if (launching) return
    setLaunching(true)
    try {
      await onLaunch(draft)
      setConfirmLaunch(false)
    } finally {
      setLaunching(false)
    }
  }

  return (
    <section className="space-y-3 rounded-2xl border border-line bg-surface-2/60 p-3.5" data-testid="event-launch-chatbot" aria-label="Event Launch AI Assistant">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="overline text-brand">Event-Launch AI Assistant</p>
          <h3 className="text-sm font-black text-fg">Paste notes or chat replies — we fill the form</h3>
          <p className="mt-0.5 text-[11px] text-muted">
            Available only inside + Launch Event. Team entry stays flat {formatNaira(TEAM_ENTRY_FEE_NGN)} per team; roster {TEAM_MIN_PLAYERS}–{TEAM_MAX_PLAYERS} players (coach counts).
          </p>
        </div>
        {provider && (
          <span className="shrink-0 rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-bold uppercase text-brand" data-testid="ai-provider-badge">
            {provider}
          </span>
        )}
      </div>

      <label className="block text-xs font-semibold text-muted">
        Event details / pasted chat
        <textarea
          data-testid="ai-chat-input"
          className="input mt-1 min-h-20 text-sm font-normal"
          placeholder="e.g. Lagos Launch Cup on Jan 15 2027 at Rowe Park, 9am start, mixed: 10 male teams, 6 female teams, 7–10 players, tickets ₦1,000 regular / ₦2,500 VIP..."
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>

      <button
        type="button"
        data-testid="ai-extract-btn"
        disabled={busy || !text.trim()}
        onClick={() => void handleExtract()}
        className="btn-strong min-h-10 w-full text-xs"
      >
        {busy ? 'Reading details…' : 'Extract with AI'}
      </button>

      {error && (
        <p role="alert" data-testid="ai-chat-error" className="rounded-xl border border-line bg-surface px-3 py-2 text-xs font-semibold text-muted">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" data-testid="ai-chat-status" className="rounded-xl bg-brand-soft px-3 py-2 text-xs font-semibold text-fg">
          {notice}
        </p>
      )}
      {assistantReply && (
        <p className="rounded-xl border border-line bg-surface px-3 py-2 text-xs text-fg" data-testid="ai-assistant-reply">
          {assistantReply}
        </p>
      )}
      {missingQuestions.length > 0 && (
        <div className="space-y-1 rounded-xl border border-line bg-surface px-3 py-2" data-testid="ai-missing-questions">
          <p className="text-[11px] font-extrabold text-fg">Still needed:</p>
          <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted">
            {missingQuestions.map((q, i) => <li key={i}>{q}</li>)}
          </ul>
        </div>
      )}

      {/* Live Draft Preview Card */}
      <div className="space-y-2 rounded-2xl border border-brand/30 bg-surface p-3" data-testid="event-draft-preview">
        <div className="flex items-center justify-between gap-2">
          <p className="overline">Draft Preview</p>
          <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-bold text-brand">Not published</span>
        </div>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
          <dt className="text-muted">Title</dt><dd className="truncate font-bold text-fg" data-testid="draft-preview-title">{draft.title || '—'}</dd>
          <dt className="text-muted">Venue</dt><dd className="truncate font-bold text-fg" data-testid="draft-preview-court">{draft.court_name || '—'}</dd>
          <dt className="text-muted">Date &amp; time</dt><dd className="font-bold text-fg" data-testid="draft-preview-date">{draft.event_date ? draft.event_date.replace('T', ' · ') : '—'}</dd>
          <dt className="text-muted">Team entry</dt><dd className="font-bold text-fg" data-testid="draft-preview-team-fee">{formatNaira(draft.team_fee_ngn)} flat / team</dd>
          <dt className="text-muted">Roster</dt><dd className="font-bold text-fg" data-testid="draft-preview-roster">{draft.male_min_players}–{draft.male_max_players} players · coach in cap</dd>
          <dt className="text-muted">Divisions</dt>
          <dd className="font-bold text-fg" data-testid="draft-preview-division">
            {draft.gender_division
              ? divisionLabel(draft.gender_division) + ' · ' + (draft.male_team_count || '—') + 'M / ' + (draft.female_team_count || '—') + 'F teams'
              : '—'}
          </dd>
          <dt className="text-muted">Prize pool</dt><dd className="font-bold text-fg">{draft.prize_percent}% of team fees</dd>
          <dt className="text-muted">Tickets</dt>
          <dd className="font-bold text-fg" data-testid="draft-preview-tickets">
            {formatNaira(draft.ticket_tiers.SPECTATOR_REG)} / {formatNaira(draft.ticket_tiers.SPECTATOR_VIP)} / {formatNaira(draft.ticket_tiers.SNACK_PACK)}
          </dd>
          <dt className="text-muted">Ticket caps</dt>
          <dd className="font-bold text-fg tabular-nums">{draft.ticket_cap_reg} / {draft.ticket_cap_vip} / {draft.ticket_cap_snack}</dd>
        </dl>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            data-testid="ai-apply-draft"
            onClick={() => { onApplyToForm(draft); setNotice('Draft applied to the form below. Review the fields before launching.') }}
            className="btn-secondary min-h-10 text-xs"
          >
            Apply to Form
          </button>
          <button
            type="button"
            data-testid="ai-launch-draft"
            onClick={() => setConfirmLaunch(true)}
            className="btn-brand min-h-10 text-xs"
          >
            Launch Event
          </button>
        </div>
        {confirmLaunch && (
          <div className="space-y-2 rounded-xl border border-brand/40 bg-brand-soft/60 p-3" data-testid="ai-launch-confirm">
            <p className="text-xs font-extrabold text-fg">Launch this event now?</p>
            <p className="text-[11px] text-muted">This publishes the draft as a live event with registration open. AI never auto-publishes — confirm to continue.</p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" data-testid="ai-launch-cancel" disabled={launching} onClick={() => setConfirmLaunch(false)} className="btn-ghost min-h-10 text-xs">
                Cancel
              </button>
              <button type="button" data-testid="ai-launch-confirm-btn" disabled={launching} onClick={() => void handleConfirmLaunch()} className="btn-brand min-h-10 text-xs">
                {launching ? 'Launching…' : 'Confirm & Launch'}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
