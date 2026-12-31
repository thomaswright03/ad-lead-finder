import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Thomas, 2026-12-16: every text from here on is Facebook Campaign 3.0. The three older campaigns
// ("Is this COMPANY?", Facebook ad, Facebook Campaign 2.0) can no longer be started by hand.
test('"I know them" starts Facebook Campaign 6.0 only', () => {
  const button = readFileSync(new URL('../components/KnowThem.js', import.meta.url), 'utf8');
  assert.match(button, /name="campaign" value="fbad6"/);
  assert.doesNotMatch(button, /know-choice|setStep\(|value=\{step\}/);
  const actions = readFileSync(new URL('../lib/actions.js', import.meta.url), 'utf8');
  const fn = actions.slice(actions.indexOf('export async function knowThemAction'), actions.indexOf('export async function knowThemAction') + 1200);
  assert.match(fn, /!== 'fbad6'\) return \{ error:/);
  assert.match(fn, /knowThem\(id, await who\(\), \{ campaign: 'fbad6' \}\)/);
});

test('the bot starts Facebook Campaign 6.0 by itself', async () => {
  const { AUTO_CAMPAIGN } = await import('../lib/autoKnowRules.js');
  assert.equal(AUTO_CAMPAIGN, 'fbad6');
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

// Thomas, 2026-12-16: Facebook Campaign 5.0 is 3.0's flow with its own Results funnel; both samples texts
// end with the same plain stop sentence, English and Spanish alike (no parentheses).
test('Campaign 5.0 sends the samples, has its own funnel, and the samples texts match', async () => {
  const w = await import('../lib/consentWords.js');
  const r = await import('../lib/textStepsRules.js');
  assert.ok(w.isSamplesCampaign('fbad3') && w.isSamplesCampaign('fbad5') && !w.isSamplesCampaign('fbad2'));
  assert.ok(w.isAdCampaign('fbad5'));
  assert.equal(r.campaignOf('fbad5').label, 'Facebook Campaign 5.0');
  assert.equal(r.campaignOf('fbad5').points, r.AD3_POINTS);
  assert.equal(w.AD3_SAMPLES_TEXT, "I made this flyer for you. Which of the 3 do you like best? If you say stop, I'll leave you alone.");
  assert.equal(w.AD3_SAMPLES_TEXT_ES, 'Le hice este volante. ¿Cuál de los 3 le gusta más? Si dice alto o stop, lo dejo en paz.');
});

// Thomas, 2026-12-31: Campaign 6.0 keeps text 1; a yes gets his recorded voice message, then words only.
test('Campaign 6.0: the voice message and its words', async () => {
  const w = await import('../lib/consentWords.js');
  const r = await import('../lib/textStepsRules.js');
  assert.ok(w.isAdCampaign('fbad6') && !w.isSamplesCampaign('fbad6'));
  assert.ok(w.isVoice([w.voiceMessage()]) && !w.isVoice(['https://x/examples/intro-1.mp4']) && !w.isVoice(null));
  const points = r.campaignOf('fbad6').points;
  assert.deepEqual(
    points.map((p) => p.key),
    ['ask', 'examples', 'work', 'email', 'pack'],
  );
  for (const words of [w.VOICE_TEXT, w.VOICE_OFFER, w.voiceWords({ spanish: true }), w.voiceWords({ line: "I'm Thomas, I make content for businesses." })]) {
    assert.equal(r.pointOf(words, true, points), 2, words);
    assert.match(words, /if you say stop|si dice alto o stop/);
  }
  const { isPublicPath } = await import('../lib/publicPaths.js');
  assert.ok(isPublicPath(`/examples/${w.VOICE_FILE}`));
});

// Fails until his recording is in public/examples: Campaign 6.0 must not go live without it.
test('the recorded voice message is there and small enough for every phone company', async () => {
  const { VOICE_FILE } = await import('../lib/consentWords.js');
  const size = readFileSync(new URL(`../public/examples/${VOICE_FILE}`, import.meta.url)).length;
  assert.ok(size > 10_000 && size <= 600_000, `${size} bytes`);
});
