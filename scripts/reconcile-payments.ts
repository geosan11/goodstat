/**
 * scripts/reconcile-payments.ts
 *
 * Finds goodStat Paystack checkouts still marked PENDING (in paystack_checkouts),
 * asks Paystack what really happened, and settles paid ones through the same
 * idempotent processor the webhook uses. Dry-run by default: prints what it WOULD do.
 *
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... PAYSTACK_SECRET_KEY=... \
 *     npm run reconcile
 *
 *   npm run reconcile -- --reference=gs_abc123...   # one reference only
 *   npm run reconcile -- --apply                    # actually settle / expire
 *   npm run reconcile -- --min-age-minutes=30       # only checkouts older than this
 *
 * What --apply does
 *   - Paystack reports success (NGN, amount > 0): settle via processPaystackEventPayload
 *     (subscriptions, event tickets, team registrations; idempotent on webhook event_key)
 *     and mark the checkout completed.
 *   - Not paid and older than --min-age-minutes: mark the checkout abandoned (no data deleted,
 *     no balances/tickets/registrations touched).
 *   - Underpaid / mismatched / duplicate: left for manual review (see paystack_payment_anomalies).
 */

import { createClient } from '@supabase/supabase-js'
import {
  PAYSTACK_CURRENCY,
  PAYSTACK_REFERENCE_RE,
  createSupabaseWebhookStore,
  fetchPaystackVerification,
  isServiceRoleKey,
  processPaystackEventPayload,
  synthesizeVerifiedChargePayload,
  type PaystackEnv,
} from '../api/_lib/paystack.ts'

const args = process.argv.slice(2)
const APPLY = args.includes('--apply')
const refArg = args.find((a) => a.startsWith('--reference=') || a.startsWith('--ref='))
const ONLY_REF = refArg ? refArg.slice(refArg.indexOf('=') + 1).trim() : null
const minAgeArg = args.find((a) => a.startsWith('--min-age-minutes='))
const MIN_AGE_MIN = Number(minAgeArg ? minAgeArg.slice(minAgeArg.indexOf('=') + 1) : 120)

if (args.includes('--help') || args.includes('-h')) {
  console.log('Usage: npm run reconcile -- [--apply] [--reference=gs_...] [--min-age-minutes=120]')
  process.exit(0)
}

interface CheckoutRow {
  reference: string
  user_id: string
  product: string
  product_ref: string | null
  amount_kobo: number
  status: string
  created_at: string
  metadata: Record<string, unknown> | null
}

const env = process.env as PaystackEnv
const supabaseUrl = env.SUPABASE_URL ?? env.VITE_SUPABASE_URL
const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY

if (!env.PAYSTACK_SECRET_KEY || !supabaseUrl || !isServiceRoleKey(serviceRoleKey)) {
  console.error('Missing or invalid environment. Required:')
  console.error('  SUPABASE_URL (or VITE_SUPABASE_URL)')
  console.error('  SUPABASE_SERVICE_ROLE_KEY (the service_role secret, not anon)')
  console.error('  PAYSTACK_SECRET_KEY (sk_test_... or sk_live_...)')
  process.exit(1)
}

const sb = createClient(supabaseUrl, serviceRoleKey!, { auth: { persistSession: false, autoRefreshToken: false } })
const store = createSupabaseWebhookStore(supabaseUrl, serviceRoleKey!)

async function loadTargets(): Promise<Array<{ reference: string; row: CheckoutRow | null }>> {
  if (ONLY_REF) {
    const { data, error } = await sb.from('paystack_checkouts').select('*').eq('reference', ONLY_REF).maybeSingle()
    if (error) throw new Error(error.message)
    return [{ reference: ONLY_REF, row: (data as CheckoutRow | null) ?? null }]
  }
  const cutoff = new Date(Date.now() - MIN_AGE_MIN * 60_000).toISOString()
  const { data, error } = await sb
    .from('paystack_checkouts')
    .select('*')
    .eq('status', 'pending')
    .lt('created_at', cutoff)
    .order('created_at', { ascending: true })
    .limit(200)
  if (error) throw new Error(error.message)
  return ((data ?? []) as CheckoutRow[]).map((row) => ({ reference: row.reference, row }))
}

async function markCheckout(reference: string, status: 'completed' | 'abandoned') {
  if (!APPLY) return
  const now = new Date().toISOString()
  await sb
    .from('paystack_checkouts')
    .update(status === 'completed'
      ? { status, completed_at: now, updated_at: now }
      : { status, updated_at: now })
    .eq('reference', reference)
    .eq('status', 'pending')
}

