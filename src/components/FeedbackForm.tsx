import { useState, type FormEvent } from 'react'
import { useLocation } from 'react-router-dom'
import { FEEDBACK_MAX_LENGTH, saveFeedbackLocal } from '../db/dexie'
import { getDeviceId } from '../lib/analytics'
import { useAuth } from '../auth/AuthProvider'
import type { FeedbackCategory } from '../lib/types'

const CATEGORIES: { value: FeedbackCategory; label: string }[] = [
  { value: 'experience', label: 'My experience' },
  { value: 'feature_request', label: 'Feature request' },
  { value: 'bug', label: 'Something broke' },
]

/** Lightweight offline-first feedback: writes to Dexie and queues for batched sync. */
export function FeedbackForm() {
  const { user } = useAuth()
  const location = useLocation()
  const [category, setCategory] = useState<FeedbackCategory>('experience')
  const [message, setMessage] = useState('')
  const [msg, setMsg] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!message.trim()) { setMsg('Write a short message first.'); return }
    await saveFeedbackLocal({
      user_id: user?.id ?? null,
      device_id: getDeviceId(),
      category,
      message,
      page_context: location.pathname,
    })
    setMessage('')
    setMsg('Thanks! Feedback saved on this device and sent on the next sync.')
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="card space-y-3" data-testid="feedback-form" aria-label="Feedback">
      <div>
        <h2 className="font-bold">Send feedback</h2>
        <p className="text-xs text-muted">Tell us how logging went or what you want next. Works offline.</p>
      </div>
      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Feedback category">
        {CATEGORIES.map((c) => (
          <button key={c.value} type="button" role="radio" aria-checked={category === c.value}
            onClick={() => setCategory(c.value)}
            className={'min-h-11 rounded-xl border px-2 text-xs font-bold ' + (category === c.value ? 'border-fg bg-fg text-bg' : 'border-line bg-surface text-fg')}>
            {c.label}
          </button>
        ))}
      </div>
      <textarea className="input min-h-24" aria-label="Feedback message" placeholder="Your feedback"
        maxLength={FEEDBACK_MAX_LENGTH} value={message} onChange={(e) => setMessage(e.target.value)} />
      <button type="submit" className="btn min-h-11 w-full text-sm">Send feedback</button>
      {msg && <p role="status" className="text-sm">{msg}</p>}
    </form>
  )
}
