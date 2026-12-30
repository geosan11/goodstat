# Paystack setup on Vercel (NGN Freemium + Events)

GoodStat deploys **only on Vercel** (static SPA + `api/` serverless functions).
Billing logic lives in one place: `api/_lib/paystack.ts`, called by
`api/paystack/initialize.ts` and `api/paystack/webhook.ts`.
Vercel is the sole hosting/serverless target.

## 1. Plans & server-side price catalog

All prices are resolved **server-side** in `api/_lib/paystack.ts` (`PLAN_CATALOG`, `EVENT_TICKET_PRICES_KOBO`,
and the `event_registrations` / `event_team_registrations` DB rows). Client-supplied amounts are ignored.

| Offer code | Group | Price | Billing |
| --- | --- | --- | --- |
| `hooper_pro_monthly` | Hooper Pro | ₦1,500 / month (150,000 kobo) | Recurring (Paystack plan code) |
| `hooper_pro_quarterly` | Hooper Pro | ₦4,000 / 3 months (400,000 kobo) | One-time 90-day pass |
| `hooper_pro_yearly` | Hooper Pro | ₦12,000 / year (1,200,000 kobo) | One-time 365-day pass |
| `organizer_event_pass` | Organizer | ₦10,000 / event (1,000,000 kobo) | One-time (+1 event credit) |
| `organizer_pro_monthly` | Organizer | ₦15,000 / month (1,500,000 kobo) | Recurring (Paystack plan code) |

Event products initialized through the same endpoint:

| `product` | Price source | Metadata sent to Paystack |
| --- | --- | --- |
| `event_ticket` single (`SPECTATOR_REG` ₦1,000 / `SPECTATOR_VIP` ₦2,500 / `SNACK_PACK` ₦2,000, optional +₦2,000 snack add-on) | `EVENT_TICKET_PRICES_KOBO` in `api/_lib/paystack.ts` | `product`, `event_id`, `ticket_type`, `attendee_name`, `attendee_email`, `amount_ngn`, `has_snack_pack`, `user_id` |
| `event_ticket` multi (`items:[{tier,qty}]`, up to 10 per tier / 3 tiers) | `EVENT_TICKET_PRICES_KOBO` + atomic stock RPC `reserve_event_ticket_order` | `product`, `event_id`, `items`, `order_id`, `amount_ngn`, `user_id` |
| `event_ticket` (`TEAM` = event registration pass) | `event_registrations.amount_ngn` (ownership verified) | above + `registration_id` |
| `event_team_registration` | `event_team_registrations.amount_ngn` (flat ₦30,000 per team) + division-room eligibility RPC | `product`, `registration_id`, `event_id`, `user_id` |
| `marketplace_order` (multi-item cart) | DB `marketplace_listings.price_ngn` per line (never client prices) | `product`, `order_id`, `items` (listing/variant/qty/price), `buyer_name`, `pickup_note`, optional `event_id`, `user_id` |

### Multi-ticket initialize payload

```json
{
  "product": "event_ticket",
  "eventId": "<event uuid>",
  "items": [
    { "tier": "SPECTATOR_REG", "qty": 2 },
    { "tier": "SPECTATOR_VIP", "qty": 1 }
  ]
}
```

The server reserves stock atomically (30-minute pending TTL, max 10 per tier per order) and, after
webhook/verify settlement, issues one HMAC QR pass per unit grouped by `order_id`. Stock counts
issued tickets plus live pending reservations per tier against the event caps
(`ticket_cap_reg` / `ticket_cap_vip` / `ticket_cap_snack`).

### Marketplace order initialize payload

```json
{
  "product": "marketplace_order",
  "eventId": "<optional event uuid>",
  "buyerName": "Ada",
  "pickupNote": "Gate 2 after 6pm",
  "items": [
    { "itemId": "<listing uuid>", "variantId": "size-m", "qty": 2 },
    { "itemId": "<listing uuid>", "qty": 1 }
  ]
}
```

