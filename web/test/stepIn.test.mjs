import test, { after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
after(async () => {
  if (url) await (await import('../lib/db.js')).sql.end();
});
const skip = !url && 'TEST_DATABASE_URL not set';

// Thomas, 2026-12-17: once a person calls, texts or emails a lead, the bot leaves it alone (nudges too)
// and the lead is theirs. Leads here have no phone and kind 'message', so other database tests running
// at the same time (the refill and line checks) never count them.
test('a person stepping in pauses the bot and makes the lead theirs, unless a salesperson already owns it; Undo puts it back', { skip }, async () => {
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  await ensureSchema();
  const { personSteppedIn, undoSteppedIn } = await import('../lib/stepIn.js');
  const { tagsOf } = await import('../lib/tags.js');
  const stamp = String(Date.now()).slice(-7);
  const rep = `steprep${stamp}`;
  await sql`insert into people (key, name, access) values (${rep}, ${rep}, 'sales')`;
  const lead = async (/** @type {string | null} */ owner) =>
    Number(
      (
        await sql`insert into leads (page_id, business, kind, status, owner) values (${`step-${stamp}-${owner}-${Math.random()}`}, 'Step In Test', 'message', 'messaged', ${owner}) returning id`
      )[0].id,
    );
  const free = await lead(null);
  const ownersOwn = await lead('TheOwner');
  const repsOwn = await lead(rep);
  const optedOut = await lead(null);
  await sql`insert into lead_tags (lead_id, tag) values (${optedOut}, 'ai-opted-out')`;
  try {
    const was = await personSteppedIn(free, 'Drew', 'called');
    assert.equal(was.paused, true);
    const [a] = await sql`select owner, bot_hold from leads where id = ${free}`;
    assert.equal(a.owner, 'Drew');
    assert.ok(a.bot_hold, 'the bot is held, so no replies, nudges or emails');
    assert.ok((await tagsOf(free)).includes('ai-paused'));
    // A second step-in changes nothing more.
    assert.equal((await personSteppedIn(free, 'Drew', 'texted')).paused, false);

    await personSteppedIn(ownersOwn, 'Drew', 'texted');
    assert.equal((await sql`select owner from leads where id = ${ownersOwn}`)[0].owner, 'Drew', "a lead only the owner's Auto Send started moves");
    await personSteppedIn(repsOwn, 'Drew', 'emailed');
    assert.equal((await sql`select owner from leads where id = ${repsOwn}`)[0].owner, rep, "a salesperson's lead stays theirs");
    assert.ok((await tagsOf(repsOwn)).includes('ai-paused'), 'but the bot still stops');
    assert.equal((await personSteppedIn(optedOut, 'Drew', 'called')).paused, false, 'a lead that said stop needs no pause');

    await undoSteppedIn(free, was);
    const [b] = await sql`select bot_hold from leads where id = ${free}`;
    assert.equal(b.bot_hold, null);
    assert.deepEqual(
      (await tagsOf(free)).filter((t) => t.startsWith('ai-')),
      [],
    );
    // The bot's own texts never count as a person stepping in.
    assert.equal((await personSteppedIn(free, 'Bot', 'texted')).paused, false);
  } finally {
    await sql`delete from leads where id in ${sql([free, ownersOwn, repsOwn, optedOut])}`;
    await sql`delete from people where key = ${rep}`;
  }
});

test('the call-back reminder is booked with Twilio for that minute and cancelled when the call back ends', { skip }, async () => {
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  await ensureSchema();
  const { bookReminder, cancelReminder, keepReminderPhone, reminderPhone } = await import('../lib/callBackText.js');
  const env = { ...process.env };
  Object.assign(process.env, { TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't', TWILIO_FROM: '+16025550000', TWILIO_MESSAGING_SERVICE: `MG${'a'.repeat(32)}` });
  const calls = /** @type {{ url: string, body: URLSearchParams }[]} */ ([]);
  const post = async (/** @type {string} */ u, /** @type {any} */ o) => (
    calls.push({ url: u, body: o.body }),
    new Response(JSON.stringify({ sid: `SM${calls.length}` }), { status: 201 })
  );
  const [{ id, ref }] = await sql`insert into leads (page_id, business, kind, status) values (${`remind-${Date.now()}`}, 'Remind Test', 'message', 'interested') returning id, ref`;
  try {
    const at = new Date(Date.now() + 2 * 3_600_000);
    const res = await bookReminder({ leadId: Number(id), ref, at, to: '(480) 555-0199', business: 'Remind Test', phone: '6025550101', what: 'Call after lunch' }, post);
    assert.deepEqual(res, { booked: true });
    assert.equal(calls.length, 1);
    const b = calls[0].body;
    assert.equal(b.get('To'), '+14805550199');
    assert.equal(b.get('ScheduleType'), 'fixed');
    assert.equal(b.get('MessagingServiceSid'), `MG${'a'.repeat(32)}`);
    assert.equal(b.get('SendAt'), at.toISOString().replace(/\.\d{3}Z$/, 'Z'));
    assert.match(String(b.get('Body')), /^Call back now: Remind Test at 602-555-0101\. Call after lunch https?:\/\/.*\/priority\?l=[0-9a-f]{32}$/);
    // Booking again cancels the first one.
    await bookReminder({ leadId: Number(id), ref, at, to: '4805550199', business: 'Remind Test', phone: null, what: '' }, post);
    assert.match(calls[1].url, /Messages\/SM1\.json$/);
    assert.equal(calls[1].body.get('Status'), 'canceled');
    await cancelReminder(Number(id), post);
    assert.match(calls[3].url, /Messages\/SM3\.json$/);
    assert.equal((await sql`select call_back_sms from leads where id = ${id}`)[0].call_back_sms, null);
    // Too soon: nothing booked.
    const soon = await bookReminder({ leadId: Number(id), ref, at: new Date(Date.now() + 5 * 60_000), to: '4805550199', business: 'x', phone: null, what: '' }, post);
    assert.equal(soon.booked, false);
    assert.equal(calls.length, 4);
    // The phone typed is kept for next time.
    const who = `RemindTester${Date.now()}`;
    await keepReminderPhone(who, '480-555-0199');
    assert.equal(await reminderPhone(who), '4805550199');
    await sql`delete from bot_settings where key = ${`remind_phone:${who.toLowerCase()}`}`;
  } finally {
    process.env = env;
    await sql`delete from leads where id = ${id}`;
  }
});

// "English only" on Priority Leads (Thomas, 2026-12-17): Spanish by their ad (the "Spanish" mark) or their texts.
test('English only leaves out leads whose ad or texts are Spanish', { skip }, async () => {
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  await ensureSchema();
  const { spanishOf } = await import('../lib/priority.js');
  const add = async (/** @type {string} */ name, /** @type {string} */ ad) =>
    Number(
      (await sql`insert into leads (page_id, business, kind, status, post_text) values (${`lang-${name}-${Date.now()}`}, ${name}, 'message', 'messaged', ${ad}) returning id`)[0]
        .id,
    );
  const ids = {
    adEs: await add('ad es', 'Limpieza de piscinas, llámenos hoy para una cotización gratis'),
    textEs: await add('text es', 'Pool cleaning, call us today'),
    en: await add('en', 'Pool cleaning, call us today for a free quote'),
  };
  await sql`insert into texts (lead_id, phone, direction, body) values (${ids.textEs}, '0000000000', 'in', 'Hola, sí me interesa, ¿cuánto cuesta?'),
              (${ids.en}, '0000000000', 'in', 'Yes, how much is it?')`;
  try {
    const es = await spanishOf(Object.values(ids));
    assert.deepEqual([...es].sort(), [ids.adEs, ids.textEs].sort());
    assert.equal((await spanishOf([])).size, 0);
  } finally {
    await sql`delete from leads where id in ${sql(Object.values(ids))}`;
  }
});
