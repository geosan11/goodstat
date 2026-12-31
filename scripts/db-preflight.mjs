#!/usr/bin/env node
// db-preflight.mjs — read-only preflight checklist

import { spawnSync } from 'node:child_process';

function run(cmd, args) {
  return spawnSync(cmd, args, { encoding: 'utf8' });
}

function maskRef(ref) {
  return ref ? ref.slice(0, -4) + '****' : 'unknown';
}

function main() {
  console.log('=== db-preflight ===');
  console.log('Repo root:', process.cwd());
  
  // Git state
  const gitStatus = spawnSync('git', ['status', '--short'], { encoding: 'utf8' });
  console.log('\nGit status:', gitStatus.stdout.trim() || '(clean)');
  
  const gitHead = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' });
  console.log('HEAD:', gitHead.stdout.trim().slice(0, 8));
  
  const branch = spawnSync('git', ['branch', '--show-current'], { encoding: 'utf8' });
  console.log('Branch:', branch.stdout.trim());

  // Supabase CLI
  const cli = run('supabase', ['--version']);
  console.log('\nCLI:', cli.stdout.trim());

  // Linked project
  const projects = run('supabase', ['projects', 'list']);
  const linked = JSON.parse(projects.stdout).find(p => p.linked);
  console.log('Linked project:', linked?.name, '| ref:', maskRef(linked?.ref));

  // Migration list
  console.log('\n--- Migration list ---');
  const list = run('supabase', ['migration', 'list', '--linked']);
  console.log(list.stdout);

  // Dry-run
  console.log('\n--- Dry-run ---');
  const dryRun = run('supabase', ['db', 'push', '--dry-run', '--linked']);
  console.log(dryRun.stdout);

  // Constraint violations check
  console.log('\n--- Constraint violations ---');
  const constraints = run('supabase', ['db', 'query', '--linked', `
    SELECT 'events_prize_percent_chk', count(*) FROM events WHERE prize_percent < 0 OR prize_percent > 100
    UNION ALL SELECT 'events_roster_chk', count(*) FROM events 
      WHERE roster_min_players < 1 OR roster_min_players > 20 
         OR roster_max_players < 1 OR roster_max_players > 30
         OR roster_max_players < roster_min_players
    UNION ALL SELECT 'event_divisions_roster_chk', count(*) FROM event_divisions
      WHERE min_players < 1 OR min_players > 20 
         OR max_players < 1 OR max_players > 30
         OR max_players < min_players
    UNION ALL SELECT 'event_divisions_team_cap_check', count(*) FROM event_divisions
      WHERE team_cap < 2 OR team_cap > 128
    UNION ALL SELECT 'event_ticket_orders_total_kobo_check', count(*) FROM event_ticket_orders
      WHERE total_kobo < 0
    UNION ALL SELECT 'events_max_tickets_per_order_chk', count(*) FROM events
      WHERE max_tickets_per_order < 1 OR max_tickets_per_order > 100
  `]);
  console.log(constraints.stdout);

  // Function signatures
  console.log('\n--- Function signatures ---');
  const funcs = run('supabase', ['db', 'query', '--linked', `
    SELECT routine_name, 
      (SELECT string_agg(p.parameter_name || ' ' || p.data_type || 
        (CASE WHEN p.parameter_default IS NOT NULL THEN ' DEFAULT ' || p.parameter_default ELSE '' END), ', ' ORDER BY p.ordinal_position)
       FROM information_schema.parameters p WHERE p.specific_name = r.specific_name) as args
    FROM information_schema.routines r
    WHERE routine_schema = 'public' 
    AND routine_name IN ('upsert_event_division', 'create_event_team_registration', 'check_event_team_checkout_eligibility', 'confirm_event_team_payment', 'reserve_event_ticket_order', 'complete_event_ticket_order')
    ORDER BY routine_name
  `]);
  console.log(funcs.stdout);

  // RLS/Policies
  console.log('\n--- RLS & Policies ---');
  const rls = run('supabase', ['db', 'query', '--linked', `
    SELECT 'rls_enabled', count(*) FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relrowsecurity = true AND n.nspname = 'public'
    UNION ALL SELECT 'policies', count(*) FROM pg_policies WHERE schemaname = 'public'
  `]);
  console.log(rls.stdout);

  // Backup status
  console.log('\n--- Backup/PITR ---');
  const backup = run('supabase', ['db', 'query', '--linked', `
    SELECT 'replicas', count(*) FROM pg_stat_replication
    UNION ALL SELECT 'wal_receiver', count(*) FROM pg_stat_wal_receiver
  `]);
  console.log(backup.stdout);

  console.log('\n=== Preflight complete ===');
}

main();
