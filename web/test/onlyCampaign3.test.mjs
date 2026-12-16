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

// Thomas, 2026-12-16: "is this your Craigslist ad?" with no ad shown makes no sense.
test('a Craigslist lead with no ad picture is asked if they have an ad on Craigslist', async () => {
  const { adFirstText, isAdAsk, askAgain, confusedAgain } = await import('../lib/consentWords.js');
  assert.equal(adFirstText('craigslist', false, true), 'Hey, is this your Craigslist ad?');
  assert.equal(adFirstText('craigslist', false, false), 'Hey, do you have an ad on Craigslist?');
  assert.equal(adFirstText('craigslist', true, false), '¿Tiene un anuncio en Craigslist?');
  assert.equal(adFirstText('facebook', false, false), 'Hey, is this your facebook ad?'); // a Facebook lead never goes without its picture
  assert.ok(isAdAsk('Hey, do you have an ad on Craigslist?') && isAdAsk('¿Tiene un anuncio en Craigslist?'));
  assert.match(askAgain('Hey, do you have an ad on Craigslist?', 'Thomas Wright', null), /Do you have an ad on Craigslist\?$/);
  assert.match(confusedAgain('Hey, do you have an ad on Craigslist?', 'MOBILE MECHANIC', 'Thomas Wright', null), /I saw your ad on Craigslist/);
});

// Thomas, 2026-12-16: Campaign 3.0 sends their OWN company's flyers with the SAMPLE stamp, never the
// made-up examples from the website.
test('a samples text that would carry the made-up examples is never sent', () => {
  const bot = readFileSync(new URL('../lib/bot.js', import.meta.url), 'utf8');
  assert.match(bot, /const generic = draft\.kind === 'samples' && !draft\.after\?\.sampleFlyers;/);
  assert.match(bot, /if \(generic\) \{\s+await sql`update bot_drafts set status = 'dismissed' where id = \$\{id\}`;/);
});
