import test from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
// lib/db.js reads DATABASE_URL when first loaded, so it is set before any import of it.
if (url) process.env.DATABASE_URL = url;
const { freeLineAnswer, lineLabel, lineSaid, lookupLine, notTextableCode } = await import('../lib/lineCheck.js');

const answer = (status, body) => async () => ({ ok: status === 200, status, json: async () => body });

test('the line check reads Twilio Lookup answers', async () => {
  process.env.TWILIO_ACCOUNT_SID = 'AC1';
  process.env.TWILIO_AUTH_TOKEN = 'tok';
  let asked = '';
  const got = await lookupLine('6025550123', async (url) => {
    asked = String(url);
    return { ok: true, status: 200, json: async () => ({ valid: true, line_type_intelligence: { type: 'landline', carrier_name: 'Lumen' } }) };
  });
  assert.equal(asked, 'https://lookups.twilio.com/v2/PhoneNumbers/%2B16025550123?Fields=line_type_intelligence');
  assert.deepEqual(got, { type: 'landline', carrier: 'Lumen' });
  assert.deepEqual(await lookupLine('6025550123', answer(200, { valid: false })), { type: 'invalid', carrier: null });
  assert.deepEqual(await lookupLine('6025550123', answer(200, { valid: true, line_type_intelligence: { type: null, error_code: 60600 } })), {
    type: 'unknown',
    carrier: null,
  });
  // Twilio refused or could not be reached: no answer, so nothing is kept (deliver() holds the text).
  assert.equal(await lookupLine('6025550123', answer(401, { message: 'Authenticate' })), null);
  assert.equal(
    await lookupLine('6025550123', async () => {
      throw new Error('offline');
    }),
    null,
  );
  delete process.env.TWILIO_AUTH_TOKEN;
  assert.equal(await lookupLine('6025550123', answer(200, {})), null);
});

test('only a cell phone may get a first text', () => {
  assert.equal(notTextableCode('mobile'), null);
  // Arizona Cabinets, 12-11 6:06 PM: let through as an internet number, bounced 30006.
  assert.equal(notTextableCode('nonFixedVoip'), 'lookup_other');
  assert.equal(notTextableCode('landline'), 'lookup_landline');
  assert.equal(notTextableCode('invalid'), 'lookup_invalid');
  // The 2026-12-11 wave: office VoIP lines and lines Twilio could not type bounced with 30006.
  assert.equal(notTextableCode('fixedVoip'), 'lookup_voip');
  for (const t of ['unknown', 'tollFree', 'voicemail', 'pager', 'sharedCost', 'personal', 'uan', 'something new']) assert.equal(notTextableCode(t), 'lookup_other', t);
});

test('line types in plain words', () => {
  assert.equal(lineLabel('mobile'), 'Cell phone');
  assert.equal(lineLabel('nonFixedVoip'), 'Internet phone');
  assert.equal(lineLabel('sharedCost'), 'Other line');
  assert.equal(lineLabel(null), '');
  assert.equal(lineSaid('nonFixedVoip', 'Bandwidth'), 'Internet phone, Bandwidth');
  assert.equal(lineSaid('mobile', null), 'Cell phone');
  assert.equal(lineSaid(null, 'Bandwidth'), '');
});

