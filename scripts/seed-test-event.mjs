#!/usr/bin/env node
// seed-test-event.mjs — dry-run default, production guards

const DRY_RUN = !process.env.GOODSTAT_SEED_FORCE;

function log(...args) {
  console.log('[seed]', ...args);
}

function checkEnv() {
  if (!DRY_RUN) {
    const ref = process.env.SUPABASE_PROJECT_REF;
    if (!ref) {
      log('❌ SUPABASE_PROJECT_REF required for production seed');
      process.exit(1);
    }
    if (ref.includes('prod') || ref === 'cxqmlcuaplrgybarncfu') {
      log('❌ Production ref detected. Set GOODSTAT_SEED_TARGET=staging to override.');
      process.exit(1);
    }
  }
}

function dryRunPlan() {
  log('=== DRY RUN: Test Event Seed Plan ===');
  log('Event: 1 (Test Cup, 2027-01-15, 30000 NGN fee)');
  log('Divisions: Male (16 teams, 5-12 roster), Female (4 teams, 5-12 roster)');
  log('Teams: 16 male teams × 10 players = 160 players');
  log('       4 female teams × 10 players = 40 players');
  log('Total players: ~200');
  log('Ticket types: SPECTATOR_REG (1000), SPECTATOR_VIP (2500), SNACK_PACK (2000)');
  log('Bracket: 16-team single elimination (if schema supports)');
  log('Passes: 16 team passes, spectator/snack passes per order');
  log('\n✅ Dry run complete. Set GOODSTAT_SEED_FORCE=1 and GOODSTAT_SEED_TARGET=staging to execute.');
}

function main() {
  log('=== seed-test-event ===');
  if (!DRY_RUN) checkEnv();
  dryRunPlan();
}

main();
