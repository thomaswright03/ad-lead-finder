import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Thomas, 2026-12-16: every text from here on is Facebook Campaign 3.0. The three older campaigns
// ("Is this COMPANY?", Facebook ad, Facebook Campaign 2.0) can no longer be started by hand.
test('"I know them" starts Facebook Campaign 3.0 only', () => {
  const button = readFileSync(new URL('../components/KnowThem.js', import.meta.url), 'utf8');
  assert.match(button, /name="campaign" value="fbad3"/);
  assert.doesNotMatch(button, /know-choice|setStep\(|value=\{step\}/);
  const actions = readFileSync(new URL('../lib/actions.js', import.meta.url), 'utf8');
  const fn = actions.slice(actions.indexOf('export async function knowThemAction'), actions.indexOf('export async function knowThemAction') + 1200);
  assert.match(fn, /!== 'fbad3'\) return \{ error:/);
  assert.match(fn, /knowThem\(id, await who\(\), \{ campaign: 'fbad3' \}\)/);
});

test('the bot starts Facebook Campaign 3.0 by itself', async () => {
  const { AUTO_CAMPAIGN } = await import('../lib/autoKnowRules.js');
  assert.equal(AUTO_CAMPAIGN, 'fbad3');
});
