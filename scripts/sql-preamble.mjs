// scripts/sql-preamble.mjs
// Verbatim copy of sql-test.mjs:22-34.
// Both sql-test.mjs and sql-test-behavioral.mjs import this; sql-test.mjs's
// inline block is deleted in the same change.

export const PREAMBLE = `
create schema auth; create schema extensions;
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
grant all on schema public to service_role;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant execute on function auth.role() to anon, authenticated, service_role;
create publication supabase_realtime;
`
