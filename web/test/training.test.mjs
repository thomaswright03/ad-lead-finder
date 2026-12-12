// Training (Thomas, 2026-12-12): lib/trainingRules.js, and lib/training.js against a throwaway database.
import assert from 'node:assert/strict';
import test from 'node:test';
import { looksSpanish, readMine, scrub, shapeExample, wasWarm } from '../lib/trainingRules.js';

test('what the bot reads has no phone numbers, emails, links or the business name', () => {
  const s = scrub('Call Ace Pools LLC at (602) 555-0100 or 602.555.0101, mail bob@ace.com, pay at https://x.org/pay/abc123', { business: 'Ace Pools LLC' });
  assert.equal(s, 'Call [business] at [number] or [number], mail [email], pay at [link]');
  assert.equal(scrub('I saw your company ace pools on social media', { business: 'Ace Pools LLC' }), 'I saw your company [business] on social media');
  assert.equal(scrub('we have been open 12 years'), 'we have been open 12 years');
  assert.ok(scrub('x'.repeat(2000)).length <= 600);
});

test("Thomas's test: the two texts since our question are what they said, the earlier ones are context", () => {
  const texts = [
    { direction: 'out', body: 'Is this Testing Lead?' },
    { direction: 'in', body: 'Ya' },
    { direction: 'out', body: "I saw your company testing lead on social media and I can tell that you're good at what you do. How long have you guys been in business?" },
    { direction: 'in', body: 'Just a few months' },
    { direction: 'out', body: "That's awesome, congrats on getting it going! And how long has your company been on social media?" },
    { direction: 'in', body: 'Probably like 2 months' },
    { direction: 'in', body: 'Why' },
  ];
  const ex = shapeExample(texts, 'Fair question! I make social media flyers for businesses, and 2 months is a great start.', { business: 'Testing Lead', intro: true });
  assert.equal(ex.said, 'Probably like 2 months\nWhy');
  assert.equal(ex.before.length, 5);
  assert.deepEqual(ex.before[0], ['out', 'Is this [business]?']);
  assert.match(ex.before[2][1], /your company \[business\] on social media/);
  assert.equal(ex.stage, 'warm');
  assert.equal(ex.spanish, false);
});

test('the warm-up ends once the examples went out', () => {
  assert.equal(wasWarm([{ direction: 'out', body: 'How long in business?' }], true), true);
  assert.equal(wasWarm([{ direction: 'out', body: 'How long in business?' }], false), false);
  assert.equal(wasWarm([{ direction: 'out', body: 'Do any of these three stick out to you?' }], true), false);
  assert.equal(wasWarm([{ direction: 'out', body: 'Here', pictures: ['https://x/intro-1.mp4'] }], true), false);
});

test('Spanish is noticed, English is not', () => {
  assert.ok(looksSpanish('Sí, tenemos 5 años con la empresa'));
  assert.ok(!looksSpanish('Probably like 2 months'));
});

test('what the owner typed: required, two texts at most, cleaned', () => {
  assert.match(/** @type {any} */ (readMine('  ')).error, /Skip/);
  assert.match(/** @type {any} */ (readMine('x'.repeat(481))).error, /480/);
  assert.deepEqual(readMine(' Nice! Call me at 602-555-0100 ', 'Ace'), { mine: 'Nice! Call me at [number]' });
});

const url = process.env.TEST_DATABASE_URL;

test('the queue shows the newest bot reply not yet trained, and Save / Skip take it off', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { nextToTrain, saveTraining, savedTraining, changeTraining } = await import('../lib/training.js');
  await ensureSchema();
  const [lead] = await sql`insert into leads (page_id, business, phone) values (${`train-${Date.now()}`}, 'Testing Lead', '6025550188') returning id`;
  try {
    const add = async (direction, body, mins) =>
      (
        await sql`insert into texts (lead_id, phone, direction, body, created_at) values (${lead.id}, '6025550188', ${direction}, ${body}, now() - make_interval(mins => ${mins})) returning id`
      )[0].id;
    await add('out', 'How long have you guys been in business?', 10);
    const a = await add('in', 'Probably like 2 months', 9);
    const b = await add('in', 'Why', 8);
    await add('out', 'Fair question! I make social media flyers', 7);
    await sql`insert into bot_drafts (lead_id, kind, body, status, reply_to, sent_at) values
      (${lead.id}, 'reply', 'Fair question! I make social media flyers', 'sent', ${b}, now() - interval '7 minutes'),
      (${lead.id}, 'reply', 'Your flyer is made: https://x/pay/abc', 'sent', ${a}, now()),
      (${lead.id}, 'reply', 'not sent yet', 'draft', ${a}, now())`;
    const next = await nextToTrain();
    assert.equal(Number(next.text_id), Number(b)); // the pay-link text and the unsent draft are never shown
    assert.equal(next.texts.at(-1).body, 'Why');
    assert.ok(next.left >= 1);
    assert.ok(await saveTraining(Number(b), 'Good question! I make flyers for businesses. Mind if I send three?'));
    const [row] = await sql`select * from bot_training where text_id = ${b}`;
    assert.equal(row.said, 'Probably like 2 months\nWhy');
    assert.equal(row.bot_said, 'Fair question! I make social media flyers');
    assert.equal(row.stage, 'order');
    assert.notEqual(Number((await nextToTrain())?.text_id), Number(b));
    assert.ok((await savedTraining()).some((r) => Number(r.id) === Number(row.id)));
    await changeTraining(Number(row.id), null); // Remove: no longer read, and not shown again
    assert.ok(!(await savedTraining()).some((r) => Number(r.id) === Number(row.id)));
    assert.equal(await saveTraining(999999999, 'x'), false);
  } finally {
    await sql`delete from bot_training where lead_id = ${lead.id}`;
    await sql`delete from leads where id = ${lead.id}`;
    await sql.end();
  }
});
