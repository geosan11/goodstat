# Runbook: payments stuck at "pending" / plan not upgraded

Applies to Paystack payments in goodstat (Hooper Pro & Organizer plans, event tickets, player
registration passes, team registrations). Payments are verified in **two** places:

1. **Webhook** — `POST /api/paystack/webhook` (HMAC-verified, idempotent via `paystack_webhook_events`).
2. **Return-page verification** — `/profile?billing=callback` and `/events/:id?payment=callback`
   call `POST /api/paystack/verify`, which asks Paystack `GET /transaction/verify/:reference`
   directly and settles through the same idempotent code path. This covers missed/delayed webhooks.

Every checkout now gets a goodstat reference (`gs_<32 hex>`) stored in `public.paystack_checkouts`
before redirecting to Paystack, so pending payments are easy to find and reconcile.

## 1. First: check server configuration

Open (GET) in a browser or curl:

```
https://goodstat.vercel.app/api/paystack/health
```

`ok: true` means `PAYSTACK_SECRET_KEY` is set, `SUPABASE_SERVICE_ROLE_KEY` is a real
service-role key, and the `billing_settings` + `paystack_webhook_events` tables exist.
`problems[]` lists anything missing (env vars, migrations `0016`/`0024`, plan codes, `APP_URL`).
The endpoint only returns booleans/origins — never secret values.

If only `supabase_service_role_key_valid: false`, the key in Vercel is an anon/publishable key;
replace it with the `service_role` secret (Supabase → Project Settings → API) and redeploy.

## 2. Sync the database

Apply migrations through `0032_editable_event_ticket_prices.sql`. Specifically `0027` adds
`paystack_checkouts`, `paystack_payment_anomalies`, `paystack_credit_grants` and the
`increment_organizer_event_credits` RPC; `0028` adds multi-ticket orders/stock caps; `0029` adds event archive/delete guards; `0030` adds merch variants + marketplace orders/pickup; `0031` locks the ₦30,000 team fee and 7–10 roster rules; `0032` adds per-event editable ticket prices. Migrations `0016`, `0024`, `0025`, `0026` must also be applied.

## 3. Reconcile pending checkouts

Run locally with **production** env vars exported in your shell (never commit them):

```bash
SUPABASE_URL=https://<project>.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=<service_role secret> \
PAYSTACK_SECRET_KEY=sk_live_... \
npm run reconcile                 # dry run: prints what it WOULD do
```

Then apply:

```bash
... npm run reconcile -- --apply
```

Options:

| Flag | Effect |
| --- | --- |
| `--reference=gs_...` | Only check one reference (works even without a `paystack_checkouts` row, e.g. older Paystack-generated references from before migration 0027) |
| `--min-age-minutes=30` | How old an unpaid checkout must be before it is marked `abandoned` (default 120) |
| `--help` | Usage |

What `--apply` does:

- **Paid at Paystack** (status `success`, NGN, amount > 0): settles through the exact same
  `processPaystackEventPayload` used by the webhook — subscription activated, ticket issued,
  registration/team marked paid — then marks the checkout `completed`. Idempotent: re-running
  is a no-op (webhook event key claimed once).
- **Not paid** and older than `--min-age-minutes`: marks the checkout `abandoned` only.
  No tickets/registrations/profiles are touched or deleted.
- **Underpaid / mismatched / duplicate**: printed as `FLAG`, left for manual review.

Without the script, a signed-in user returning from Paystack can also tap through the callback
page again (the verify endpoint settles their own payment, checked against `metadata.user_id`).

## 4. Check anomalies (duplicate / underpaid / refund-required)

```sql
select reference, product, reason, user_id, amount_kobo, created_at, metadata
from public.paystack_payment_anomalies
where resolved_at is null
order by created_at desc;
```

Common reasons:

- `already_paid` — a second successful charge for an already-paid ticket/team/registration → refund the duplicate.
- `division_full_refund_required` — team paid but the division filled before confirmation → refund or move division.
- `registration_refunded` / `amount_mismatch` — charge arrived for a refunded/underpaid item → review.

Mark handled rows with `update public.paystack_payment_anomalies set resolved_at = now() where ...`.

## 5. Verify the webhook dashboard setting

Paystack Dashboard → Settings → API Keys & Webhooks → Webhook URL must be:

```
https://goodstat.vercel.app/api/paystack/webhook
```

(live mode for live keys, test mode for `sk_test_...`). The handler returns `500` on transient
database failures so Paystack retries (the idempotency claim is released first); permanent
business refusals return `200` so Paystack stops retrying.

## 6. Local tests (never against production)

```bash
npx vitest run api/        # webhook, verify, health, checkout, raw-body, timeout tests
npm run build
```
