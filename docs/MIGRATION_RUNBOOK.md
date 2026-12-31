# Migration Runbook

## Baseline Reconciliation (Empty Remote History)

When remote migration history is empty but local has migrations:

1. **Preflight checklist**:
   - `supabase migration list --linked` → confirm remote empty
   - `supabase db push --dry-run --linked` → list all pending
   - `supabase migration repair --status applied 0001..0033 --linked` (repair history first)
   - Verify `supabase migration list --linked` shows all applied
   - `supabase db push --dry-run --linked` → only new migration pending

2. **Apply**:
   - `supabase db push --linked`
   - Verify `supabase migration list --linked` shows new migration applied
   - `supabase db push --dry-run --linked` → up to date

3. **Repair history** (if remote empty, local has 0001–0033):
   ```
   supabase migration repair --status applied 0001 0002 ... 0033 --linked
   ```
   Never use `reverted`. Status must be `applied`.

## Preflight Checklist (Every Migration)

| Check | Command | Pass Criteria |
|-------|---------|---------------|
| Linked project | `supabase projects list` | Correct project, masked ref |
| Migration list | `supabase migration list --linked` | Only new migration pending |
| Dry run | `supabase db push --dry-run --linked` | Only target migration |
| Constraint violations | `supabase db query` (preflight queries) | Zero violations |
| Function signatures | `supabase db query` (information_schema) | Match local signatures |
| RLS/Policies | `supabase db query` (pg_policies) | Expected tables/policies |
| Backup/PITR | `pg_stat_replication`, CLI docs | Known status or documented unknown |

## Apply Sequence

1. Approval obtained
2. `supabase db push --linked`
3. `supabase migration list --linked` → confirm applied
4. `supabase db push --dry-run --linked` → up to date
5. Read-only verification queries
6. Generate types: `supabase gen types typescript --linked > /tmp/types.ts`
6. `git push` (if approved)
7. Deploy frontend
8. Paystack smoke test (test mode)

## Rules

- **Never** replay old migrations against existing live schema
- **Every** migration needs: preflight queries, RLS check, idempotency note, rollback note, targeted SQL tests
- **Never** `supabase db push` without `--dry-run` first
- **Never** `supabase db pull` into repo
- **Never** `supabase db reset`, `migration repair`, `migration up` without explicit approval
