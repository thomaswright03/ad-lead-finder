import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXAMPLES_AT, POINTS, pointOf, shapeSteps, share, WARM_AT } from '../lib/textStepsRules.js';

test('each of our texts lands on the point of the conversation it asks', () => {
  const at = (/** @type {string} */ key) => POINTS.findIndex((p) => p.key === key) + 1;
  assert.equal(pointOf('Is this pho legend?'), 1);
  assert.equal(pointOf("got it, you won't get any more texts from me. have a great day."), 1);
  // the "I know them" warm-up (2026-12-12): text 2 names social media but asks about the business
  assert.equal(
    pointOf("I saw your company pho legend on social media and I can see you guys are investing in advertising. How's that going? (if you say stop, we'll leave you alone)"),
    at('years'),
  );
  assert.equal(pointOf('Vi su empresa pho legend en redes sociales y veo que están invirtiendo en publicidad. ¿Cómo les está yendo?'), at('years'));
  // the text 2 sent before 2026-12-13 still counts at the same point
  assert.equal(pointOf("I saw your company pho legend on social media and I can tell that you're good at what you do. How long have you guys been in business?"), at('years'));
  assert.equal(pointOf('12 years, that is awesome. And how long has your company been on social media?'), at('social'));
  assert.equal(pointOf('¡Qué bien! ¿Y cuánto tiempo lleva su empresa en redes sociales?'), at('social'));
  assert.equal(pointOf("Nice. Is there any post in particular that's doing well? I make content for a living, so I'm just curious."), at('post'));
  assert.equal(pointOf('¿Hay alguna publicación en particular que les esté yendo bien? Hago contenido para vivir, solo tengo curiosidad.'), at('post'));
  assert.equal(pointOf("Well that's good! I make social media flyers for companies. Do any of these three stick out to you?", true), at('examples'));
  assert.equal(pointOf('I make animated flyers for businesses to post on their social media. Which of these templates stands out to you the most?'), at('examples'));
  assert.equal(pointOf('Hey acme, here they are', true), at('examples'));
  assert.equal(pointOf('Nice pick. Are fence installs your main thing right now? And is your company running any promos or specials?'), at('work'));
  assert.equal(pointOf("What's a good email for you? And just making sure, is Ace Fence a good name to put on it?"), at('email'));
  assert.equal(pointOf('Thanks. Last thing: are you good with the 1 animated flyer, or do you want 3 different ones?'), at('pack'));
  // the pay-link text mentions email but asks for none
  assert.equal(pointOf("Your flyer is made and ready to go. Pay here and we'll email it to a@b.com right away: https://x.test/p"), 1);
  assert.equal(pointOf('¿Cuál de estos le gusta más?'), at('examples'));
  // Asked to send examples, with no videos yet (Thomas, 2026-12-12)
  assert.equal(pointOf('Totally fair. I ask because I make short animated flyers. Mind if I send you a few I made?'), at('offer'));
  assert.equal(pointOf('¡Qué bueno! Le pregunto porque hago volantes animados cortos. ¿Le puedo mandar unos que hice?'), at('offer'));
  assert.deepEqual(WARM_AT, [at('years'), at('social'), at('post'), at('offer')]);
  assert.equal(EXAMPLES_AT, at('examples'));
  // every pattern is plain enough for Postgres's ~* (no lookarounds)
  for (const p of POINTS) assert.doesNotMatch(p.match, /\(\?[=!<]/);
});

test('a row for every point, the worst one, the pay link and both nudges', () => {
  const out = shapeSteps({
    texted: 40,
    links: 3,
    paid: 1,
    steps: [
      { step: 1, reached: 40, answered: 12, stopped: 28, optouts: 3, sample: 'Is this acme plumbing?' },
      { step: EXAMPLES_AT, reached: 12, answered: 7, stopped: 5, sample: 'Hey acme plumbing I make flyers' },
      { step: EXAMPLES_AT + 1, reached: 7, answered: 5, stopped: 4, sample: null },
    ],
    nudges: [{ kind: 'followup1', sent: 20, answered: 2, sample: 'Still interested?' }],
  });
  assert.deepEqual(
    out.rows.map((r) => r.label),
    POINTS.map((p) => p.label),
  );
  assert.equal(out.rows[0].optouts, 3);
  assert.equal(out.rows[1].reached, 0);
  assert.equal(out.rows[EXAMPLES_AT - 1].reached, 12);
  // 28 of 40 (70%) dropped at the first text, 5 of 12 at the examples, 4 of 7 at the work question, 2 of 3 at the pay link
  assert.equal(out.worst, 'ask');
  assert.deepEqual(out.pay, { links: 3, paid: 1, waiting: 2 });
  assert.deepEqual(
    out.nudges.map((n) => [n.label, n.sent, n.answered]),
    [
      ['First nudge', 20, 2],
      ['Last nudge', 0, 0],
    ],
  );
});

test('nobody texted yet: empty rows, no worst, a dash for the share', () => {
  const out = shapeSteps({ texted: 0, links: 0, paid: 0, steps: [], nudges: [] });
  assert.equal(out.rows.length, POINTS.length);
  assert.equal(out.worst, '');
  assert.equal(share(0, 0), '–');
  assert.equal(share(7, 12), '58%');
});

test('the bottleneck is the step that loses the biggest share of those who reach it', () => {
  const steps = [
    { step: 1, reached: 28, answered: 15, stopped: 15, sample: '' },
    { step: EXAMPLES_AT, reached: 13, answered: 5, stopped: 13, sample: '' },
  ];
  assert.equal(shapeSteps({ texted: 28, links: 0, paid: 0, steps, nudges: [] }).worst, 'examples');
  const paying = [
    { step: 1, reached: 10, answered: 9, stopped: 2, sample: '' },
    { step: EXAMPLES_AT, reached: 8, answered: 8, stopped: 0, sample: '' },
  ];
  assert.equal(shapeSteps({ texted: 10, links: 8, paid: 1, steps: paying, nudges: [] }).worst, 'link');
});

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('the warm-up points count only "I know them" leads; Reset saves the funnel to the history and starts over', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { funnelHistory, pastFunnel, pointPeople, resetFunnel, textSteps, RESET_KEY } = await import('../lib/textSteps.js');
  await ensureSchema();
  const tag = `steps-${Date.now()}`;
  const ids = [];
  const at = (/** @type {string} */ key) => POINTS.findIndex((p) => p.key === key);
  try {
    await sql`delete from bot_settings where key = ${RESET_KEY}`;
    const lead = async (/** @type {string} */ n, /** @type {[string, string, boolean?][]} */ texts) => {
      const [{ id }] =
        await sql`insert into leads (page_id, business, kind, phone, status) values (${`${tag}-${n}`}, ${n}, 'call', ${`60255500${ids.length}0`}, 'new') returning id`;
      ids.push(id);
      for (const [i, [dir, body, pics]] of texts.entries())
        await sql`insert into texts (lead_id, phone, direction, body, pictures, created_at)
                  values (${id}, ${`60255500${ids.length - 1}0`}, ${dir}, ${body}, ${pics ? sql.json(['https://x/examples/intro-1.mp4']) : null}, greatest(now() - ${`${10 - i} minutes`}::interval, (date_trunc('day', now() at time zone 'America/Phoenix') at time zone 'America/Phoenix') + ${`${i} milliseconds`}::interval))`;
      // (never before midnight in Phoenix: the funnel counts leads first texted today there, so a run just after midnight failed)
    };
    // An "I know them" lead that got through the warm-up and stopped at the examples.
    await lead('warm', [
      ['out', 'Is this warm?'],
      ['in', 'yes'],
      ['out', "I saw your company warm on social media and I can see you guys are investing in advertising. How's that going?"],
      ['in', '12 years'],
      ['out', 'Nice. And how long has your company been on social media?'],
      ['in', '3 years'],
      ['out', "Is there any post in particular that's doing well? I make content for a living, so I'm just curious."],
      ['in', 'the pool one'],
      ['out', "Well that's good! I make social media flyers for companies. Do any of these three stick out to you?", true],
    ]);
    // A call lead: straight from the first text to the examples, never through the warm-up.
    await lead('call', [
      ['out', 'Hey is this call or the owner of call?'],
      ['in', 'yes'],
      ['out', "It's Thomas, we spoke on the phone about your ads. Here are three examples of what we make. Which style do you like best?", true],
      ['in', 'the first'],
      ['out', 'Good pick. Is fencing your main thing right now? And is your company running any promos or specials?'],
    ]);
    const now = await textSteps(1);
    assert.ok(now);
    const row = (/** @type {string} */ k) => now.rows[at(k)];
    assert.equal(now.texted >= 2, true);
    for (const k of ['years', 'social', 'post']) assert.equal(row(k).reached, 1, k); // only the warm-up lead
    assert.equal(row('post').answered, 1);
    assert.equal(row('examples').reached, 2);
    assert.equal(row('examples').stopped, 1);
    assert.equal(row('work').reached, 1);

    // Click a stretch to see who went through it (Thomas, 2026-12-12): the same leads the funnel counts,
    // the ones who stopped there first, each with the number its conversation is under.
    const mine = (/** @type {any} */ got) => got.people.filter((/** @type {any} */ p) => ids.map(String).includes(String(p.id)));
    const ex = mine(await pointPeople('examples', 1));
    assert.deepEqual(
      ex.map((/** @type {any} */ p) => [p.business, p.how]),
      [
        ['warm', 'dropped'],
        ['call', 'on'],
      ],
    );
    assert.equal(ex[0].phone, '6025550000');
    assert.deepEqual(
      mine(await pointPeople('years', 1)).map((/** @type {any} */ p) => [p.business, p.how]),
      [['warm', 'on']],
    );
    assert.deepEqual(mine(await pointPeople('link', 1)), []);
    assert.equal(await pointPeople('nope', 1), null);

    await resetFunnel('Thomas Wright');
    const [saved] = await funnelHistory();
    assert.equal(saved.by_name, 'Thomas Wright');
    assert.equal(saved.data.rows[at('years')].reached, 1);
    assert.equal(saved.data.rows[at('examples')].sample, undefined); // no quoted messages kept
    const after = await textSteps(1);
    assert.equal(after?.texted, 0);
    assert.ok(after?.since);

    // After the reset only leads whose FIRST text went out after it count: an old conversation that
    // gets a new text does not bleed in (Thomas, 2026-12-11 6:28 PM).
    const [{ id: oldId }] = await sql`select id from leads where page_id = ${`${tag}-warm`}`;
    await sql`insert into texts (lead_id, phone, direction, body) values (${oldId}, '6025550000', 'out', 'Nice pick. Is pool cleaning your main thing right now?')`;
    // The saved period keeps running (Thomas, 2026-12-12): that same new text moves the old lead on in
    // the past period's funnel, and the fresh lead below (first texted after the reset) stays out of it.
    const past = await pastFunnel(Number(saved.id));
    assert.ok(past);
    assert.equal(past.talk.texted >= 2, true);
    assert.equal(past.talk.rows[at('work')].reached, 2);
    assert.equal(past.saved.rows[at('work')].reached, 1); // as it stood at the reset
    assert.deepEqual(
      mine(await pointPeople('work', 1, Number(saved.id))).map((/** @type {any} */ p) => p.business),
      ['warm', 'call'],
    );
    assert.equal(await pastFunnel(999999999), null);
    await lead('fresh', [['out', 'Is this fresh?']]);
    await sql`update texts set created_at = now() where lead_id = ${ids.at(-1)}`;
    // (the kept copy lasts five minutes; moving the reset a millisecond earlier makes it read again)
    await sql`update bot_settings set value = ${new Date(new Date(after?.since || 0).getTime() - 1).toISOString()} where key = ${RESET_KEY}`;
    const fresh = await textSteps(1);
    assert.ok((fresh?.texted || 0) >= 1);
    // (which of this test's own leads count, not how many in all: other test files text their own made-up
    // leads in the same database at the same moment, and those are new leads too)
    const since = async (/** @type {string} */ k) => mine(await pointPeople(k, 1)).map((/** @type {any} */ p) => p.business);
    assert.deepEqual(await since('ask'), ['fresh']);
    assert.deepEqual(await since('work'), []);
    // A reset made on another server (this one's kept copy is from before it) shows at once.
    await sql`update bot_settings set value = ${new Date(Date.now() + 1000).toISOString()} where key = ${RESET_KEY}`;
    assert.equal((await textSteps(1))?.texted, 0);
  } finally {
    await sql`delete from bot_settings where key = ${RESET_KEY}`;
    await sql`delete from text_funnel_history where by_name = 'Thomas Wright'`;
    await sql`delete from texts where lead_id in ${sql(ids.length ? ids : [0])}`;
    await sql`delete from leads where id in ${sql(ids.length ? ids : [0])}`;
    await sql.end();
  }
});