async function main() {
  const targets = await loadTargets()
  if (targets.length === 0) {
    console.log(`No pending checkouts older than ${MIN_AGE_MIN} minutes. Nothing to reconcile.`)
    return
  }
  if (!APPLY) console.log('DRY RUN — nothing will be changed. Re-run with --apply to settle.\n')

  let settled = 0
  let duplicates = 0
  let wouldSettle = 0
  let abandoned = 0
  let stillPending = 0
  let flagged = 0
  let errors = 0

  for (const { reference, row } of targets) {
    const owner = row?.user_id ?? null
    if (!PAYSTACK_REFERENCE_RE.test(reference)) {
      flagged++
      console.log(`SKIP   ${reference}: invalid reference format`)
      continue
    }
    const fetched = await fetchPaystackVerification(reference, env)
    if (!fetched.ok) {
      errors++
      console.log(`ERROR  ${reference}: ${JSON.stringify(fetched.result.body)}`)
      continue
    }
    const tx = fetched.tx
    const status = typeof tx.status === 'string' ? tx.status : 'unknown'
    const currency = typeof tx.currency === 'string' ? tx.currency.trim().toUpperCase() : ''
    const amountKobo = typeof tx.amount === 'number' && Number.isFinite(tx.amount) ? tx.amount : 0
    const metadata = (tx.metadata && typeof tx.metadata === 'object' ? tx.metadata : {}) as Record<string, unknown>
    const product = typeof metadata.product === 'string' ? metadata.product : (row?.product ?? 'unknown')
    const metaUser = typeof metadata.user_id === 'string' ? metadata.user_id : ''

    const paid = status === 'success' && currency === PAYSTACK_CURRENCY && amountKobo > 0
    if (!paid) {
      const ageMs = row ? Date.now() - Date.parse(row.created_at) : Infinity
      if (ageMs > MIN_AGE_MIN * 60_000) {
        abandoned++
        console.log(`${APPLY ? 'ABANDON' : 'WOULD ABANDON'} ${reference} [${product}] paystack=${status} currency=${currency || '?'}`)
        await markCheckout(reference, 'abandoned')
      } else {
        stillPending++
        console.log(`PENDING ${reference} [${product}] paystack=${status} (too recent to abandon)`)
      }
      continue
    }

    if (owner && metaUser && metaUser !== owner) {
      flagged++
      console.log(`FLAG   ${reference} [${product}]: metadata.user_id (${metaUser}) does not match checkout owner (${owner})`)
      continue
    }
    if (row && Math.round(amountKobo) < row.amount_kobo) {
      flagged++
      console.log(`FLAG   ${reference} [${product}]: underpaid ${amountKobo} kobo < expected ${row.amount_kobo} kobo`)
      continue
    }

    if (!APPLY) {
      wouldSettle++
      console.log(`${'WOULD SETTLE'} ${reference} [${product}] paystack=success amount=${Math.round(amountKobo / 100)} NGN`)
      continue
    }

    const payload = synthesizeVerifiedChargePayload(tx, reference, null)
    const result = await processPaystackEventPayload({ payload, env, store })
    const body = result.body
    if (result.status >= 400) {
      errors++
      console.log(`ERROR  ${reference}: settle failed ${JSON.stringify(body)}`)
      continue
    }
    if (body.duplicate) {
      duplicates++
      console.log(`DUPLICATE ${reference} [${product}] already settled`)
      await markCheckout(reference, 'completed')
    } else if (body.updated) {
      settled++
      console.log(`SETTLED ${reference} [${product}] ${JSON.stringify({
        plan_code: body.plan_code,
        ticket_id: body.ticket_id,
        registration_id: body.registration_id,
      })}`)
      await markCheckout(reference, 'completed')
    } else {
      flagged++
      console.log(`FLAG   ${reference} [${product}] not applied: ${JSON.stringify(body)}`)
    }
  }

  console.log(
    `\nSummary${APPLY ? '' : ' (dry run)'}: settled=${settled} duplicates=${duplicates} wouldSettle=${wouldSettle} ` +
    `abandoned=${abandoned} pending=${stillPending} flagged=${flagged} errors=${errors}`,
  )
  if (flagged > 0) {
    console.log('Check public.paystack_payment_anomalies for duplicate / underpaid / refund-required payments.')
  }
}

main().catch((err) => {
  console.error('Reconcile failed:', err instanceof Error ? err.message : err)
  process.exit(1)
})
