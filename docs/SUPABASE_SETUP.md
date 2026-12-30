# Supabase setup for goodstat

Status on 22 Dec 2026: **no Supabase project exists for goodstat yet.**

The Supabase organisation "Geosan Production" is on the free plan, which allows 2 active
projects. Both active slots are in use:

| Project | Status |
| --- | --- |
| EHI-MULTISYSTEMs Project | active |
| edgepoint | active |
| haulwey | paused |
| apparel-by-ezekiel | paused |

Creating another project would need a paid plan or pausing an existing project. Neither
was done. Once a slot is available (or George decides how to free one), follow these steps.

## 1. Create the project
1. Supabase dashboard → New project → name **goodstat**, region close to users (e.g. eu-west-1).
2. Use a strong database password and store it in a password manager, not in the repo.

## 2. Apply the schema
Apply **all** migrations in `supabase/migrations/` in numeric order, `0001` through
`0032_editable_event_ticket_prices.sql`. Every migration is idempotent and safe to re-run.

Option A, SQL editor: open **SQL Editor**, paste and run each migration file in order.

Option B, CLI:
```bash
npx supabase link --project-ref <goodstat-ref>
npx supabase db push
```

Highlights relevant to current features:
- `0028_multi_ticket_orders.sql` — multi-ticket stock/order RPCs and `tickets.order_id`.
- `0029_event_archive_and_delete_guard.sql` — archive-to-history + delete guard trigger/RLS.
- `0030_merch_variants_and_marketplace_orders.sql` — merch/food variants + `marketplace_orders`
  (multi-item reserve/complete/redeem RPCs).
- `0031_team_fee_and_roster_rules.sql` — flat ₦30,000 per team, roster 7–10, coach always counts.
- `0032_editable_event_ticket_prices.sql` — per-event editable Regular / VIP / Fuel Pack
  ticket prices (defaults ₦1,000 / ₦2,500 / ₦2,000).

## 3. Auth settings
- Authentication → Providers → Email: enabled. Keep "Confirm email" on.
- Authentication → URL Configuration: set Site URL to the Vercel URL and add it (and
  `http://localhost:5173`) to Redirect URLs, so magic links and sign-up confirmations return to the app.
- Magic links use the default email template.

## 4. Verify security
Run in the SQL editor:

```sql
-- RLS on every table (expect 0 rows)
select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;

-- anon-callable SECURITY DEFINER functions (expect 0 rows)
select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'EXECUTE');

-- no join code column (expect 0 rows)
select column_name from information_schema.columns
where table_schema = 'public' and column_name ilike '%join%code%';
```

Also check Advisors → Security for warnings.

The same checks run locally without any Supabase account: `npm run test:sql`
(in-memory Postgres via PGlite, running the migrations and RLS/RPC checks).

## 5. Connect the app
Copy Project Settings → API → Project URL and the anon/publishable key into:
- local: `.env.local` (gitignored) as `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`
- Vercel: Project → Settings → Environment Variables, for Production and Preview

Vite inlines these at build time, so redeploy after changing them.

Never expose the `service_role` key in the frontend. Paystack billing (subscriptions + event
tickets/team registrations + marketplace orders) runs only in Vercel serverless functions
(`api/paystack/*`) that hold the Paystack secret and the service role key. The Event-Launch AI
assistant also runs only in a Vercel Function (`api/ai/extract-form.ts`) with server-only
`DEEPSEEK_API_KEY` (primary) and `GEMINI_API_KEY`/`GOOGLE_API_KEY` (standby), optional
`AI_PROVIDER`, `DEEPSEEK_MODEL`, `GEMINI_MODEL`. Never prefix any server secret with `VITE_`.
See [PAYSTACK_SETUP.md](./PAYSTACK_SETUP.md) and `.env.example` for the full env var list.

## 6. Google OAuth ("Continue with Google")

The sign-in and sign-up screens show **Continue with Google**. The app calls
`supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin, queryParams: { prompt: 'select_account' } } })`.
Supabase needs a Google OAuth client before the button works; until then users see
"Google sign-in is not switched on for goodStat yet".

Project: `goodstat`, ref `cxqmlcuaplrgybarncfu`.

### Google Cloud
1. [Google Cloud Console](https://console.cloud.google.com/) → create or pick a project → **APIs & Services → OAuth consent screen** (Google Auth Platform → Branding/Audience). App name **goodStat**, support email, audience **External**, publish to production (or add test users while in testing).
2. **APIs & Services → Credentials → Create credentials → OAuth client ID** → Application type **Web application**.
3. **Authorized JavaScript origins**:
   - `https://goodstat.vercel.app`
   - `http://localhost:5173`
4. **Authorized redirect URIs** (the Supabase callback, not the app URL):
   - `https://cxqmlcuaplrgybarncfu.supabase.co/auth/v1/callback`
5. Copy the **Client ID** and **Client secret**.

### Supabase
1. Dashboard → project `goodstat` → **Authentication → Sign In / Providers → Google**: enable, paste the Client ID and Client secret, save.
2. **Authentication → URL Configuration**:
   - Site URL: `https://goodstat.vercel.app`
   - Redirect URLs: `https://goodstat.vercel.app/**`, `https://goodstat-*.vercel.app/**` (previews, optional), `http://localhost:5173/**`

### What happens after Google sign-in
- Supabase creates the `auth.users` row; the `handle_new_user` trigger creates the `profiles` row.
- The app pulls the profile, fills an empty display name / avatar from Google's `user_metadata` (`full_name`/`name`, `avatar_url`/`picture`) without overwriting existing values or unsynced local edits, then calls `claim_email_invites()` and syncs.
- OAuth errors returned in the URL (`?error=...&error_description=...` or `#error=...`) show a friendly message on the sign-in screen and are removed from the address bar.
