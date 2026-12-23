import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const suites = [
  'static-privacy.test.mjs',
  'postgres-persistence.test.mjs',
  'tools-api.test.mjs',
  'browser-e2e.test.mjs',
];

const results = [];
let allPassed = true;

console.log('=== ToolSuite Automated Verification Suite ===\n');

for (const suite of suites) {
  const fullPath = path.join(__dirname, suite);
  console.log(`\n--- Running ${suite} ---`);
  const start = Date.now();
  const res = spawnSync(process.execPath, ['--test', fullPath], {
    cwd: path.resolve(__dirname, '..'),
    stdio: 'inherit',
  });
  const elapsedSec = ((Date.now() - start) / 1000).toFixed(2);
  const passed = res.status === 0;
  if (!passed) allPassed = false;
  results.push({ suite, passed, status: res.status, elapsedSec });
}

console.log('\n=== Verification Summary ===');
for (const r of results) {
  const badge = r.passed ? 'PASS' : `FAIL (exit ${r.status})`;
  console.log(`  [${badge}] ${r.suite} (${r.elapsedSec}s)`);
}

const passedCount = results.filter((r) => r.passed).length;
console.log(`\nTotal: ${passedCount}/${results.length} suites passed.`);

process.exit(allPassed ? 0 : 1);
