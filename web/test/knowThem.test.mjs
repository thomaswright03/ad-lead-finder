import test from 'node:test';
import assert from 'node:assert/strict';
import { FIRST_TEXT, FIRST_TEXT_ES, INTRO_PICTURES, INTRO_TEXT, introMessage, introText, STOP_LINE } from '../lib/consentWords.js';
import { DEFAULT_CAP, readCap } from '../lib/firstCapRules.js';

test('"I know them": Thomas\'s warm-up text 2 with the business name filled in, no LLC', () => {
  // 2026-12-12: no videos and no pitch in text 2; the bot chats about their business first.
  assert.equal(INTRO_TEXT, "I saw your company COMPANY NAME on social media and I can tell that you're good at what you do. How long have you guys been in business?");
  assert.equal(
    introText(INTRO_TEXT, 'Ace Fence LLC'),
    "I saw your company ace fence on social media and I can tell that you're good at what you do. How long have you guys been in business?",
  );
  assert.equal(introText('Hi COMPANY NAME, COMPANY NAME!', 'Gila Landscaping'), 'Hi gila landscaping, gila landscaping!');
  assert.equal(introText('', 'Gila Landscaping'), introText(INTRO_TEXT, 'Gila Landscaping'));
  assert.equal(INTRO_PICTURES.length, 3);
  assert.equal(introText(FIRST_TEXT, 'Ace Fence LLC'), 'Is this ace fence?');
});

test('"I know them" intro always carries the stop line, unless his wording already says STOP', () => {
  assert.equal(
    introMessage(INTRO_TEXT, 'Ace Fence LLC'),
    `I saw your company ace fence on social media and I can tell that you're good at what you do. How long have you guys been in business? ${STOP_LINE}`,
  );
  assert.equal(introMessage('Hi COMPANY NAME, reply STOP to opt out.', 'Ace Fence'), 'Hi ace fence, reply STOP to opt out.');
});

test('"I know them" in Spanish: the fixed Spanish question and intro, with the Spanish stop line', () => {
  assert.equal(introText(FIRST_TEXT_ES, 'Techos García LLC'), '¿Es usted techos garcía?');
  assert.equal(
    introMessage(INTRO_TEXT, 'Techos García LLC', { spanish: true }),
    'Vi su empresa techos garcía en redes sociales y se nota que son buenos en lo que hacen. ¿Cuánto tiempo llevan en el negocio? (si dice alto o stop, no le escribimos más)',
  );
});

test('first texts a day: 100 unless set, whole numbers 1 to 2000', () => {
  assert.equal(DEFAULT_CAP, 100);
  for (const [v, want] of [
    [null, 100],
    ['', 100],
    ['abc', 100],
    ['0', 100],
    ['-5', 100],
    ['40', 40],
    ['40.9', 40],
    [' 250 ', 250],
    ['99999', 2000],
  ])
    assert.equal(readCap(v), want, String(v));
});

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;
const NOON = new Date('2026-12-11T19:00:00Z'); // noon in Phoenix
const NIGHT = new Date('2026-12-11T09:00:00Z'); // 2 AM in Phoenix

