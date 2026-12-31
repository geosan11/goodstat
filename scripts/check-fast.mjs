#!/usr/bin/env node
// check-fast.mjs — tsc + oxlint in parallel, separate logs, exit codes

import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

function run(cmd, args, logFile) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    child.stdout.on('data', d => chunks.push(d));
    child.stderr.on('data', d => chunks.push(d));
    child.on('close', code => {
      const output = Buffer.concat(chunks).toString();
      writeFileSync(logFile, output);
      resolve({ code, output, logFile });
    });
  });
}

async function main() {
  const start = Date.now();
  const [tscResult, lintResult] = await Promise.all([
    run('npx', ['tsc', '-b'], '/tmp/check-fast-tsc.log'),
    run('npx', ['oxlint'], '/tmp/check-fast-lint.log'),
  ]);
  const elapsed = Date.now() - start;

  console.log(`\n=== check-fast (${elapsed}ms) ===`);
  console.log(`tsc:  exit ${tscResult.code}  log: ${tscResult.logFile}`);
  console.log(`lint: exit ${lintResult.code}  log: ${lintResult.logFile}`);

  if (tscResult.code !== 0) {
    console.log('\n--- tsc errors ---');
    console.log(tscResult.output.slice(0, 2000));
  }
  if (lintResult.code !== 0) {
    console.log('\n--- lint errors ---');
    console.log(lintResult.output.slice(0, 2000));
  }

  const exitCode = (tscResult.code === 0 && lintResult.code === 0) ? 0 : 1;
  console.log(exitCode === 0 ? '\n✅ check-fast passed' : '\n❌ check-fast failed');
  process.exit(exitCode);
}

main();
