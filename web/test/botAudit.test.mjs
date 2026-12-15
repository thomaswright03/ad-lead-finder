import test from 'node:test';
import assert from 'node:assert/strict';
import { shortName, tidyName, AD3_SAMPLES_TEXT, AD3_SAMPLES_TEXT_ES } from '../lib/consentWords.js';
import { isSpanish } from '../lib/lang.js';
import { disallowedLinks, liabilityFlags, stopRequestReason } from '../lib/safety.js';

// The bot audit of 2026-12-15: every text conversation was read; Thomas agreed to fix all but items 13 and 16.
// Needs a throwaway Postgres for the last test (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('audit: "Blocked" and "stay out of my messages" are a stop; ordinary uses of the word are not', () => {
  for (const s of ['Blocked', 'You are blocked', 'stay out of my messages', "I'm blocking you"]) assert.ok(stopRequestReason(s), s);
  for (const s of ['The road was blocked today so I am late', 'We unblock drains', 'Yes that is my ad']) assert.ok(!stopRequestReason(s), s);
});

test('audit: their own name with a dot is not a link, a house "for sale" is not our sale, a bare "Si" is not Spanish', () => {
  assert.deepEqual(disallowedLinks('Thanks mint.carpetcleaning, got it.', 'mint.carpetcleaning'), []);
  assert.ok(disallowedLinks('See evil.com for more', 'mint.carpetcleaning').length > 0);
  assert.ok(!liabilityFlags('Got it, once the house is for sale you will want one.').some((f) => /discount|sale/i.test(JSON.stringify(f))));
  assert.ok(liabilityFlags('It is on sale this week.').length > 0);
  assert.equal(isSpanish('Si'), false);
  assert.equal(isSpanish('Sí'), true);
  assert.equal(isSpanish('Si, es mi anuncio'), true);
  assert.equal(isSpanish('Si dígame?'), true);
  assert.equal(isSpanish("Si that's mine"), false);
});

test('audit: business names are tidied, and the samples text opens with no greeting', () => {
  assert.equal(tidyName('Desert Sun Pools | Weekly Service & Repairs'), 'Desert Sun Pools');
  assert.equal(shortName('A&B Hauling'), 'A & B Hauling');
  assert.ok(!/servi$|\.\.\.$/.test(shortName('Junk removal same day servi...')));
  // Thomas, 2026-12-15: "You don't say hey in the middle of a conversation." Who we are goes when they ask (whoWeAre).
  assert.ok(AD3_SAMPLES_TEXT.startsWith('I made this flyer for you.') && !AD3_SAMPLES_TEXT.includes('!'));
  assert.ok(AD3_SAMPLES_TEXT_ES.startsWith('Le hice este volante.') && !/[!¡]/.test(AD3_SAMPLES_TEXT_ES));
});

