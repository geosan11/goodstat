// Runs supabase/migrations/0001_initial_schema.sql against an in-memory Postgres (PGlite)
// with a stubbed Supabase auth schema, then checks RLS, owner-only invites and function grants.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'

const db = new PGlite()
let failures = 0
let checks = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log('FAIL', msg) } else console.log('ok  ', msg)
}
async function as(role, uid, fn) {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claim.role', $2, false)", [uid ?? '', role])
  await db.exec('set role ' + role)
  try { return await fn() } catch (e) { return { error: e.message } } finally { await db.exec('reset role') }
}
const rows = (r) => (r && r.rows) || []

await db.exec(`
create schema auth; create schema extensions;
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant execute on function auth.role() to anon, authenticated, service_role;
create publication supabase_realtime;
`)
const sql = readFileSync('supabase/migrations/0001_initial_schema.sql', 'utf8')
await db.exec(sql)
await db.exec(sql)
ok(true, 'migration applies twice (idempotent)')

const ids = {}
for (const [k, email] of [['owner', 'owner@example.test'], ['alice', 'alice@example.test'], ['bob', 'bob@example.test'], ['carol', 'carol@example.test']]) {
  const r = await db.query('insert into auth.users (email) values ($1) returning id', [email])
  ids[k] = r.rows[0].id
}
let prof = await db.query('select count(*)::int n from public.profiles')
ok(prof.rows[0].n === 4, 'profile auto-created for each auth user')
await db.query("update public.profiles set handle = 'alice' where id = $1", [ids.alice])
await db.query("update public.profiles set handle = 'bob' where id = $1", [ids.bob])

let r = await as('authenticated', ids.owner, () => db.query("insert into public.teams (owner_id, name) values ($1, 'Court Kings') returning id", [ids.owner]))
ok(!r.error, 'owner creates a team ' + (r.error || ''))
const team = rows(r)[0]?.id
r = await db.query('select role from public.team_members where team_id = $1 and user_id = $2', [team, ids.owner])
ok(r.rows[0]?.role === 'owner', 'owner added to team_members automatically')
r = await as('authenticated', ids.alice, () => db.query("insert into public.teams (owner_id, name) values ($1, 'Fake')", [ids.owner]))
ok(!!r.error, 'cannot create a team owned by someone else')

r = await db.query("select column_name from information_schema.columns where table_schema='public' and column_name ilike '%join%code%'")
ok(r.rows.length === 0, 'no join code column exists')

r = await as('authenticated', ids.alice, () => db.query("insert into public.team_invites (team_id, invited_by, invitee_handle) values ($1, $2, 'bob')", [team, ids.alice]))
ok(!!r.error, 'non-owner cannot create an invite')

r = await as('authenticated', ids.owner, () => db.query("insert into public.team_invites (team_id, invited_by, invitee_handle) values ($1, $2, '@Alice') returning id, invitee_user_id, status", [team, ids.owner]))
ok(!r.error && rows(r)[0]?.invitee_user_id === ids.alice && rows(r)[0]?.status === 'pending', 'owner invites by handle; handle resolved ' + (r.error || ''))
const invAlice = rows(r)[0]?.id

r = await as('authenticated', ids.owner, () => db.query("insert into public.team_invites (team_id, invited_by, invitee_email) values ($1, $2, 'Carol@Example.test') returning id, invitee_user_id", [team, ids.owner]))
ok(!r.error && rows(r)[0]?.invitee_user_id === ids.carol, 'owner invites by email; email resolved ' + (r.error || ''))

r = await as('authenticated', ids.bob, () => db.query('select id from public.team_invites'))
ok(rows(r).length === 0, 'unrelated user sees no invites')
r = await as('authenticated', ids.alice, () => db.query('select id from public.team_invites'))
ok(rows(r).length === 1, 'invitee sees only their invite')
r = await as('authenticated', ids.owner, () => db.query('select id from public.team_invites'))
ok(rows(r).length === 2, 'owner sees team invites')

r = await as('authenticated', ids.bob, () => db.query('select public.accept_team_invite($1)', [invAlice]))
ok(!!r.error, "another user cannot accept someone else's invite")
r = await as('authenticated', ids.owner, () => db.query('select public.accept_team_invite($1)', [invAlice]))
ok(!!r.error, 'owner cannot accept on behalf of invitee')
r = await as('authenticated', ids.alice, () => db.query("insert into public.team_members (team_id, user_id) values ($1, $2)", [team, ids.alice]))
ok(!!r.error, 'nobody can insert team_members directly')
r = await as('authenticated', ids.alice, () => db.query("update public.team_invites set status = 'accepted' where id = $1 returning id", [invAlice]))
ok(!!r.error || rows(r).length === 0, 'invitee cannot accept via direct update')

r = await as('authenticated', ids.alice, () => db.query('select (public.accept_team_invite($1)).status as s', [invAlice]))
ok(!r.error && rows(r)[0]?.s === 'accepted', 'invitee accepts invite ' + (r.error || ''))
r = await db.query('select role from public.team_members where team_id = $1 and user_id = $2', [team, ids.alice])
ok(r.rows[0]?.role === 'member', 'accepting adds membership')
r = await as('authenticated', ids.alice, () => db.query('select id from public.teams'))
ok(rows(r).length === 1, 'member can read the team')
r = await as('authenticated', ids.bob, () => db.query('select id from public.teams'))
ok(rows(r).length === 0, 'non-member cannot read the team')

