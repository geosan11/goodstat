export interface PaystackVerifyResult {
  ok: boolean
  paid?: boolean
  updated?: boolean
  duplicate?: boolean
  reason?: string
  product?: string
  ticketId?: string | null
  registrationId?: string | null
  error?: string
  notConfigured?: boolean
}

/**
 * Confirms a Paystack reference server-side (covers missed/delayed webhooks).
 * The server verifies with Paystack, checks ownership and settles idempotently.
 */
export async function verifyPaystackPayment(
  accessToken: string | null,
  reference: string | null | undefined,
): Promise<PaystackVerifyResult> {
  if (!accessToken) return { ok: false, error: 'Sign in first to confirm this payment.' }
  if (!reference || !reference.trim()) return { ok: false, error: 'Missing payment reference.' }
  try {
    const res = await fetch('/api/paystack/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken },
      body: JSON.stringify({ reference: reference.trim() }),
    })
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok) {
      return {
        ok: false,
        notConfigured: res.status === 503,
        error: typeof data.error === 'string' ? data.error : 'Could not verify payment.',
      }
    }
    return {
      ok: true,
      paid: data.paid !== false,
      updated: data.updated === true,
      duplicate: data.duplicate === true,
      reason: typeof data.reason === 'string' ? data.reason : undefined,
      product: typeof data.product === 'string' ? data.product : undefined,
      ticketId: typeof data.ticket_id === 'string' ? data.ticket_id : null,
      registrationId: typeof data.registration_id === 'string' ? data.registration_id : null,
    }
  } catch {
    return { ok: false, error: 'Network error contacting verification endpoint. Check your connection.' }
  }
}