test(
  'audit: a later Yes is answered by the bot, "No" to the ad question keeps the number, and every text they sent is read',
  { skip: !url && 'TEST_DATABASE_URL not set' },
  async () => {
    process.env.DATABASE_URL = url;
    for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) process.env[k] = 'test-not-real';
    const { sql } = await import('../lib/db.js');
    const { ensureSchema } = await import('../lib/schema.js');
    const { applyReadings, handleInbound, NOT_THEM_TEXT } = await import('../lib/inbound.js');
    const { tagsOf } = await import('../lib/tags.js');
    await ensureSchema();
    const stamp = String(Date.now()).slice(-4);
    const ASK = 'Hey, is this your facebook ad?';
    const sent = [];
    const send = async (to, body) => {
      sent.push({ to, body });
      return { sid: `SMaudit${stamp}${sent.length}`, status: 'queued' };
    };
    const ids = [];
    const phones = [];
    /** A lead that got the ad question. @param {number} n @param {string} business */
    // kind 'message', so these leads never move the shared Call today count another test file measures (cantText).
    const asked = async (n, business) => {
      const phone = `48077${n}${stamp}`;
      const [{ id }] =
        await sql`insert into leads (page_id, business, kind, phone, status, campaign) values (${`audit-${n}-${stamp}`}, ${business}, 'message', ${phone}, 'messaged', 'fbad') returning id`;
      ids.push(id);
      phones.push(phone);
      await sql`delete from text_consents where phone = ${phone}`;
      await sql`insert into text_consents (phone, lead_id, wording, asked_by, intro) values (${phone}, ${id}, ${ASK}, 'Thomas Wright', true)`;
      await sql`insert into texts (lead_id, phone, direction, body, status) values (${id}, ${phone}, 'out', ${ASK}, 'delivered')`;
      const [lead] = await sql`select * from leads where id = ${id}`;
      const reply = async (/** @type {string} */ body) => {
        const [{ id: textId }] = await sql`insert into texts (lead_id, phone, direction, body) values (${id}, ${phone}, 'in', ${body}) returning id`;
        return { textId, did: await handleInbound({ lead, phone, body, textId, send }) };
      };
      return { id, phone, reply };
    };
    try {
      await sql`delete from bot_settings where key in ('test_phones', 'intro_text', 'intro_warmup_text', 'intro_first_text')`;
      await sql`insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'`;
      await sql`insert into bot_settings (key, value) values ('mode', 'on') on conflict (key) do update set value = 'on'`;

      // Thai Combination Massage: an address first (a person had to read it), then a plain "Yes" two hours later.
      const thai = await asked(1, 'Thai Combination');
      assert.equal((await thai.reply('2051 W Warner Rd')).did, 'reading_answer');
      await sql`update text_consents set reading = 'other' where phone = ${thai.phone}`;
      await applyReadings({ send, phone: thai.phone });
      assert.ok((await tagsOf(thai.id)).includes('ai-needs-human'));
      const before = sent.length;
      await thai.reply('Yes');
      assert.ok(!(await tagsOf(thai.id)).includes('ai-needs-human'), 'the bot takes the lead back on a plain yes');
      assert.equal(sent.length, before + 1, 'and text 2 goes out');
      const [{ yes_at: yesAt }] = await sql`select yes_at from text_consents where phone = ${thai.phone}`;
      assert.ok(yesAt);

      // Chandler's Tree: "No" to "is this your ad?" made the lead Wrong number for good.
      const tree = await asked(2, "Chandler's Tree");
      await tree.reply('No');
      await sql`update text_consents set reading = 'not_them' where phone = ${tree.phone}`;
      await applyReadings({ send, phone: tree.phone });
      assert.equal(sent.at(-1).body, NOT_THEM_TEXT);
      assert.ok(!NOT_THEM_TEXT.includes('!'));
      const [{ status }] = await sql`select status from leads where id = ${tree.id}`;
      assert.equal(status, 'messaged', 'not Wrong number: the ad is not theirs, the number may be right');
      assert.ok((await tagsOf(tree.id)).includes('ai-followups-stopped'));
      assert.equal((await tree.reply('I do own a tree business')).did, 'reading_answer', 'their next text is read again');

      // Two texts in a row: both are what they said, not only the last one.
      const two = await asked(3, 'Reyes Hauling');
      await two.reply('Yeah that one is mine');
      await two.reply('?');
      await sql`update text_consents set reading = 'them' where phone = ${two.phone}`;
      await applyReadings({ send, phone: two.phone });
      const notes = await sql`select body from lead_notes where lead_id = ${two.id}`.catch(() => []);
      const all = JSON.stringify(notes) + JSON.stringify(await sql`select notes from activities where lead_id = ${two.id}`.catch(() => []));
      assert.ok(/Yeah that one is mine/.test(all), 'the note quotes everything they wrote since our text');
    } finally {
      for (const id of ids) await sql`delete from leads where id = ${id}`;
      for (const phone of phones) await sql`delete from text_consents where phone = ${phone}`;
      await sql.end?.();
    }
  },
);