r = await as('authenticated', ids.owner, () => db.query("insert into public.team_invites (team_id, invited_by, invitee_handle) values ($1, $2, 'bob') returning id", [team, ids.owner]))
const invBob = rows(r)[0]?.id
r = await as('authenticated', ids.bob, () => db.query('select (public.decline_team_invite($1)).status as s', [invBob]))
ok(!r.error && rows(r)[0]?.s === 'declined', 'invitee declines ' + (r.error || ''))
r = await as('authenticated', ids.bob, () => db.query('select public.accept_team_invite($1)', [invBob]))
ok(!!r.error, 'declined invite cannot be accepted later')

r = await as('authenticated', ids.owner, () => db.query("insert into public.team_invites (team_id, invited_by, invitee_handle) values ($1, $2, 'bob') returning id", [team, ids.owner]))
const invBob2 = rows(r)[0]?.id
r = await as('authenticated', ids.alice, () => db.query('select public.revoke_team_invite($1)', [invBob2]))
ok(!!r.error, 'non-owner cannot revoke')
r = await as('authenticated', ids.owner, () => db.query('select (public.revoke_team_invite($1)).status as s', [invBob2]))
ok(!r.error && rows(r)[0]?.s === 'revoked', 'owner revokes ' + (r.error || ''))

r = await as('authenticated', ids.alice, () => db.query("update public.profiles set plan_tier = 'pro' where id = $1", [ids.alice]))
ok(!!r.error, 'user cannot upgrade own plan_tier')
r = await as('authenticated', ids.alice, () => db.query("update public.profiles set display_name = 'A' where id = $1 returning display_name", [ids.alice]))
ok(!r.error && rows(r)[0]?.display_name === 'A', 'user can edit own profile ' + (r.error || ''))
r = await as('authenticated', ids.bob, () => db.query("update public.profiles set display_name = 'hack' where id = $1 returning id", [ids.alice]))
ok(rows(r).length === 0, "user cannot edit someone else's profile")

r = await as('authenticated', ids.bob, () => db.query("insert into public.games (created_by, title) values ($1, 'Saturday run') returning id, team_id", [ids.bob]))
ok(!r.error && rows(r)[0]?.team_id === null, 'pickup game created with team_id null ' + (r.error || ''))
const game = rows(r)[0]?.id
r = await as('authenticated', ids.alice, () => db.query('select id from public.games where id = $1', [game]))
ok(rows(r).length === 0, "others cannot read someone else's pickup game")
r = await as('authenticated', ids.bob, () => db.query("insert into public.game_players (game_id, guest_name) values ($1, 'Guest 1') returning id", [game]))
ok(!r.error, 'creator adds a guest player ' + (r.error || ''))
const gp = rows(r)[0]?.id
const cid = '11111111-1111-4111-8111-111111111111'
r = await as('authenticated', ids.bob, () => db.query("insert into public.game_events (client_id, game_id, game_player_id, recorded_by, event_type) values ($1, $2, $3, $4, 'fg3_made') on conflict (client_id) do nothing returning id", [cid, game, gp, ids.bob]))
ok(!r.error && rows(r).length === 1, 'stat event recorded ' + (r.error || ''))
r = await as('authenticated', ids.bob, () => db.query("insert into public.game_events (client_id, game_id, game_player_id, recorded_by, event_type) values ($1, $2, $3, $4, 'fg3_made') on conflict (client_id) do nothing returning id", [cid, game, gp, ids.bob]))
ok(!r.error && rows(r).length === 0, 'replayed offline event is idempotent (client_id)')
r = await as('authenticated', ids.alice, () => db.query("insert into public.game_events (client_id, game_id, game_player_id, recorded_by, event_type) values (gen_random_uuid(), $1, $2, $3, 'ast')", [game, gp, ids.alice]))
ok(!!r.error, "others cannot record stats in someone else's pickup game")

const before = (await db.query('select updated_at from public.games where id = $1', [game])).rows[0].updated_at
await new Promise((res) => setTimeout(res, 20))
await db.query("update public.games set status = 'live' where id = $1", [game])
const after = (await db.query('select updated_at from public.games where id = $1', [game])).rows[0].updated_at
ok(new Date(after) > new Date(before), 'updated_at trigger bumps on update (incremental sync)')

for (const tb of ['profiles', 'teams', 'team_members', 'team_invites', 'games', 'game_players', 'game_events']) {
  r = await as('anon', null, () => db.query('select * from public.' + tb))
  ok(!!r.error, 'anon cannot read ' + tb)
}
r = await as('anon', null, () => db.query('select public.accept_team_invite($1)', [invAlice]))
ok(!!r.error, 'anon cannot call accept_team_invite')

r = await db.query(`
  select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'EXECUTE')`)
ok(r.rows.length === 0, 'zero anon-callable SECURITY DEFINER functions ' + JSON.stringify(r.rows))
r = await db.query(`
  select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and (p.proconfig is null or not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%'))`)
ok(r.rows.length === 0, 'every public function pins search_path ' + JSON.stringify(r.rows))
r = await db.query("select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity")
ok(r.rows.length === 0, 'RLS enabled on every public table ' + JSON.stringify(r.rows))
r = await db.query("select tablename from pg_publication_tables where pubname='supabase_realtime' order by 1")
ok(JSON.stringify(r.rows.map((x) => x.tablename)) === JSON.stringify(['game_events', 'games']), 'realtime publication has only games + game_events')

console.log('\n' + (checks - failures) + '/' + checks + ' checks passed')
process.exit(failures ? 1 : 0)
