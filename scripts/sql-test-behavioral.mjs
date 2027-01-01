// scripts/sql-test-behavioral.mjs
// Fresh PGlite session: apply all migrations including 0035, then run
// runtime tests for functions whose bodies changed in 0035. Split from
// sql-test.mjs because PGlite caches replaced function bodies within a
// session (see scripts/sql-test.mjs).
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { PREAMBLE } from './sql-preamble.mjs'
import { buildFixture } from './sql-fixtures.mjs'

const MIGRATIONS_DIR = 'supabase/migrations'
const db = new PGlite()

let failures = 0
let checks = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.error('FAIL', msg) }
  else console.log('ok  ', msg)
}

// Mirror sql-test.mjs as() but let errors propagate so callers can assert
// on raised exceptions. Mutations persist (no rollback).
async function as(role, uid, fn) {
  await db.exec('reset role')
  await db.query(
    "select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claim.role', $2, false)",
    [uid ?? '', role],
  )
  await db.exec('set role ' + role)
  try { return await fn() } finally { await db.exec('reset role') }
}

await db.exec(PREAMBLE)

const files = readdirSync(MIGRATIONS_DIR)
  .filter((f) => /^\d{4}_.*\.sql$/.test(f))
  .sort()
for (const f of files) {
  await db.exec(readFileSync(join(MIGRATIONS_DIR, f), 'utf8'))
}
await db.exec('grant all on all tables in schema public to service_role')

const SEED = await buildFixture(db)
const rows = (r) => (r && r.rows) || []

// 1. Snapshot wins (reg.amount_ngn present)
const r1 = rows(await as('authenticated', SEED.hostId, () =>
  db.query(
    `select payment_status, amount_ngn
       from public.confirm_event_team_payment($1, 'ref-snap', 9999)`,
    [SEED.regSnap10000Id],
  )))
ok(r1[0]?.payment_status === 'paid' && r1[0]?.amount_ngn === 10000,
  'snapshot amount wins over provided')

// 2. Null snapshot + provided amount
const r2 = rows(await as('authenticated', SEED.hostId, () =>
  db.query(
    `select payment_status, amount_ngn
       from public.confirm_event_team_payment($1, 'ref-prov', 2500)`,
    [SEED.regNullSnapDiv5k],
  )))
ok(r2[0]?.amount_ngn === 2500, 'provided amount used when snapshot null')

// 3. Null snapshot + null provided + division fee
const r3 = rows(await as('authenticated', SEED.hostId, () =>
  db.query(
    `select payment_status, amount_ngn
       from public.confirm_event_team_payment($1, 'ref-fee')`,
    [SEED.regNullSnapDiv5k2],
  )))
ok(r3[0]?.amount_ngn === 5000, 'division fee used when both null')

// 4. All three null → amount_required (canary for stale body)
let raised = null
try {
  await as('authenticated', SEED.hostId, () =>
    db.query(`select public.confirm_event_team_payment($1, 'ref-none')`,
      [SEED.regAllNullId]))
} catch (e) { raised = e }
ok(raised && /amount_required/.test(String(raised)),
  'all-null raises amount_required (canary: fails if 0034 body is cached)')

// 5. Free replay is idempotent (same reference)
const freeRef = 'free_team:' + SEED.regAllNullId
const r5a = rows(await as('service_role', null, () =>
  db.query(
    `select payment_status, payment_reference
       from public.confirm_event_team_payment($1, $2, 0)`,
    [SEED.regAllNullId, freeRef])))
ok(r5a[0]?.payment_status === 'paid' && r5a[0]?.payment_reference === freeRef,
  'free team confirm paid')
const r5b = rows(await as('service_role', null, () =>
  db.query(
    `select payment_status, payment_reference
       from public.confirm_event_team_payment($1, $2, 0)`,
    [SEED.regAllNullId, freeRef])))
ok(r5b[0]?.payment_status === 'paid' && r5b[0]?.payment_reference === freeRef,
  'free team replay idempotent')

// 6. Different ref after free confirm → already_paid
let conflict = null
try {
  await as('service_role', null, () =>
    db.query(`select public.confirm_event_team_payment($1, 'different-ref', 0)`,
      [SEED.regAllNullId]))
} catch (e) { conflict = e }
ok(conflict && /already_paid/.test(String(conflict)),
  'different reference after free confirm raises already_paid')

