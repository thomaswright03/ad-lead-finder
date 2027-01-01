import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bookingRefusal,
  callBackDue,
  callBackOverdue,
  emailFromTexts,
  onPriority,
  phoenixDay,
  priorityOrder,
  readCallBack,
  readWhatHappened,
  reminderText,
} from '../lib/priorityRules.js';

// Priority Leads (Thomas, 2026-12-17): who is on it, in which order, and the Interested form's rules.
const now = new Date('2026-12-17T20:00:00Z'); // 1 PM in Phoenix
const lead = (o = {}) => ({
  campaign: 'fbad5',
  status: 'interested',
  tags: [],
  replies: 2,
  replied_at: '2026-12-17T18:00:00Z',
  called_at: null,
  last_call: null,
  call_back_at: null,
  ...o,
});

test('the most texts sent to the bot first: a lead going from 1 to 4 jumps above three leads with 3', () => {
  const rows = [
    { id: 'a', replies: 3, replied_at: '2026-12-17T19:00:00Z', call_back_at: null },
    { id: 'b', replies: 3, replied_at: '2026-12-17T19:10:00Z', call_back_at: null },
    { id: 'c', replies: 3, replied_at: '2026-12-17T19:20:00Z', call_back_at: null },
    { id: 'd', replies: 1, replied_at: '2026-12-17T10:00:00Z', call_back_at: null },
  ];
  assert.deepEqual(
    priorityOrder(rows, now).map((r) => r.id),
    ['c', 'b', 'a', 'd'],
  );
  rows[3] = { ...rows[3], replies: 4, replied_at: '2026-12-17T19:59:00Z' };
  assert.equal(priorityOrder(rows, now)[0].id, 'd');
});

test('a due call back goes above everyone, the oldest first; one set for later does not', () => {
  const rows = [
    { id: 'many', replies: 9, replied_at: '2026-12-17T19:00:00Z', call_back_at: null },
    { id: 'due2', replies: 1, replied_at: null, call_back_at: '2026-12-17T19:30:00Z' },
    { id: 'due1', replies: 1, replied_at: null, call_back_at: '2026-12-17T17:00:00Z' },
    { id: 'later', replies: 2, replied_at: null, call_back_at: '2026-12-18T17:00:00Z' },
  ];
  assert.deepEqual(
    priorityOrder(rows, now).map((r) => r.id),
    ['due1', 'due2', 'many', 'later'],
  );
  assert.equal(callBackOverdue(rows[2], now), true);
  assert.equal(callBackOverdue(rows[1], now), false);
  assert.equal(callBackDue(rows[3], now), false);
});

test('who is on Priority Leads', () => {
  assert.equal(onPriority(lead(), now), true);
  assert.equal(onPriority(lead({ replies: 0 }), now), false);
  // Only Facebook Campaign 5.0 conversations (Thomas, 2026-12-18).
  for (const campaign of [null, 'fbad', 'fbad2', 'fbad3']) assert.equal(onPriority(lead({ campaign }), now), false, String(campaign));
  for (const status of ['sold', 'do_not_call', 'not_interested', 'bad_number']) assert.equal(onPriority(lead({ status }), now), false, status);
  for (const t of ['ai-opted-out', 'ai-closed', 'marked-not-interested']) assert.equal(onPriority(lead({ tags: [t] }), now), false, t);
  // Called since their last text: off, until they text again.
  const called = lead({ called_at: '2026-12-17T19:00:00Z', last_call: 'interested' });
  assert.equal(onPriority(called, now), false);
  assert.equal(onPriority({ ...called, replied_at: '2026-12-17T19:30:00Z' }, now), true);
  // A call back brings them back at its time.
  assert.equal(onPriority({ ...called, call_back_at: '2026-12-17T21:00:00Z' }, now), false);
  assert.equal(onPriority({ ...called, call_back_at: '2026-12-17T19:59:00Z' }, now), true);
  // A call that reached nobody: back the next day (Phoenix), not the same day.
  const missed = lead({ called_at: '2026-12-17T19:00:00Z', last_call: 'no_answer' });
  assert.equal(onPriority(missed, now), false);
  assert.equal(onPriority(missed, new Date('2026-12-18T15:00:00Z')), true);
  assert.equal(phoenixDay('2026-12-18T06:59:00Z'), '2026-12-17');
});

