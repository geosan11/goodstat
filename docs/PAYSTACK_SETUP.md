# Paystack setup (₦2,000/month recurring)

Goodstat Pro is billed at **₦2,000/month** (`200000` kobo, `NGN`) via Paystack Subscriptions.

## 1. Create the recurring plan in Paystack
1. Paystack Dashboard → **Plans** → **New Plan**.
2. Name: `Goodstat Pro Monthly`.
3. Amount: `2000` NGN (200,000 kobo), Interval: **Monthly**.
4. Copy the generated plan code (e.g. `PLN_xxxxxxxxxxxx`).

## 2. Configure Vercel environment variables
In Vercel → Project → Settings → Environment Variables (Production + Preview, server-only):
- `PAYSTACK_SECRET_KEY`: your Paystack secret key (`sk_test_...` or `sk_live_...`)
- `PAYSTACK_PLAN_CODE`: the `PLN_...` plan code from step 1
- `SUPABASE_URL`: your Supabase project URL
- `SUPABASE_SERVICE_ROLE_KEY`: Supabase `service_role` key (required so the webhook can update `profiles.subscription_status`)

Never expose `PAYSTACK_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY` in `VITE_*` browser variables.

## 3. Configure the Paystack webhook
1. Paystack Dashboard → **Settings** → **API Keys & Webhooks**.
2. Webhook URL: `https://<your-vercel-domain>/api/paystack/webhook`.
3. The handler verifies `x-paystack-signature` using HMAC-SHA512 + `crypto.timingSafeEqual` against `PAYSTACK_SECRET_KEY`.
4. Handled events:
   - `charge.success` / `subscription.create` → `subscription_status = 'active'`, `plan_tier = 'pro'`
   - `subscription.disable` / `subscription.not_renew` → `subscription_status = 'canceled'`, `plan_tier = 'free'`
   - `invoice.payment_failed` → `subscription_status = 'past_due'`, `plan_tier = 'free'`

## 4. Free tier vs Pro gating
- Free accounts can log up to **2 test games** (`FREE_GAME_LIMIT = 2`).
- Logging beyond 2 games and viewing full game history require `profiles.subscription_status === 'active'`.
- Database triggers (`0002_phase2_billing_and_team_remove.sql`) block regular authenticated users from modifying billing columns directly.