test('each text campaign has its own points; the picture of their own ad is not the examples', async () => {
  const { AD_POINTS, CAMPAIGNS, campaignOf, examplesAt, warmAt } = await import('../lib/textStepsRules.js');
  assert.deepEqual(
    CAMPAIGNS.map((c) => c.key),
    ['warm', 'fbad', 'fbad2', 'fbad3', 'fbad5', 'fbad6'],
  );
  assert.equal(campaignOf('fbad').label, 'Facebook ad');
  assert.equal(campaignOf('nonsense').key, 'warm');
  assert.equal(campaignOf(null).key, 'warm');
  assert.deepEqual(
    AD_POINTS.map((p) => p.key),
    ['ask', 'offer', 'examples', 'work', 'email', 'pack'],
  );
  assert.deepEqual(warmAt(AD_POINTS), []); // everyone in this campaign goes through every point
  assert.equal(examplesAt(AD_POINTS), 3);
  const ad = (/** @type {string} */ body, pics = false) => pointOf(body, pics, AD_POINTS);
  assert.equal(ad('Hey, is this your facebook ad?'), 1);
  const { AD_OFFER_TEXT, AD_OFFER_TEXT_ES } = await import('../lib/consentWords.js');
  assert.equal(ad(AD_OFFER_TEXT), 2);
  assert.equal(ad(AD_OFFER_TEXT_ES), 2);
  assert.equal(ad('Which of these do you like best?', true), 3);
  assert.equal(ad('Good pick. Is your company running any promos or specials right now?'), 4);
  // Conversations from before the change still count at the offer.
  assert.equal(ad('Nice. I make animated flyers for companies, and I could just use the background of that photo. Mind if I send a few?'), 2);
  // The usual campaign is as it was.
  assert.equal(pointOf('Is this sunny pools?'), 1);
  assert.equal(pointOf('x', true), EXAMPLES_AT);
  assert.deepEqual(WARM_AT, warmAt(POINTS));
  const shaped = shapeSteps({ texted: 0, links: 0, paid: 0, steps: [], nudges: [] }, AD_POINTS);
  assert.deepEqual(
    shaped.rows.map((r) => r.label),
    AD_POINTS.map((p) => p.label),
  );
});
