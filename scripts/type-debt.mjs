// The untyped-parameter ratchet: `node ../scripts/type-debt.mjs web` (or site), run by
// `npm run typecheck` and so by CI. The apps are type-checked with every strict check except
// noImplicitAny; this runs that one too, counts its errors, and fails when the count is above the
// baseline in type-debt.json. When it goes down, it says so: lower the baseline in the same
// change, so the count can only ever fall. Add JSDoc types (`@param {string} id`) to bring it down.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = process.argv[2];
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const baseline = JSON.parse(readFileSync(join(root, 'type-debt.json'), 'utf8'))[app];
if (baseline == null) throw new Error(`No baseline for "${app}" in type-debt.json`);
let out = '';
try {
  out = execFileSync(join(root, app, 'node_modules', '.bin', 'tsc'), ['-p', 'tsconfig.check.json', '--noImplicitAny', 'true'], { cwd: join(root, app), encoding: 'utf8' });
} catch (e) {
  out = String(e.stdout || '');
}
const count = (out.match(/error TS/g) || []).length;
if (count > baseline) {
  console.error(`${app}: ${count} untyped parameters (noImplicitAny), more than the ${baseline} allowed in type-debt.json. Type the new code.`);
  console.error(
    out
      .split('\n')
      .filter((l) => l.includes('error TS'))
      .slice(0, 20)
      .join('\n'),
  );
  process.exit(1);
}
console.log(`${app}: ${count} untyped parameters (baseline ${baseline}).${count < baseline ? ` Lower the baseline in type-debt.json to ${count}.` : ''}`);