Rules enforced server-side in `api/_lib/paystack.ts` and `reserve_marketplace_order_items`:
all lines must belong to the same seller (`MULTI_SELLER_CART` if mixed), max 10 lines, max 20 per
line, max 50 total units; duplicate listing+variant lines are merged; prices and variant stock come
from the database; stock is decremented atomically under row locks. Settlement creates a paid
`marketplace_orders` row storing the exact `items`, `pickup_note` and optional `event_id`. The buyer
receives a fulfillment QR (`GSM|<orderId>|<reference>`) showing every line/variant/size; the seller
scans it in Marketplace to mark the order picked up (`redeem_marketplace_order`).

### Recurring plan codes (`billing_settings`)

The two recurring offers (`hooper_pro_monthly`, `organizer_pro_monthly`) attach a Paystack `plan` code.
It is read **on every request** from the single-row `public.billing_settings` table
(migration `0024_billing_settings.sql`), falling back to environment variables if the table read fails:

```sql
-- Supabase SQL editor (service_role only; clients cannot read or write this table)
update public.billing_settings
set hooper_monthly_plan_code = 'PLN_xxxxxxxxxxxx',      -- Paystack plan for ₦1,500 / month
    organizer_monthly_plan_code = 'PLN_yyyyyyyyyyyy'    -- Paystack plan for ₦15,000 / month
where id = 1;
```

The plan codes you create in Paystack **must match the amounts above** (₦1,500 and ₦15,000), otherwise
Paystack can reject the checkout for an amount/plan mismatch. If no plan code is configured, the
checkout still works as a one-time charge of the same amount and the webhook still activates the tier.

## 2. Vercel environment variables

Set these in **Vercel → Project → Settings → Environment Variables** for Production (and Preview if needed), then **redeploy** (Vite inlines `VITE_*` at build time).

Client (public, inlined into the browser bundle):

| Variable | Purpose |
| --- | --- |
| `VITE_SUPABASE_URL` | Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Supabase anon/publishable key |

Server-only (never prefix with `VITE_`, never expose to the browser):

