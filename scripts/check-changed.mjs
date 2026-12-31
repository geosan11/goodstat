#!/usr/bin/env node
// check-changed.mjs — path-based check selection, --dry-run

import { spawnSync } from 'node:child_process';

function run(cmd, args) {
  return spawnSync(cmd, args, { encoding: 'utf8', stdio: 'inherit' });
}

function getChangedFiles() {
  const result = spawnSync('git', ['diff', '--name-only', 'origin/main...HEAD'], { encoding: 'utf8' });
  if (result.error || result.status !== 0) return [];
  return result.stdout.trim().split('\n').filter(Boolean);
}

function selectChecks(files) {
  const checks = { tsc: false, lint: false, unit: false, sql: false };
  for (const f of files) {
    if (f.startsWith('src/') || f.startsWith('api/')) {
      checks.tsc = true;
      checks.lint = true;
    }
    if (f.startsWith('src/') && f.endsWith('.test.tsx')) {
      checks.unit = true;
    }
    if (f.startsWith('api/') && f.includes('paystack')) {
      checks.unit = true;
    }
    if (f.startsWith('supabase/migrations/') || f === 'scripts/sql-test.mjs') {
      checks.sql = true;
    }
    if (f === 'package.json' || f === 'tsconfig.json') {
      checks.tsc = true; checks.lint = true;
    }
    if (f.startsWith('docs/')) {
      // docs only: no tests
    }
  }
  return checks;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const files = getChangedFiles();
  const checks = selectChecks(files);

  console.log('=== check-changed ===');
  console.log('Changed files:', files.length ? files.join(', ') : '(none)');
  console.log('Selected:', Object.entries(checks).filter(([,v]) => v).map(([k]) => k).join(', ') || '(none)');

  if (dryRun) {
    console.log('\n--- DRY RUN ---');
    if (checks.tsc) console.log('→ npx tsc -b');
    if (checks.lint) console.log('→ npx oxlint');
    if (checks.unit) console.log('→ npx vitest run (targeted)');
    if (checks.sql) console.log('→ node scripts/sql-test.mjs');
    return;
  }

  let exitCode = 0;
  if (checks.tsc) {
    const r = spawnSync('npx', ['tsc', '-b'], { stdio: 'inherit' });
    if (r.status !== 0) exitCode = 1;
  }
  if (checks.lint) {
    const r = spawnSync('npx', ['oxlint'], { stdio: 'inherit' });
    if (r.status !== 0) exitCode = 1;
  }
  if (checks.unit) {
    const r = spawnSync('npx', ['vitest', 'run', 'api/_lib/paystack-events.test.ts', 'api/_lib/paystack-team-registration.test.ts', 'api/_lib/paystack-verify.test.ts', 'api/_lib/paystack.test.ts'], { stdio: 'inherit' });
    if (r.status !== 0) exitCode = 1;
  }
  if (checks.sql) {
    const r = spawnSync('node', ['scripts/sql-test.mjs'], { stdio: 'inherit' });
    if (r.status !== 0) exitCode = 1;
  }

  process.exit(exitCode);
}

main();