test('Interested needs what happened and a call back time from now to 60 days out, in Phoenix time', () => {
  assert.equal(readCallBack('2026-12-18T14:30', now).at?.toISOString(), '2026-12-18T21:30:00.000Z');
  assert.match(readCallBack('', now).error || '', /Pick the day and time/);
  assert.match(readCallBack('2026-12-17T08:00', now).error || '', /already passed/);
  assert.match(readCallBack('2027-03-01T10:00', now).error || '', /60 days/);
  assert.match(readCallBack('tomorrow', now).error || '', /could not be read/);
  assert.equal(readWhatHappened('  Talked to Mike  ').text, 'Talked to Mike');
  assert.match(readWhatHappened('').error || '', /what happened/);
  assert.match(readWhatHappened('card 4242 4242 4242 4242').error || '', /card number/);
});

test('the order form gets the email they texted, the newest one', () => {
  assert.equal(
    emailFromTexts([
      { direction: 'in', body: 'old@x.com' },
      { direction: 'out', body: 'bot@wrightaisolutions.org' },
      { direction: 'in', body: 'Sure, use Mike@AceFence.com.' },
    ]),
    'mike@acefence.com',
  );
  assert.equal(emailFromTexts([{ direction: 'in', body: 'no email' }]), '');
});

// The call-back reminder text (Thomas, 2026-12-17: by text only, to the salesperson's own phone).
test('the reminder text: who to call, their number, the note, a link; Twilio books it 15 minutes to 35 days ahead', () => {
  const words = reminderText({ business: 'Sunset Pool Care', phone: '6025550101', what: 'Talked to Mike’s wife — call after lunch', link: 'https://x.test/priority?l=7' });
  assert.equal(words, "Call back now: Sunset Pool Care at 602-555-0101. Talked to Mike's wife - call after lunch https://x.test/priority?l=7");
  const long = reminderText({ business: 'B', phone: null, what: 'x'.repeat(200), link: 'L' });
  assert.ok(long.length < 120 && long.includes('...') && !long.includes(' at '));
  const now = new Date('2026-12-17T12:00:00Z');
  assert.match(bookingRefusal(new Date('2026-12-17T12:10:00Z'), now), /Under 16 minutes/);
  assert.equal(bookingRefusal(new Date('2026-12-17T13:00:00Z'), now), '');
  assert.equal(bookingRefusal(new Date('2027-01-20T12:00:00Z'), now), '');
  assert.match(bookingRefusal(new Date('2027-01-22T12:00:00Z'), now), /35 days/);
});

