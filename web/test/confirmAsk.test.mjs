// Text 1 after a yes on a call is the "Reply YES" confirmation (double opt-in, Thomas 2026-12-24, after
// the carriers rejected the 10DLC campaign with code 806). Only a YES opens texting; it gets the
// registered welcome with the three examples. The words match the public SMS page the carriers read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterConfirm, CONFIRM_ASK, CONFIRM_WELCOME, confirmAsk, isConfirmAsk, isHello, saysYes } from '../lib/consentWords.js';

test('the confirmation text carries what carriers ask for and is told apart from the older text 1', () => {
  assert.equal(confirmAsk(), CONFIRM_ASK);
  for (const words of [/^Wright AI Solutions: /, /Reply YES/, /Msg frequency varies/, /Msg & data rates may apply/, /Reply STOP to opt out, HELP for help\.$/])
    assert.match(CONFIRM_ASK, words);
  assert.ok(isConfirmAsk(CONFIRM_ASK) && isConfirmAsk(confirmAsk({ spanish: true })));
  assert.ok(!isHello(CONFIRM_ASK), 'not read as "Hey is this ...?": any answer must not open texting');
  assert.ok(!isConfirmAsk('Hey is this Ace Fence or the owner of Ace Fence?'));
  const yes = afterConfirm('Thomas Wright');
  assert.ok(yes.startsWith(`${CONFIRM_WELCOME} It's Thomas, we spoke on the phone`));
  assert.ok(afterConfirm('Bot', 'Mike Jones').includes("It's Mike,"));
  for (const t of ['YES', 'Yes.', 'yes please', 'Si']) assert.ok(saysYes(t), t);
  // The same words as the order site's public page (site/lib/smsWords.js), which names the brand by a constant.
  const site = readFileSync(new URL('../../site/lib/smsWords.js', import.meta.url), 'utf8');
  assert.ok(site.includes(CONFIRM_ASK.replace('Wright AI Solutions', '${BUSINESS}')), 'confirmation text differs from the SMS page');
  assert.ok(site.includes(CONFIRM_WELCOME.replace('Wright AI Solutions', '${BUSINESS}')), 'welcome text differs from the SMS page');
});

const url = process.env.TEST_DATABASE_URL;

test('after a yes on a call: one confirmation text, nothing until YES, then the welcome with the examples', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) process.env[k] = 'test-not-real';
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { deliver } = await import('../lib/bot.js');
  const { handleInbound } = await import('../lib/inbound.js');
  await ensureSchema();
  const tag = `confirm-${Date.now()}`;
  const phones = [`602577${String(Date.now()).slice(-4)}`, `602578${String(Date.now()).slice(-4)}`];
  const sent = [];
  const send = async (/** @type {string} */ to, /** @type {string} */ body, /** @type {any} */ _cb, /** @type {string[]} */ pictures) => {
    sent.push({ to, body, pictures: pictures || [] });
    return { sid: `SM${tag}${sent.length}`, status: 'queued' };
  };
  const ids = [];
  const hears = async (/** @type {number} */ i, /** @type {string} */ body) => {
    const [lead] = await sql`select * from leads where id = ${ids[i]}`;
    const [{ id }] = await sql`insert into texts (lead_id, phone, direction, body) values (${ids[i]}, ${phones[i]}, 'in', ${body}) returning id`;
    return handleInbound({ lead, phone: phones[i], body, textId: id, send });
  };
  try {
    await sql`insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'`;
    await sql`insert into bot_settings (key, value) values ('mode', 'on') on conflict (key) do update set value = 'on'`;
    for (const [i, phone] of phones.entries()) {
      const [{ id }] =
        await sql`insert into leads (page_id, business, kind, phone, status) values (${`${tag}-${i}`}, ${`Confirm Pools ${i}`}, 'call', ${phone}, 'new') returning id`;
      ids.push(id);
      await sql`insert into dnc_checks (phone, listed) values (${phone}, false) on conflict (phone) do update set listed = false, checked_at = now()`;
      await sql`insert into lead_tags (lead_id, tag) values (${id}, 'ai-outreach-eligible') on conflict do nothing`;
      const res = await deliver(id, confirmAsk(), { by: 'Thomas Wright', hello: true, send });
      assert.equal(res.ok, true, res.error);
    }
    assert.deepEqual(
      sent.map((s) => s.body),
      [CONFIRM_ASK, CONFIRM_ASK],
    );
    // A second text before their YES is refused, and an answer that is not a YES opens nothing.
    assert.match((await deliver(ids[0], 'Here are some examples', { by: 'Thomas Wright', send })).error, /have not answered the first text/);
    await hears(0, 'who is this?');
    assert.equal(sent.length, 2, 'nothing goes out on anything but a YES');
    assert.equal((await sql`select yes_at from text_consents where phone = ${phones[0]}`)[0].yes_at, null);
    // "No" goes to a person and nothing is sent.
    assert.equal(await hears(1, 'No'), 'first_text_not_them');
    assert.equal(sent.length, 2);
    assert.ok((await sql`select 1 from lead_tags where lead_id = ${ids[1]} and tag = 'ai-needs-human'`).length);
    // YES: permission is on file, and the welcome with the three examples goes out.
    assert.equal(await hears(0, 'YES'), 'consent_recorded');
    assert.equal(sent.length, 3);
    assert.equal(sent[2].body, afterConfirm('Thomas Wright'));
    assert.equal(sent[2].pictures.length, 3);
    const [c] = await sql`select yes_at, yes_body, wording from text_consents where phone = ${phones[0]}`;
    assert.ok(c.yes_at && c.yes_body === 'YES' && c.wording === CONFIRM_ASK);
  } finally {
    for (const phone of phones) {
      await sql`delete from text_consents where phone = ${phone}`;
      await sql`delete from texts where phone = ${phone}`;
      await sql`delete from dnc_checks where phone = ${phone}`;
    }
    await sql`delete from leads where page_id like ${`${tag}%`}`;
    await sql.end();
  }
});