test('before a first text: a landline is checked once, not texted, and its lead comes back to Call today', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  process.env.TWILIO_ACCOUNT_SID = 'AC1';
  process.env.TWILIO_AUTH_TOKEN = 'tok';
  process.env.TWILIO_FROM = '+16025550100';
  const { sql, today } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { checkLineBeforeText, numberFacts } = await import('../lib/lineCheck.js');
  const { badNumber } = await import('../lib/textFail.js');
  const stamp = Date.now();
  const land = `602${String(stamp).slice(-7)}`;
  const cell = `480${String(stamp).slice(-7)}`;
  const texted = `520${String(stamp).slice(-7)}`;
  const voip = `623${String(stamp).slice(-7)}`;
  const odd = `928${String(stamp).slice(-7)}`;
  const gv = `213${String(stamp).slice(-7)}`;
  const old = `415${String(stamp).slice(-7)}`;
  const phones = [land, cell, texted, voip, odd, gv, old];
  try {
    await ensureSchema();
    const [lead] = await sql`insert into leads (page_id, business, kind, phone, status)
      values (${`lc:${stamp}`}, 'Desk Phone Plumbing', 'call', ${land}, 'interested') returning id`;
    let looked = 0;
    const lookup = async (/** @type {string} */ p) => (looked++, p === land ? { type: 'landline', carrier: 'Lumen' } : { type: 'mobile', carrier: 'Verizon' });

    assert.deepEqual(await checkLineBeforeText(land, { leadId: lead.id, lookup }), { cant: 'it is a landline' });
    assert.equal(await badNumber(land), "Twilio's line check says it is a landline");
    const [l] = await sql`select status, next_follow_up::text as d from leads where id = ${lead.id}`;
    assert.deepEqual({ ...l }, { status: 'callback', d: today() });
    // Asked again: the kept answer is used, Twilio is not paid twice.
    assert.deepEqual(await checkLineBeforeText(land, { leadId: lead.id, lookup }), { cant: 'it is a landline' });
    assert.equal(looked, 1);

    assert.equal(await checkLineBeforeText(cell, { lookup }), null);
    assert.equal(await checkLineBeforeText(cell, { lookup }), null);
    assert.equal(looked, 2);
    assert.deepEqual(await numberFacts(cell), { cant: null, line: 'mobile', carrier: 'Verizon' });
    assert.deepEqual(await numberFacts(land), { cant: "Twilio's line check says it is a landline", line: 'landline', carrier: 'Lumen' });

    // A number with texts already (ours or theirs) is not checked at all.
    await sql`insert into texts (phone, direction, body) values (${texted}, 'in', 'hi')`;
    assert.equal(await checkLineBeforeText(texted, { lookup }), null);
    assert.equal(looked, 2);

    // A failed check holds the text and keeps nothing, so the next try asks again.
    await sql`delete from texts where phone = ${texted}`;
    assert.match(String((await checkLineBeforeText(texted, { lookup: async () => null }))?.held), /Not sent yet/);
    assert.deepEqual(await numberFacts(texted), { cant: null, line: null, carrier: null });

    // Office internet phone lines and lines Twilio cannot type are not texted either (the 12-11 wave).
    assert.deepEqual(await checkLineBeforeText(voip, { lookup: async () => ({ type: 'fixedVoip', carrier: 'RingCentral' }) }), {
      cant: 'it is an office internet phone line, which usually cannot get texts',
    });
    assert.match(String(await badNumber(voip)), /office internet phone line/);
    assert.deepEqual(await checkLineBeforeText(odd, { lookup: async () => ({ type: 'unknown', carrier: null }) }), { cant: 'the line check could not confirm it is a cell phone' });
    assert.deepEqual(await checkLineBeforeText(gv, { lookup: async () => ({ type: 'nonFixedVoip', carrier: 'Bandwidth' }) }), {
      cant: 'the line check could not confirm it is a cell phone',
    });
    assert.deepEqual(await numberFacts(gv), { cant: "Twilio's line check could not confirm it is a cell phone", line: 'nonFixedVoip', carrier: 'Bandwidth' });
    // A number already looked up before this rule (by the refill check, say) is judged by the new rule.
    await sql`insert into line_checks (phone, line_type) values (${old}, 'fixedVoip')`;
    assert.deepEqual(await checkLineBeforeText(old, { lookup: async () => assert.fail('asked Twilio twice') }), {
      cant: 'it is an office internet phone line, which usually cannot get texts',
    });

    // deliver() runs the check last, right before sending: a landline gets nothing.
    const { deliver } = await import('../lib/bot.js');
    await sql`delete from text_bad_numbers where phone = ${land}`;
    await sql`insert into dnc_checks (phone, listed) values (${land}, false) on conflict (phone) do update set listed = false, checked_at = now()`;
    let sent = 0;
    const res = await deliver(lead.id, 'Hi, this is Tom', { by: 'Tom', hello: true, lookup, send: async () => (sent++, { sid: 'x', status: 'queued' }) });
    assert.equal(sent, 0);
    assert.match(String(res.error), /can't reach this number \(it is a landline\)/);
    assert.equal(looked, 2);

    // deliver() when Twilio's check does not answer, or breaks: held, not sent, and it says so.
    const [lead2] = await sql`insert into leads (page_id, business, kind, phone, status)
      values (${`lc:${stamp}:2`}, 'Quiet Line Roofing', 'call', ${texted}, 'interested') returning id`;
    await sql`insert into dnc_checks (phone, listed) values (${texted}, false) on conflict (phone) do update set listed = false, checked_at = now()`;
    const fake = async () => (sent++, { sid: 'x', status: 'queued' });
    for (const failing of [async () => null, async () => Promise.reject(new Error('Twilio down'))]) {
      const held = await deliver(lead2.id, 'Is this Quiet Line Roofing?', { by: 'Tom', intro: true, lookup: failing, send: fake });
      assert.equal(sent, 0);
      assert.equal(held.held, true);
      assert.match(String(held.error), /Not sent yet/);
    }
    assert.equal(await badNumber(texted), null);
    // Once Twilio answers "cell phone", the same text goes.
    const ok = await deliver(lead2.id, 'Is this Quiet Line Roofing?', { by: 'Tom', intro: true, lookup, send: fake });
    assert.equal(ok.ok, true);
    assert.equal(sent, 1);
  } finally {
    await sql`delete from line_checks where phone = any(${phones})`;
    await sql`delete from text_bad_numbers where phone = any(${phones})`;
    await sql`delete from texts where phone = any(${phones})`;
    await sql`delete from dnc_checks where phone = any(${phones})`;
    await sql`delete from text_consents where phone = any(${phones})`;
    await sql`delete from leads where page_id like ${`lc:${stamp}%`}`;
    await sql.end();
  }
});

test('toll-free and impossible numbers are answered for free, without asking Twilio', async () => {
  const never = async () => {
    throw new Error('Twilio was asked');
  };
  assert.deepEqual(await lookupLine('8005550123', /** @type {any} */ (never)), { type: 'tollFree', carrier: null });
  assert.deepEqual(await lookupLine('6021234567', /** @type {any} */ (never)), { type: 'invalid', carrier: null });
  assert.deepEqual(await lookupLine('1025550123', /** @type {any} */ (never)), { type: 'invalid', carrier: null });
  assert.equal(freeLineAnswer('6025550123'), null);
  assert.equal(notTextableCode('tollFree'), 'lookup_other');
});