// The menu's count is worked out by the database (two numbers back, not a row per lead); it must put
// the same leads on the list as the page's own rules (onPriority). No phone and kind 'message', so the
// other database tests running at the same time (the refill and line checks) never count these leads.
test('the menu count picks the same leads as the Priority Leads page', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  await ensureSchema();
  const { priorityLeads, priorityIdsByDatabase } = await import('../lib/priority.js');
  const stamp = String(Date.now()).slice(-6);
  const lead = async (/** @type {string} */ name, /** @type {string} */ status = 'messaged', /** @type {string | null} */ campaign = 'fbad5') =>
    Number(
      (await sql`insert into leads (page_id, business, kind, status, campaign) values (${`prio-${name}-${stamp}`}, ${name}, 'message', ${status}, ${campaign}) returning id`)[0].id,
    );
  const text = (/** @type {number} */ id, /** @type {string} */ ago) =>
    sql`insert into texts (lead_id, phone, direction, body, created_at) values (${id}, '6020000000', 'in', 'hi', now() - ${ago}::interval)`;
  const call = (/** @type {number} */ id, /** @type {string} */ outcome, /** @type {string} */ ago) =>
    sql`insert into activities (lead_id, outcome, created_at) values (${id}, ${outcome}, now() - ${ago}::interval)`;
  const ids = {
    never: await lead('never called'),
    three: await lead('campaign 3.0', 'messaged', 'fbad3'),
    other: await lead('other campaign', 'messaged', null),
    after: await lead('texted after the call'),
    before: await lead('called after the text'),
    due: await lead('call back due'),
    later: await lead('call back later'),
    missed: await lead('missed two days ago'),
    sold: await lead('sold', 'sold'),
    stopped: await lead('opted out'),
  };
  for (const id of Object.values(ids)) await text(id, '3 hours');
  await text(ids.after, '10 minutes');
  await call(ids.after, 'interested', '1 hour');
  await call(ids.before, 'interested', '1 hour');
  await call(ids.due, 'interested', '1 hour');
  await call(ids.later, 'interested', '1 hour');
  await call(ids.missed, 'no_answer', '2 days');
  await sql`update leads set call_back_at = now() - interval '5 minutes' where id = ${ids.due}`;
  await sql`update leads set call_back_at = now() + interval '1 day' where id = ${ids.later}`;
  await sql`insert into lead_tags (lead_id, tag) values (${ids.stopped}, 'ai-opted-out')`;
  try {
    const mine = new Set(Object.values(ids));
    const page = (await priorityLeads())
      .map((l) => Number(l.id))
      .filter((id) => mine.has(id))
      .sort();
    const menu = (await priorityIdsByDatabase()).filter((id) => mine.has(id)).sort();
    assert.deepEqual(menu, page);
    assert.deepEqual(page, [ids.never, ids.after, ids.due, ids.missed].sort());
    // A partner never sees a lead they can't call or text (Thomas, 2026-12-31): the owner's Auto Send
    // leads are left out of the page and the menu count, until the bot needs a person.
    for (const id of [ids.never, ids.missed]) await sql`insert into activities (lead_id, outcome, created_at) values (${id}, 'know_them', now() - interval '3 days')`;
    await sql`insert into lead_tags (lead_id, tag) values (${ids.missed}, 'ai-needs-human')`;
    const ours = (/** @type {any[]} */ list) => list.filter((id) => mine.has(id)).sort();
    const open = [ids.after, ids.due, ids.missed].sort();
    assert.deepEqual(ours((await priorityLeads(new Date(), false)).map((l) => Number(l.id))), open);
    assert.deepEqual(ours(await priorityIdsByDatabase(false)), open);
    assert.deepEqual(ours((await priorityLeads()).map((l) => Number(l.id))), page, 'the owner still sees them');
  } finally {
    await sql`delete from leads where id in ${sql(Object.values(ids))}`;
    await sql.end();
  }
});

test('"Send the samples again" words', async () => {
  const { resendText } = await import('../lib/priorityRules.js');
  assert.equal(resendText(3), 'Here are the 3 flyers I made for you again.');
  assert.equal(resendText(1), 'Here is the flyer I made for you again.');
  assert.doesNotMatch(resendText(3) + resendText(1), /!/);
});

// English only (Thomas, 2026-12-19): E&P PRO showed the "Spanish" mark with the switch on, because the
// switch read only the first 600 letters of the ad and the mark reads all of it. Both now read the whole ad.
test('English only reads the whole ad, the same as the Spanish mark', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../lib/priority.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export async function spanishOf'));
  assert.match(body, /coalesce\(l\.post_text, ''\) as ad/);
  assert.doesNotMatch(body.slice(0, body.indexOf('return new Set(rows')), /left\(coalesce\(l\.post_text/);
  const { isSpanish } = await import('../lib/lang.js');
  const ad = `${'Landscaping artificial grass concrete fences pavers and more, free estimates, call us today. '.repeat(7)}Diseño de jardines, pasto artificial y cercas.`;
  assert.equal(isSpanish(ad.slice(0, 600)), false);
  assert.equal(isSpanish(ad), true);
});