test('"I know them" asks if it is them, then the warm-up question with no videos, then the bot', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) process.env[k] = 'test-not-real';
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { knowThem, saveFirstTemplate } = await import('../lib/knowThem.js');
  const { applyReadings, handleInbound, NOT_THEM_TEXT } = await import('../lib/inbound.js');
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
    await sql`delete from bot_settings where key in ('test_phones', 'intro_text', 'intro_warmup_text', 'intro_first_text')`;
    await sql`insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'`;
    await sql`insert into bot_settings (key, value) values ('mode', 'on') on conflict (key) do update set value = 'on'`;
    for (const [i, p] of phones.entries()) {
      const [row] = await sql`insert into leads (page_id, business, kind, phone, status) values (${`${tag}-${i}`}, ${`Pool Co ${i} LLC`}, 'call', ${p}, 'new') returning id`;
      ids.push(row.id);
    }
    const [ok, night, unchecked, edited] = ids;
    await sql`insert into dnc_checks (phone, listed) values (${phones[0]}, false), (${phones[1]}, false), (${phones[3]}, false)
                on conflict (phone) do update set listed = false, checked_at = now()`;

    // In texting hours: one text, only his first question, no videos yet.
    const res = await knowThem(ok, 'Thomas Wright', { now: NOON, send });
    assert.deepEqual(res, { ok: true, sent: true });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].body, 'Is this pool co 0?');
    assert.ok(!sent[0].pictures?.length);
    const [consent] = await sql`select intro, yes_at, asked_by from text_consents where phone = ${phones[0]}`;
    assert.equal(consent.intro, true);
    assert.equal(consent.yes_at, null);
    assert.ok((await tagsOf(ok)).includes('ai-outreach-eligible'));
    const [act] = await sql`select outcome, by from activities where lead_id = ${ok} and outcome = 'know_them'`;
    assert.equal(act.by, 'Thomas Wright');
    // A second tap sends nothing.
    assert.match((await knowThem(ok, 'Thomas Wright', { now: NOON, send })).error, /already got a first text/);
    assert.equal(sent.length, 1);

    // Their answer opens texting and gets his intro with the three videos (not the call lead's text 2).
    const [lead] = await sql`select * from leads where id = ${ok}`;
    const [{ id: textId }] = await sql`insert into texts (lead_id, phone, direction, body) values (${ok}, ${phones[0]}, 'in', 'yes who is this') returning id`;
    // The AI reads it first (Thomas, 12-11): nothing is sent until a bot run labels it.
    assert.equal(await handleInbound({ lead, phone: phones[0], body: 'yes who is this', textId, send }), 'reading_answer');
    assert.equal(sent.length, 1);
    const [pending] = await sql`select reading, reading_text_id, yes_at from text_consents where phone = ${phones[0]}`;
    assert.deepEqual({ ...pending, reading_text_id: Number(pending.reading_text_id) }, { reading: 'pending', reading_text_id: Number(textId), yes_at: null });
    // The bot run's AI says it is them (leadfinder/textbot.py read_answers), then the app acts on it, once.
    await sql`update text_consents set reading = 'them' where phone = ${phones[0]}`;
    assert.equal((await applyReadings({ send, phone: phones[0] })).them, 1);
    await applyReadings({ send, phone: phones[0] });
    assert.equal(sent.length, 2);
    // Since 2026-12-12 text 2 is the warm-up question, with no videos (they go with the bot's pitch).
    assert.equal(
      sent[1].body,
      `I saw your company pool co 0 on social media and I can tell that you're good at what you do. How long have you guys been in business? ${STOP_LINE}`,
    );
    assert.ok(!sent[1].pictures?.length);
    const [opened] = await sql`select yes_at from text_consents where phone = ${phones[0]}`;
    assert.ok(opened.yes_at);
    // Their answer goes to the bot, which carries on the warm-up; "who is this?" is the bot's to answer now.
    const [{ id: pick }] = await sql`insert into texts (lead_id, phone, direction, body) values (${ok}, ${phones[0]}, 'in', 'who is this? about 12 years') returning id`;
    assert.equal(await handleInbound({ lead, phone: phones[0], body: 'who is this? about 12 years', textId: pick, send }), 'bot_started');
    assert.ok(!(await tagsOf(ok)).includes('ai-needs-human'));
    assert.equal(sent.length, 2);

    // After hours where they are: it waits in the bot's queue for 8 AM, nothing is texted now.
    const late = await knowThem(night, 'Thomas Wright', { now: NIGHT, send });
    assert.equal(late.ok, true);
    assert.equal(late.sent, false);
    assert.equal(sent.length, 2);
    const [draft] = await sql`select kind, status from bot_drafts where lead_id = ${night}`;
    assert.deepEqual({ ...draft }, { kind: 'intro', status: 'queued' });
    assert.match((await knowThem(night, 'Thomas Wright', { now: NOON, send })).error, /already waiting/);
    // Texted or waiting for 8 AM, an "I know them" lead leaves the Call section for everyone (Thomas, 12-11).
    const known = await sql`select id, public.closer_intro(id) as known from leads where id in ${sql([ok, night, unchecked])} order by id`;
    assert.deepEqual(
      known.map((r) => r.known),
      [true, true, false],
    );

    // No Do Not Call check: refused, and nothing is marked on the lead.
    assert.match((await knowThem(unchecked, 'Thomas Wright', { now: NOON, send })).error, /Do Not Call/);
    assert.deepEqual(await tagsOf(unchecked), []);

    // His own wording from Settings.
    await saveFirstTemplate('Hey is this COMPANY NAME?');
    assert.equal((await knowThem(edited, 'Thomas Wright', { now: NOON, send })).ok, true);
    assert.equal(sent.at(-1).body, 'Hey is this pool co 3?');

    // "No, this is Bob's Plumbing": read as not them, one sorry text, the lead becomes Wrong number.
    const [lead3] = await sql`select * from leads where id = ${edited}`;
    const [{ id: no }] = await sql`insert into texts (lead_id, phone, direction, body) values (${edited}, ${phones[3]}, 'in', 'No this is Bobs Plumbing') returning id`;
    assert.equal(await handleInbound({ lead: lead3, phone: phones[3], body: 'No this is Bobs Plumbing', textId: no, send }), 'reading_answer');
    await sql`update text_consents set reading = 'not_them' where phone = ${phones[3]}`;
    await applyReadings({ send, phone: phones[3] });
    assert.equal(sent.at(-1).body, NOT_THEM_TEXT);
    assert.equal(sent.at(-1).to, phones[3]);
    const [gone] = await sql`select status from leads where id = ${edited}`;
    assert.equal(gone.status, 'bad_number');
    const n = sent.length;
    // Anything the AI can't place goes to a person, with nothing sent.
    await sql`update text_consents set reading = 'other' where phone = ${phones[3]}`;
    await applyReadings({ send, phone: phones[3] });
    assert.equal(sent.length, n);
    assert.ok((await tagsOf(edited)).includes('ai-needs-human'));

    // A Spanish ad (Thomas, 12-11): the Spanish question, then the Spanish intro with the same videos.
    const esPhone = `602555${end}5`;
    phones.push(esPhone);
    const [es] = await sql`insert into leads (page_id, business, kind, phone, status, post_text)
      values (${`${tag}-es`}, 'Techos García LLC', 'call', ${esPhone}, 'new', 'Reparación de techos, llame hoy para su cotización gratis') returning *`;
    ids.push(es.id);
    await sql`insert into dnc_checks (phone, listed) values (${esPhone}, false) on conflict (phone) do update set listed = false, checked_at = now()`;
    assert.equal((await knowThem(es.id, 'Thomas Wright', { now: NOON, send })).ok, true);
    assert.equal(sent.at(-1).body, '¿Es usted techos garcía?');
    const [{ id: si }] = await sql`insert into texts (lead_id, phone, direction, body) values (${es.id}, ${esPhone}, 'in', 'sí, ¿quién habla?') returning id`;
    assert.equal(await handleInbound({ lead: es, phone: esPhone, body: 'sí, ¿quién habla?', textId: si, send }), 'reading_answer');
    await sql`update text_consents set reading = 'them' where phone = ${esPhone}`;
    await applyReadings({ send, phone: esPhone });
    assert.match(sent.at(-1).body, /^Vi su empresa techos garcía en redes sociales .* \(si dice alto o stop, no le escribimos más\)$/);
    assert.ok(!sent.at(-1).pictures?.length);
  } finally {
    await sql`delete from bot_settings where key in ('intro_text', 'intro_warmup_text', 'intro_first_text')`;
    await sql`delete from text_consents where phone in ${sql(phones)}`;
    await sql`delete from texts where phone in ${sql(phones)}`;
    await sql`delete from leads where id in ${sql(ids.length ? ids : [0])}`;
    await sql.end();
  }
});