// 7. Organizer free-manual reference: empty ref + resolved amount 0
const r7 = rows(await as('authenticated', SEED.hostId, () =>
  db.query(
    `select payment_status, payment_reference, amount_ngn
       from public.confirm_event_team_payment($1, '', 0)`,
    [SEED.regFreeManualId])))
ok(r7[0]?.payment_status === 'paid', 'organizer free-manual marks paid')
ok(r7[0]?.payment_reference === 'free_manual:' + SEED.regFreeManualId,
  'empty ref synthesized as free_manual:<regId> when amount resolves to 0')
ok(r7[0]?.amount_ngn === 0, 'organizer free-manual amount is 0')

// 7b. Free-manual replay: empty ref and explicit synthesized ref both return row
const r7b = rows(await as('authenticated', SEED.hostId, () =>
  db.query(
    `select payment_status, payment_reference
       from public.confirm_event_team_payment($1, '', 0)`,
    [SEED.regFreeManualId])))
ok(r7b[0]?.payment_status === 'paid' &&
  r7b[0]?.payment_reference === 'free_manual:' + SEED.regFreeManualId,
  'organizer free-manual empty-ref replay is idempotent')
const r7c = rows(await as('authenticated', SEED.hostId, () =>
  db.query(
    `select payment_status, payment_reference
       from public.confirm_event_team_payment($1, $2, 0)`,
    [SEED.regFreeManualId, 'free_manual:' + SEED.regFreeManualId])))
ok(r7c[0]?.payment_status === 'paid' &&
  r7c[0]?.payment_reference === 'free_manual:' + SEED.regFreeManualId,
  'organizer free-manual explicit-ref replay is idempotent')

// 8. Organizer free-manual with non-zero resolved fee → rejected
let wrongFree = null
try {
  await as('authenticated', SEED.hostId, () =>
    db.query(`select public.confirm_event_team_payment($1, '', 0)`,
      [SEED.regFeePendingId]))
} catch (e) { wrongFree = e }
ok(wrongFree && /invalid_payment_reference/.test(String(wrongFree)),
  'organizer free-manual with non-zero resolved fee rejects')

// 9. Empty ref ignores p_amount_ngn (snapshot 10000 still wins) - uses pending fixture
let nonZeroAllowed = null
try {
  await as('authenticated', SEED.hostId, () =>
    db.query(`select public.confirm_event_team_payment($1, $2, 0)`,
      [SEED.regFeePendingId, 'ref-fee-explicit']))
  nonZeroAllowed = 'no-error'
} catch (e) { nonZeroAllowed = e }
ok(nonZeroAllowed === 'no-error',
  'explicit ref confirms pending row with provided amount')

// 10. Paid via Paystack ref + empty ref → already_paid (not invalid_payment_reference)
await as('authenticated', SEED.hostId, () =>
  db.query(
    `select public.confirm_event_team_payment($1, 'PAY-xyz', 10000)`,
    [SEED.regPaystackReplayId]))
let paidEmpty = null
try {
  await as('authenticated', SEED.hostId, () =>
    db.query(`select public.confirm_event_team_payment($1, '', 0)`,
      [SEED.regPaystackReplayId]))
} catch (e) { paidEmpty = e }
ok(paidEmpty && /already_paid/.test(String(paidEmpty)),
  'paid via Paystack + empty ref → already_paid (not invalid_payment_reference)')

// 10b. Paid via Paystack ref + matching ref replay returns row
const r10b = rows(await as('authenticated', SEED.hostId, () =>
  db.query(
    `select payment_status, payment_reference
       from public.confirm_event_team_payment($1, 'PAY-xyz', 10000)`,
    [SEED.regPaystackReplayId])))
ok(r10b[0]?.payment_status === 'paid' && r10b[0]?.payment_reference === 'PAY-xyz',
  'paid via Paystack matching ref replays idempotently')

console.log(`\n${failures ? 'FAILED' : 'PASSED'}: ${checks - failures}/${checks} checks`)
process.exit(failures ? 1 : 0)