| Variable | Purpose |
| --- | --- |
| `PAYSTACK_SECRET_KEY` | `sk_test_...` or `sk_live_...` from Paystack dashboard |
| `SUPABASE_URL` | Supabase project URL (falls back to `VITE_SUPABASE_URL`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Used by webhook/init to verify users, read event/registration prices, issue tickets, confirm team payments, and write billing columns |
| `PAYSTACK_PLAN_HOOPER_MONTHLY` | Optional fallback for the ₦1,500/mo plan code (used if `billing_settings` has none) |
| `PAYSTACK_PLAN_ORGANIZER_MONTHLY` | Optional fallback for the ₦15,000/mo plan code |
| `PAYSTACK_PLAN_CODE` | Legacy fallback for the Hooper monthly plan only |
| `APP_URL` | Canonical app origin, e.g. `https://goodstat.vercel.app` — allowlisted for Paystack `callback_url` |
| `VERCEL_URL` | Injected automatically by Vercel; also allowlisted for `callback_url` |
| `AI_PROVIDER` | Optional, `deepseek` (default) or `gemini` — selects the Event-Launch AI provider |
| `DEEPSEEK_API_KEY` | Server-only DeepSeek API key (primary provider for `/api/ai/extract-form`) |
| `DEEPSEEK_MODEL` | Optional model override, default `deepseek-chat` |
| `GEMINI_API_KEY` | Server-only Google Gemini key (standby provider; `GOOGLE_API_KEY` accepted as fallback) |
| `GEMINI_MODEL` | Optional model override, default `gemini-2.0-flash` |

`callback_url` origins are restricted to `APP_URL` and `VERCEL_URL` (plus localhost when
`NODE_ENV !== 'production'`). Any other host is replaced by the allowlisted origin.

AI keys are read only in Vercel Functions (`api/ai/extract-form.ts` → `api/_lib/ai.ts`). They must
never be prefixed with `VITE_` and are never sent to the browser. When no AI key is configured the
chatbot still appears inside `+ Launch Event` but falls back to manual form entry with a friendly
"unavailable" reply. If DeepSeek is missing but Gemini is present, Gemini is used automatically;
setting `AI_PROVIDER=gemini` prefers Gemini when its key is present (falling back to DeepSeek).

## 3. Supabase migrations & keys

Apply **all** migrations in order through `0032_editable_event_ticket_prices.sql`, specifically:

- `0002_phase2_billing_and_team_remove.sql` — billing columns + service-role protection trigger
- `0016_freemium_tiers.sql` — Freemium entitlement columns + `paystack_webhook_events` idempotency table
- `0017_tournament_day_features.sql` — `tickets` table (HMAC payload columns)
- `0024_billing_settings.sql` — `billing_settings` row for plan codes
- `0025_event_team_registrations.sql` — `event_team_registrations` + `confirm_event_team_payment` RPC
- `0026_event_division_roster_limits.sql` — division roster caps
- `0027_paystack_settlement_hardening.sql` — `paystack_checkouts`, `paystack_payment_anomalies`,
  `paystack_credit_grants`, `increment_organizer_event_credits` RPC
- `0028_multi_ticket_orders.sql` — `event_ticket_orders`, `tickets.order_id`, ticket caps and
  `reserve_event_ticket_order` / `complete_event_ticket_order` RPCs
- `0029_event_archive_and_delete_guard.sql` — `events.archived_at`, delete guard trigger + policies,
  `archive_event` / `event_has_paid_or_logged` RPCs
- `0030_merch_variants_and_marketplace_orders.sql` — marketplace variants/fulfillment metadata,
  `marketplace_orders`, multi-item reserve/complete/redeem RPCs
- `0031_team_fee_and_roster_rules.sql` — locked 7–10 player roster, coach always counts toward
  the cap, flat ₦30,000 team entry defaults
- `0032_editable_event_ticket_prices.sql` — per-event ticket prices (`ticket_price_reg_ngn`,
  `ticket_price_vip_ngn`, `ticket_price_snack_ngn`) editable by the host

Verify in the SQL editor:

```sql
select * from public.billing_settings;
-- expect columns plan_code, pro_expires_at, organizer_status, organizer_expires_at,
-- organizer_event_credits on public.profiles, and table public.paystack_webhook_events
```

## 4. Paystack dashboard

1. **Plans → New Plan** (only needed for recurring offers):
   - `Hooper Pro Monthly` — ₦1,500, interval Monthly → copy plan code
   - `Organizer Pro Monthly` — ₦15,000, interval Monthly → copy plan code
   - Store the codes in `billing_settings` (or env vars above).
2. **Settings → API Keys & Webhooks**:
   - Copy the secret key into `PAYSTACK_SECRET_KEY` on Vercel.
   - Webhook URL: `https://goodstat.vercel.app/api/paystack/webhook`
   - The handler verifies `x-paystack-signature` with HMAC-SHA512 (`timingSafeEqual`) over the **raw unparsed body**.
3. Paystack automatically sends `charge.success`, `subscription.create`, `subscription.disable`,
   `subscription.not_renew`, `invoice.payment_failed`.

### Webhook processing guarantees (`api/_lib/paystack.ts`)

- Signature verified over raw bytes on every request.
- Subscription events: strict plan resolution (`metadata.plan_code` or `plan.plan_code` mapped via `billing_settings`/env),
  NGN currency, `amount >= offer.amountKobo` on `charge.success`, atomic idempotency via
  `paystack_webhook_events` (`event_key`), and out-of-order protection against `profiles.subscription_updated_at`.
- Event products (`event_ticket`, `event_team_registration`): `charge.success` only, NGN only,
  server-derived minimum amount (ticket catalog / DB registration row), reference-scoped
  `paystack_webhook_events` idempotency, and monotonic payment state (refunded / already-paid charges are ignored).
- One-time Hooper passes stack remaining days; recurring activation clears `pro_expires_at`.
- Organizer event pass credits increment by 1 per verified charge.

## 5. Verification, diagnostics & reconciliation

- **Health endpoint**: `GET https://goodstat.vercel.app/api/paystack/health` returns safe booleans
  (`paystack_secret_key_mode`, `supabase_service_role_key_valid`, `billing_settings_table`,
  `webhook_events_table`, plan-code presence, `webhook_url`) and a `problems[]` list — never secrets.
- **Verify endpoint**: `POST /api/paystack/verify` (Bearer Supabase session, body `{ reference }`)
  calls Paystack `GET /transaction/verify/:reference`, checks NGN + amount + reference +
  `metadata.user_id === signed-in user`, and settles through the same idempotent processor as the
  webhook. Both callback pages (`/profile?billing=callback`, `/events/:id?payment=callback`) call it
  automatically, so a missed/delayed webhook no longer leaves a paid customer stuck.
- **Own references & checkouts**: every checkout gets a `gs_<32 hex>` reference recorded in
  `public.paystack_checkouts` (migration `0027_paystack_settlement_hardening.sql`) before redirect.
- **Anomalies**: duplicate/underpaid/refund-required charges are logged to
  `public.paystack_payment_anomalies` (e.g. `already_paid`, `division_full_refund_required`,
  `amount_mismatch`) instead of being silently dropped.
- **Atomic credits**: organizer event-pass credits are granted through
  `increment_organizer_event_credits(p_user_id, p_delta, p_event_key)` (idempotent per webhook
  event key, service_role only).
- **Multi-ticket & marketplace orders**: `/api/paystack/initialize` also accepts `product:'event_ticket'` with `items:[{tier,qty}]` (atomic stock RPC `reserve_event_ticket_order` / `complete_event_ticket_order`, one HMAC pass per unit grouped by `order_id`) and `product:'marketplace_order'` with `items:[{itemId, variantId?, qty}]` (legacy single `{ itemId, variantId?, qty }` still accepted and normalized; atomic variant stock RPC `reserve_marketplace_order_items` / `complete_marketplace_order`, pickup QR `GSM|<orderId>|<reference>` redeemed via `redeem_marketplace_order`).
- **Reconcile**: `npm run reconcile` (dry run) / `npm run reconcile -- --apply` (with
  `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PAYSTACK_SECRET_KEY` exported) verifies pending
  checkouts with Paystack and settles them. See [RUNBOOK-pending-payments.md](./RUNBOOK-pending-payments.md).

## 6. Verification steps

### Test mode

1. Use `sk_test_...` in `PAYSTACK_SECRET_KEY` and redeploy.
2. **Subscription**: sign in → Profile → View Plans & Upgrade → pay with Paystack test card
   (`4084 0840 8408 4081`, any future expiry, CVV `408`, PIN `0000`, OTP `123456`).
3. Confirm return to `/profile?billing=callback` shows "Confirming your upgrade…" and that
   `profiles` then has `subscription_status = 'active'` / `plan_tier = 'pro'` (or organizer credits).
   The callback page calls `/api/paystack/verify`, so this works even if the webhook is delayed.
4. **Event ticket**: open an event → Spectator/VIP/Snack → pay → webhook issues a `tickets` row
   (`issuance_source = 'paystack_verified'`) and the QR pass appears after sync.
5. **Multi-ticket**: under an event's banner choose Spectator Tickets & Fuel Pack → set tier
   quantities → pay → each unit gets its own QR pass grouped by `order_id`; remaining counts update.
6. **Event registration pass**: register for a paid event → "Pay ₦X with Paystack" → webhook issues
   the TEAM ticket and marks `event_registrations.payment_status = 'paid'`.
7. **Team registration**: create a team in a division → "Pay ₦30,000 with Paystack" → webhook calls
   `confirm_event_team_payment` and marks `event_team_registrations.payment_status = 'paid'`.
   Roster is 7–10 players and the coach counts toward the cap.
8. **Marketplace**: add one or more items/variants to the cart (same seller) → buy → webhook
   completes the `marketplace_orders` row → buyer sees pickup QR for every line; seller scans it.
9. **Event-Launch AI**: inside `+ Launch Event` paste notes → "Extract with AI" → review Draft
   Preview → Apply to Form → Launch Event. With no AI keys set the form still works manually.
10. Check `paystack_webhook_events` rows exist for each reference and Vercel function logs for errors.

### Live mode

1. Replace `PAYSTACK_SECRET_KEY` with `sk_live_...`, set live plan codes in `billing_settings`,
   confirm the webhook URL in live mode, and redeploy.
2. Run a small real charge and confirm the same DB outcomes above.

## 7. Free tier vs paid gating

- Core Quick-Log pickup tracking, unlimited game history, 2-screen Player Card and 9:16 Share Cards stay free forever.
- Entitlements are read from the synced `profiles` row: `isHooperProActive(profile)` and `isOrganizerActive(profile)` in `src/lib/plans.ts`.
- Clients cannot modify billing columns: `profiles_protect_billing_columns` and `profiles_force_free_billing_on_insert` triggers reject any non-`service_role` change (migrations `0002` + `0016`).
