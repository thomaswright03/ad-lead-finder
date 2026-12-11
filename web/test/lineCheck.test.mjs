import test from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
// lib/db.js reads DATABASE_URL when first loaded, so it is set before any import of it.
if (url) process.env.DATABASE_URL = url;
const { lineLabel, lookupLine } = await import('../lib/lineCheck.js');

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
  // Twilio refused or could not be reached: no answer, so nothing is kept and the text is not held up.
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

test('line types in plain words', () => {
  assert.equal(lineLabel('mobile'), 'Cell phone');
  assert.equal(lineLabel('nonFixedVoip'), 'Internet phone');
  assert.equal(lineLabel('sharedCost'), 'Other line');
  assert.equal(lineLabel(null), '');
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
  const phones = [land, cell, texted];
  try {
    await ensureSchema();
    const [lead] = await sql`insert into leads (page_id, business, kind, phone, status)
      values (${`lc:${stamp}`}, 'Desk Phone Plumbing', 'call', ${land}, 'interested') returning id`;
    let looked = 0;
    const lookup = async (/** @type {string} */ p) => (looked++, p === land ? { type: 'landline', carrier: 'Lumen' } : { type: 'mobile', carrier: 'Verizon' });

    assert.equal(await checkLineBeforeText(land, { leadId: lead.id, lookup }), 'it is a landline');
    assert.equal(await badNumber(land), "Twilio's line check says it is a landline");
    const [l] = await sql`select status, next_follow_up::text as d from leads where id = ${lead.id}`;
    assert.deepEqual({ ...l }, { status: 'callback', d: today() });
    // Asked again: the kept answer is used, Twilio is not paid twice.
    assert.equal(await checkLineBeforeText(land, { leadId: lead.id, lookup }), 'it is a landline');
    assert.equal(looked, 1);

    assert.equal(await checkLineBeforeText(cell, { lookup }), null);
    assert.equal(await checkLineBeforeText(cell, { lookup }), null);
    assert.equal(looked, 2);
    assert.deepEqual(await numberFacts(cell), { cant: null, line: 'mobile' });
    assert.deepEqual(await numberFacts(land), { cant: "Twilio's line check says it is a landline", line: 'landline' });

    // A number with texts already (ours or theirs) is not checked at all.
    await sql`insert into texts (phone, direction, body) values (${texted}, 'in', 'hi')`;
    assert.equal(await checkLineBeforeText(texted, { lookup }), null);
    assert.equal(looked, 2);

    // A failed check lets the text go and keeps nothing.
    await sql`delete from texts where phone = ${texted}`;
    assert.equal(await checkLineBeforeText(texted, { lookup: async () => null }), null);
    assert.deepEqual(await numberFacts(texted), { cant: null, line: null });

    // deliver() runs the check last, right before sending: a landline gets nothing.
    const { deliver } = await import('../lib/bot.js');
    await sql`delete from text_bad_numbers where phone = ${land}`;
    await sql`insert into dnc_checks (phone, listed) values (${land}, false) on conflict (phone) do update set listed = false, checked_at = now()`;
    let sent = 0;
    const res = await deliver(lead.id, 'Hi, this is Tom', { by: 'Tom', hello: true, lookup, send: async () => (sent++, { sid: 'x', status: 'queued' }) });
    assert.equal(sent, 0);
    assert.match(String(res.error), /can't reach this number \(it is a landline\)/);
    assert.equal(looked, 2);
  } finally {
    await sql`delete from line_checks where phone = any(${phones})`;
    await sql`delete from text_bad_numbers where phone = any(${phones})`;
    await sql`delete from texts where phone = any(${phones})`;
    await sql`delete from dnc_checks where phone = any(${phones})`;
    await sql`delete from leads where page_id = ${`lc:${stamp}`}`;
    await sql.end();
  }
});
