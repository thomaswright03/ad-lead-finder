import test from 'node:test';
import assert from 'node:assert/strict';
import { INTRO_TEXT, introMessage } from '../lib/consentWords.js';

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;
const NOON = new Date('2026-12-11T19:00:00Z'); // noon in Phoenix

// Gecko Service Pros, 2026-12-11 (Thomas's screenshot): text 1 "Is this Gecko Service Pros?" got their
// texting system's opt-in welcome, and the bot answered it as a STOP and blocked the lead. Then Noel P.
// answered "Yes it is". Now the welcome changes nothing and Noel's answer gets the intro.
test('"I know them": the business\'s automatic opt-in welcome is not a STOP; the person\'s answer gets the intro', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) process.env[k] = 'test-not-real';
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { knowThem } = await import('../lib/knowThem.js');
  const { applyReadings, handleInbound } = await import('../lib/inbound.js');
  const { addTag, tagsOf } = await import('../lib/tags.js');
  await ensureSchema();
  const tag = `gecko-${Date.now()}`;
  const phone = `480805${String(Date.now()).slice(-4)}`;
  const sent = [];
  const send = async (to, body, _post, pictures) => {
    sent.push({ to, body, pictures });
    return { sid: `SM${tag}${sent.length}`, status: 'queued' };
  };
  let id = 0;
  let nikiId = 0;
  let nikiPhone = '';
  let peronId = 0;
  let peronPhone = '';
  let cceId = 0;
  let ccePhone = '';
  let mmId = 0;
  let mmPhone = '';
  try {
    await sql`delete from bot_settings where key in ('test_phones', 'intro_text', 'intro_warmup_text', 'intro_first_text')`;
    await sql`insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'`;
    await sql`insert into bot_settings (key, value) values ('mode', 'on') on conflict (key) do update set value = 'on'`;
    [{ id }] =
      await sql`insert into leads (page_id, business, kind, phone, status, trade) values (${tag}, 'Gecko Service Pros', 'call', ${phone}, 'new', 'garage door repair') returning id`;
    await sql`insert into dnc_checks (phone, listed) values (${phone}, false) on conflict (phone) do update set listed = false, checked_at = now()`;
    assert.deepEqual(await knowThem(id, 'Thomas Wright', { now: NOON, send }), { ok: true, sent: true });
    assert.equal(sent[0].body, 'Is this gecko service pros?');
    const [lead] = await sql`select * from leads where id = ${id}`;
    const reply = async (body) => {
      const [{ id: textId }] = await sql`insert into texts (lead_id, phone, direction, body) values (${id}, ${phone}, 'in', ${body}) returning id`;
      return handleInbound({ lead, phone, body, textId, send });
    };

    const welcome =
      '[Gecko Service Pros Inc.]: You are now opted-in to receive SMS messages. For help, reply HELP. To opt-out, reply STOP. Message and data rates may apply. Message frequency varies.';
    assert.equal(await reply(welcome), 'automated_welcome');
    assert.equal(sent.length, 1, 'no "got it, you won\'t get any more texts" and no intro yet');
    assert.ok(!(await tagsOf(id)).includes('ai-opted-out'));
    assert.equal((await sql`select 1 from text_optouts where phone = ${phone}`).length, 0);
    const [waiting] = await sql`select yes_at from text_consents where phone = ${phone}`;
    assert.equal(waiting.yes_at, null);

    assert.equal(await reply('Noel P. from Gecko Service Pros Inc.:\n\nYes it is, what can we help you with today?'), 'reading_answer');
    // The bot run's AI reads it as them (Thomas, 12-11), then the intro goes.
    await sql`update text_consents set reading = 'them' where phone = ${phone}`;
    await applyReadings({ send, phone });
    assert.equal(sent.length, 2);
    assert.equal(sent[1].body, introMessage(INTRO_TEXT, 'Gecko Service Pros'));
    assert.ok(!sent[1].pictures?.length); // the videos go with the bot's pitch after the warm-up (2026-12-12)

    // A real STOP afterwards is still a stop.
    assert.equal(await reply('STOP'), 'opted_out');
    assert.ok((await tagsOf(id)).includes('ai-opted-out'));
    // Mogollon Chimney Sweeps, 12-11 4:51 PM: "Stop" then an insult. Clearly not interested: noted, no person.
    assert.equal(await reply('You guys are jackasses 🖕🖕'), 'skipped_opted_out');
    assert.ok(!(await tagsOf(id)).includes('ai-needs-human'));
    assert.equal(sent.length, 2);
    // A question after the stop still goes to a person.
    assert.equal(await reply('wait how much was it?'), 'skipped_opted_out');
    assert.ok((await tagsOf(id)).includes('ai-needs-human'));

    // Niki Loves Photography, 12-11 4:35 PM: a plain "Yes." needs no AI reading, so the intro goes out
    // the moment it arrives instead of after a bot run (she waited 6 minutes).
    const niki = `480408${String(Date.now()).slice(-4)}`;
    nikiPhone = niki;
    [{ id: nikiId }] = await sql`insert into leads (page_id, business, kind, phone, status) values (${`${tag}-n`}, 'Niki Loves Photography', 'call', ${niki}, 'new') returning id`;
    await sql`insert into dnc_checks (phone, listed) values (${niki}, false) on conflict (phone) do update set listed = false, checked_at = now()`;
    assert.deepEqual(await knowThem(nikiId, 'Thomas Wright', { now: NOON, send }), { ok: true, sent: true });
    const before = sent.length;
    const [nikiLead] = await sql`select * from leads where id = ${nikiId}`;
    const [{ id: yesId }] = await sql`insert into texts (lead_id, phone, direction, body) values (${nikiId}, ${niki}, 'in', 'Yes.') returning id`;
    assert.equal(await handleInbound({ lead: nikiLead, phone: niki, body: 'Yes.', textId: yesId, send }), 'consent_recorded');
    assert.equal(sent.length, before + 1);
    assert.equal(sent.at(-1).body, introMessage(INTRO_TEXT, 'Niki Loves Photography'));
    assert.ok(!sent.at(-1).pictures?.length);

    // Peron Tree Service LLC, 12-11 6:13 PM: "Yes who's asking" got a warm-up question that ignored it, and
    // the bot later blurted "this is Thomas with Wright AI Solutions" with the pitch. Now text 2 answers
    // with a first name only (never the company), then asks the warm-up question.
    const peron = `520373${String(Date.now()).slice(-4)}`;
    peronPhone = peron;
    [{ id: peronId }] =
      await sql`insert into leads (page_id, business, kind, phone, status, trade) values (${`${tag}-p`}, 'Peron Tree Service LLC', 'call', ${peron}, 'new', 'tree service') returning id`;
    await sql`insert into dnc_checks (phone, listed) values (${peron}, false) on conflict (phone) do update set listed = false, checked_at = now()`;
    assert.deepEqual(await knowThem(peronId, 'Thomas Wright', { now: NOON, send }), { ok: true, sent: true });
    const [peronLead] = await sql`select * from leads where id = ${peronId}`;
    const [{ id: askId }] = await sql`insert into texts (lead_id, phone, direction, body) values (${peronId}, ${peron}, 'in', ${"Yes who's asking"}) returning id`;
    assert.equal(await handleInbound({ lead: peronLead, phone: peron, body: "Yes who's asking", textId: askId, send }), 'reading_answer');
    await sql`update text_consents set reading = 'them' where phone = ${peron}`;
    await applyReadings({ send, phone: peron });
    assert.equal(sent.at(-1).to, peron);
    assert.equal(sent.at(-1).body, `It's Thomas. ${introMessage(INTRO_TEXT, 'Peron Tree Service LLC')}`);
    assert.ok(!/Wright AI|Solutions/.test(sent.at(-1).body));

    // California Custom Electric, 12-12 1:07 PM: "Is this Michael?" went to a person. Now the bot gives
    // our first name and asks again, once; a plain yes then gets the warm-up question at once.
    const cce = `951713${String(Date.now()).slice(-4)}`;
    ccePhone = cce;
    [{ id: cceId }] =
      await sql`insert into leads (page_id, business, kind, phone, status, trade) values (${`${tag}-c`}, 'California Custom Electric', 'call', ${cce}, 'new', 'electrical contractor') returning id`;
    await sql`insert into dnc_checks (phone, listed) values (${cce}, false) on conflict (phone) do update set listed = false, checked_at = now()`;
    assert.deepEqual(await knowThem(cceId, 'Thomas Wright', { now: NOON, send }), { ok: true, sent: true });
    const cceSays = async (/** @type {string} */ body) => {
      const [{ id: t }] = await sql`insert into texts (lead_id, phone, direction, body) values (${cceId}, ${cce}, 'in', ${body}) returning id`;
      const [l] = await sql`select * from leads where id = ${cceId}`;
      return handleInbound({ lead: l, phone: cce, body, textId: t, send });
    };
    assert.equal(await cceSays('Is this Michael?'), 'reading_answer');
    await sql`update text_consents set reading = 'asks_back' where phone = ${cce}`;
    await applyReadings({ send, phone: cce });
    assert.equal(sent.at(-1).to, cce);
    assert.equal(sent.at(-1).body, "No, it's Thomas. Is this california custom electric?");
    assert.ok(!(await tagsOf(cceId)).includes('ai-needs-human'));
    // A second "is this ...?" back goes to a person.
    assert.equal(await cceSays('Is this Mike from the supply house?'), 'reading_answer');
    await sql`update text_consents set reading = 'asks_back' where phone = ${cce}`;
    const asked = sent.length;
    await applyReadings({ send, phone: cce });
    assert.equal(sent.length, asked);
    assert.ok((await tagsOf(cceId)).includes('ai-needs-human'));

    // Mobile Mechanic, 12-14: "?" to text 1 went to a person. Now: who we are and the question again, once
    // (here a plain "Is this X?" lead: "It's Thomas. Is this X?"); a second "?" goes to a person.
    const mm = `951714${String(Date.now()).slice(-4)}`;
    mmPhone = mm;
    [{ id: mmId }] =
      await sql`insert into leads (page_id, business, kind, phone, status, trade) values (${`${tag}-m`}, 'Mobile Mechanic', 'call', ${mm}, 'new', 'auto repair') returning id`;
    await sql`insert into dnc_checks (phone, listed) values (${mm}, false) on conflict (phone) do update set listed = false, checked_at = now()`;
    assert.deepEqual(await knowThem(mmId, 'Thomas Wright', { now: NOON, send }), { ok: true, sent: true });
    const mmSays = async (/** @type {string} */ body) => {
      const [{ id: t }] = await sql`insert into texts (lead_id, phone, direction, body) values (${mmId}, ${mm}, 'in', ${body}) returning id`;
      const [l] = await sql`select * from leads where id = ${mmId}`;
      return handleInbound({ lead: l, phone: mm, body, textId: t, send });
    };
    assert.equal(await mmSays('?'), 'reading_answer');
    await sql`update text_consents set reading = 'other' where phone = ${mm}`;
    await applyReadings({ send, phone: mm });
    assert.equal(sent.at(-1).to, mm);
    assert.equal(sent.at(-1).body, "It's Thomas. Is this mobile mechanic?");
    assert.ok(!(await tagsOf(mmId)).includes('ai-needs-human'));
    assert.equal(await mmSays('??'), 'reading_answer');
    await sql`update text_consents set reading = 'other' where phone = ${mm}`;
    const mmSent = sent.length;
    await applyReadings({ send, phone: mm });
    assert.equal(sent.length, mmSent);
    assert.ok((await tagsOf(mmId)).includes('ai-needs-human'));

    // Shade Tree Landscapes, 12-11 6:09 PM: they said no, the bot said a polite goodbye (tag ai-closed),
    // then "Thanks so much, Thomas! Take care". No reply, no person, Not interested.
    await addTag(nikiId, 'ai-closed');
    const shade = async (/** @type {string} */ body) => {
      const [{ id: t }] = await sql`insert into texts (lead_id, phone, direction, body) values (${nikiId}, ${niki}, 'in', ${body}) returning id`;
      const [l] = await sql`select * from leads where id = ${nikiId}`;
      return handleInbound({ lead: l, phone: niki, body, textId: t, send });
    };
    const quiet = sent.length;
    assert.equal(await shade('Thanks so much, Thomas! Take care and best of luck with your business. 🌿'), 'closed_goodbye');
    assert.equal(sent.length, quiet);
    assert.ok(!(await tagsOf(nikiId)).includes('ai-needs-human'));
    assert.equal((await sql`select status from leads where id = ${nikiId}`)[0].status, 'not_interested');
    // A question opens it again for the bot.
    assert.notEqual(await shade('actually how much are they?'), 'closed_goodbye');
    assert.ok(!(await tagsOf(nikiId)).includes('ai-closed'));
    assert.equal((await sql`select status from leads where id = ${nikiId}`)[0].status, 'messaged');
  } finally {
    await sql`delete from text_consents where phone = ${phone}`;
    await sql`delete from text_optouts where phone = ${phone}`;
    await sql`delete from texts where phone = ${phone}`;
    await sql`delete from text_consents where phone = ${nikiPhone}`;
    await sql`delete from text_consents where phone = ${mmPhone}`;
    await sql`delete from texts where phone = ${mmPhone}`;
    await sql`delete from texts where phone = ${nikiPhone}`;
    await sql`delete from text_consents where phone = ${peronPhone}`;
    await sql`delete from texts where phone = ${peronPhone}`;
    await sql`delete from text_consents where phone = ${ccePhone}`;
    await sql`delete from texts where phone = ${ccePhone}`;
    await sql`delete from leads where id in ${sql([id, nikiId, peronId, cceId, mmId])}`;
    await sql.end();
  }
});
