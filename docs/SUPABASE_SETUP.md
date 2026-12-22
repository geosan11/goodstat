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
Option A, SQL editor: open **SQL Editor**, paste the contents of
`supabase/migrations/0001_initial_schema.sql`, and run it. It is idempotent.

Option B, CLI:
```bash
npx supabase link --project-ref <goodstat-ref>
npx supabase db push
```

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
(in-memory Postgres via PGlite, 46 checks).

## 5. Connect the app
Copy Project Settings → API → Project URL and the anon/publishable key into:
- local: `.env.local` (gitignored) as `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`
- Vercel: Project → Settings → Environment Variables, for Production and Preview

Vite inlines these at build time, so redeploy after changing them.

Never expose the `service_role` key in the frontend. Paystack billing (₦2,000/month Pro) is a
later phase and will need a server function holding the Paystack secret and the service role key.
