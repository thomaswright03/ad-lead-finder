import test from 'node:test';
import assert from 'node:assert/strict';
import { INTRO_PICTURES, INTRO_TEXT, introText } from '../lib/consentWords.js';

test('"I know them": Thomas\'s intro with the business name filled in, no LLC', () => {
  assert.equal(INTRO_TEXT, 'Hey COMPANY NAME I make flyers for businesses to post on social media. Which of these do you like best?');
  assert.equal(introText(INTRO_TEXT, 'Ace Fence LLC'), 'Hey Ace Fence I make flyers for businesses to post on social media. Which of these do you like best?');
  assert.equal(introText('Hi COMPANY NAME, COMPANY NAME!', 'Gila Landscaping'), 'Hi Gila Landscaping, Gila Landscaping!');
  assert.equal(introText('', 'Gila Landscaping'), introText(INTRO_TEXT, 'Gila Landscaping'));
  assert.equal(INTRO_PICTURES.length, 3);
});

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;
const NOON = new Date('2026-12-11T19:00:00Z'); // noon in Phoenix
const NIGHT = new Date('2026-12-11T09:00:00Z'); // 2 AM in Phoenix

test('"I know them" sends the intro with three videos, then any answer goes straight to the bot (no text 2)', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) process.env[k] = 'test-not-real';
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { knowThem, saveIntroTemplate } = await import('../lib/knowThem.js');
  const { handleInbound } = await import('../lib/inbound.js');
  const { tagsOf } = await import('../lib/tags.js');
  await ensureSchema();
  const tag = `knowthem-${Date.now()}`;
  const end = String(Date.now()).slice(-3);
  const phones = [`602555${end}1`, `602555${end}2`, `602555${end}3`, `602555${end}4`];
  const sent = [];
  const send = async (to, body, _post, pictures) => {
    sent.push({ to, body, pictures });
    return { sid: `SM${tag}${sent.length}`, status: 'queued' };
  };
  const ids = [];
  try {
    await sql`delete from bot_settings where key in ('test_phones', 'pause_all', 'intro_text')`;
    await sql`insert into bot_settings (key, value) values ('mode', 'on') on conflict (key) do update set value = 'on'`;
    for (const [i, p] of phones.entries()) {
      const [row] = await sql`insert into leads (page_id, business, kind, phone, status) values (${`${tag}-${i}`}, ${`Pool Co ${i} LLC`}, 'call', ${p}, 'new') returning id`;
      ids.push(row.id);
    }
    const [ok, night, unchecked, edited] = ids;
    await sql`insert into dnc_checks (phone, listed) values (${phones[0]}, false), (${phones[1]}, false), (${phones[3]}, false)
                on conflict (phone) do update set listed = false, checked_at = now()`;

    // In texting hours: one text, his words, the three videos, stored as the intro.
    const res = await knowThem(ok, 'Thomas Wright', { now: NOON, send });
    assert.deepEqual(res, { ok: true, sent: true });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].body, 'Hey Pool Co 0 I make flyers for businesses to post on social media. Which of these do you like best?');
    assert.equal(sent[0].pictures.length, 3);
    assert.ok(sent[0].pictures.every((/** @type {string} */ p) => /\/examples\/intro-[123]\.mp4$/.test(p)));
    const [consent] = await sql`select intro, yes_at, asked_by from text_consents where phone = ${phones[0]}`;
    assert.equal(consent.intro, true);
    assert.equal(consent.yes_at, null);
    assert.ok((await tagsOf(ok)).includes('ai-outreach-eligible'));
    const [act] = await sql`select outcome, by from activities where lead_id = ${ok} and outcome = 'know_them'`;
    assert.equal(act.by, 'Thomas Wright');
    // A second tap sends nothing.
    assert.match((await knowThem(ok, 'Thomas Wright', { now: NOON, send })).error, /already got a first text/);
    assert.equal(sent.length, 1);

    // Their answer opens texting and goes to the bot: no fixed text 2 with the older examples.
    const [lead] = await sql`select * from leads where id = ${ok}`;
    const [{ id: textId }] = await sql`insert into texts (lead_id, phone, direction, body) values (${ok}, ${phones[0]}, 'in', 'the second one') returning id`;
    const out = await handleInbound({ lead, phone: phones[0], body: 'the second one', textId, send });
    assert.equal(out, 'bot_started');
    assert.equal(sent.length, 1);
    const [opened] = await sql`select yes_at from text_consents where phone = ${phones[0]}`;
    assert.ok(opened.yes_at);

    // After hours where they are: it waits in the bot's queue for 8 AM, nothing is texted now.
    const late = await knowThem(night, 'Thomas Wright', { now: NIGHT, send });
    assert.equal(late.ok, true);
    assert.equal(late.sent, false);
    assert.equal(sent.length, 1);
    const [draft] = await sql`select kind, status from bot_drafts where lead_id = ${night}`;
    assert.deepEqual({ ...draft }, { kind: 'intro', status: 'queued' });
    assert.match((await knowThem(night, 'Thomas Wright', { now: NOON, send })).error, /already waiting/);

    // No Do Not Call check: refused, and nothing is marked on the lead.
    assert.match((await knowThem(unchecked, 'Thomas Wright', { now: NOON, send })).error, /Do Not Call/);
    assert.deepEqual(await tagsOf(unchecked), []);

    // Pause everything stops it too.
    await sql`insert into bot_settings (key, value) values ('pause_all', 'on') on conflict (key) do update set value = 'on'`;
    assert.match((await knowThem(edited, 'Thomas Wright', { now: NOON, send })).error, /paused/);
    await sql`insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'`;

    // His own wording from Settings.
    await saveIntroTemplate('Yo COMPANY NAME, which one?');
    assert.equal((await knowThem(edited, 'Thomas Wright', { now: NOON, send })).ok, true);
    assert.equal(sent.at(-1).body, 'Yo Pool Co 3, which one?');
  } finally {
    await sql`delete from bot_settings where key in ('intro_text', 'pause_all')`;
    await sql`delete from text_consents where phone in ${sql(phones)}`;
    await sql`delete from texts where phone in ${sql(phones)}`;
    await sql`delete from leads where id in ${sql(ids.length ? ids : [0])}`;
    await sql.end();
  }
});
