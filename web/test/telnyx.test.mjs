import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { lookupTelnyx, sendTelnyx, telnyxCode, telnyxOn, telnyxStatus, validTelnyxSignature } from '../lib/telnyx.js';

if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; // before lib/db.js first loads

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
// The raw 32-byte key, base64, as the Telnyx portal shows it.
const PUB = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
const signed = (raw, ts) => sign(null, Buffer.from(`${ts}|${raw}`), privateKey).toString('base64');

test('only a webhook Telnyx signed, and recently, is accepted', () => {
  const now = 1_800_000_000;
  const raw = '{"data":{"event_type":"message.received"}}';
  const sig = signed(raw, String(now));
  assert.equal(validTelnyxSignature(raw, String(now), sig, PUB, now), true);
  assert.equal(validTelnyxSignature(`${raw} `, String(now), sig, PUB, now), false); // body changed
  assert.equal(validTelnyxSignature(raw, String(now), sig, PUB, now + 301), false); // too old: a replay
  assert.equal(validTelnyxSignature(raw, String(now), sig, '', now), false); // no key set
  assert.equal(validTelnyxSignature(raw, String(now), '', PUB, now), false);
  assert.equal(validTelnyxSignature(raw, String(now), sig, 'not a key', now), false);
});

test("Telnyx's error codes become the Twilio codes the app already acts on", () => {
  assert.equal(telnyxCode('40001'), '30006'); // landline: Can't text
  assert.equal(telnyxCode(40300), '21610'); // STOP
  assert.equal(telnyxCode('40317'), '30019'); // pictures too big: words go alone
  assert.equal(telnyxCode('40006'), '30003'); // unreachable: given up after two
  assert.equal(telnyxCode('40999'), 'telnyx-40999'); // unknown: only noted
  assert.equal(telnyxCode(null), null);
  assert.equal(telnyxStatus('delivery_failed'), 'undelivered');
  assert.equal(telnyxStatus('sending_failed'), 'failed');
  assert.equal(telnyxStatus('delivered'), 'delivered');
  assert.equal(telnyxStatus('delivery_unconfirmed'), 'sent');
  assert.equal(telnyxStatus('weird'), null);
});

test('the switch: Telnyx only with TEXT_PROVIDER=telnyx and all its settings', () => {
  const keep = { ...process.env };
  try {
    Object.assign(process.env, { TELNYX_API_KEY: 'KEY', TELNYX_FROM: '+16235550100', TELNYX_PUBLIC_KEY: PUB });
    delete process.env.TEXT_PROVIDER;
    assert.equal(telnyxOn(), false); // a key alone moves only the line check
    process.env.TEXT_PROVIDER = 'Telnyx';
    assert.equal(telnyxOn(), true);
    delete process.env.TELNYX_PUBLIC_KEY;
    assert.equal(telnyxOn(), false); // webhooks could not be checked: stay on Twilio
  } finally {
    process.env = keep;
  }
});

test('a text goes to Telnyx with the number, pictures and webhook, and refusals carry Twilio codes', async () => {
  const keep = { ...process.env };
  try {
    Object.assign(process.env, { TELNYX_API_KEY: 'KEY', TELNYX_FROM: '+16235550100', TELNYX_MESSAGING_PROFILE_ID: 'prof' });
    let seen;
    const ok = async (url, init) => {
      seen = { url, init };
      return { ok: true, json: async () => ({ data: { id: 'msg-1', to: [{ status: 'queued' }] } }) };
    };
    assert.deepEqual(await sendTelnyx('6025550123', 'hello', ok, ['https://x.example/a.mp4'], 'https://calls.example/api/telnyx'), { sid: 'msg-1', status: 'queued' });
    assert.equal(seen.url, 'https://api.telnyx.com/v2/messages');
    assert.equal(seen.init.headers.authorization, 'Bearer KEY');
    assert.deepEqual(JSON.parse(seen.init.body), {
      from: '+16235550100',
      to: '+16025550123',
      text: 'hello',
      media_urls: ['https://x.example/a.mp4'],
      messaging_profile_id: 'prof',
      webhook_url: 'https://calls.example/api/telnyx',
    });
    const stop = async () => ({ ok: false, status: 400, json: async () => ({ errors: [{ code: '40300', title: 'Blocked (STOP)' }] }) });
    await assert.rejects(sendTelnyx('6025550123', 'hi', stop), (e) => e.code === 21610 && /STOP/.test(e.message));
    const down = async () => {
      throw Object.assign(new Error('x'), { name: 'TimeoutError' });
    };
    await assert.rejects(sendTelnyx('6025550123', 'hi', down), /not known whether the text went out/);
  } finally {
    process.env = keep;
  }
});

test("Telnyx's line check answers in the app's own line types", async () => {
  const keep = { ...process.env };
  try {
    process.env.TELNYX_API_KEY = 'KEY';
    const answer = (data) => async (url) => {
      assert.match(url, /number_lookup\/%2B16025550123\?type=carrier$/);
      return { ok: true, json: async () => ({ data }) };
    };
    assert.deepEqual(await lookupTelnyx('6025550123', answer({ valid_number: true, carrier: { type: 'mobile', normalized_carrier: 'Verizon' } })), {
      type: 'mobile',
      carrier: 'Verizon',
    });
    assert.deepEqual(await lookupTelnyx('6025550123', answer({ valid_number: true, carrier: { type: 'fixed line', name: 'Qwest' } })), { type: 'landline', carrier: 'Qwest' });
    assert.equal((await lookupTelnyx('6025550123', answer({ valid_number: true, carrier: { type: 'voip' } }))).type, 'fixedVoip');
    assert.equal((await lookupTelnyx('6025550123', answer({ valid_number: true, carrier: { type: 'fixed line or mobile' } }))).type, 'unknown');
    assert.equal((await lookupTelnyx('6025550123', answer({ valid_number: false }))).type, 'invalid');
    const refused = async () => ({ ok: false, status: 402, json: async () => ({ errors: [{ title: 'No balance' }] }) });
    assert.equal(await lookupTelnyx('6025550123', refused), null); // nothing kept: asked again next time
    delete process.env.TELNYX_API_KEY;
    assert.equal(await lookupTelnyx('6025550123', answer({})), null);
  } finally {
    process.env = keep;
  }
});

test('with a Telnyx key the line check asks Telnyx, unless LINE_CHECK=twilio', async () => {
  const keep = { ...process.env };
  try {
    const { lookupLine } = await import('../lib/lineCheck.js');
    Object.assign(process.env, { TELNYX_API_KEY: 'KEY', TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 'tok' });
    const asked = [];
    const get = async (url) => {
      asked.push(new URL(url).host);
      return url.includes('telnyx')
        ? { ok: true, json: async () => ({ data: { valid_number: true, carrier: { type: 'mobile' } } }) }
        : { ok: true, json: async () => ({ valid: true, line_type_intelligence: { type: 'mobile' } }) };
    };
    await lookupLine('6025550123', get);
    process.env.LINE_CHECK = 'twilio';
    await lookupLine('6025550123', get);
    assert.deepEqual(asked, ['api.telnyx.com', 'lookups.twilio.com']);
    // Telnyx refuses (no balance yet): Twilio answers instead, so the text does not wait.
    delete process.env.LINE_CHECK;
    asked.length = 0;
    const refusing = async (url) => {
      asked.push(new URL(url).host);
      return url.includes('telnyx')
        ? { ok: false, status: 403, json: async () => ({ errors: [{ title: 'Not permitted at this account level' }] }) }
        : { ok: true, json: async () => ({ valid: true, line_type_intelligence: { type: 'mobile' } }) };
    };
    assert.deepEqual(await lookupLine('6025550123', refusing), { type: 'mobile', carrier: null });
    assert.deepEqual(asked, ['api.telnyx.com', 'lookups.twilio.com']);
  } finally {
    process.env = keep;
  }
});

const url = process.env.TEST_DATABASE_URL;
test('Telnyx webhook: signed replies are saved, reports update the text and never go backwards', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  const keep = { ...process.env };
  process.env.DATABASE_URL = url;
  process.env.TELNYX_PUBLIC_KEY = PUB;
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { POST } = await import('../app/api/telnyx/route.js');
  const sid = `tx-status-${Date.now()}`;
  const inId = `tx-in-${Date.now()}`;
  const post = (event, good = true) => {
    const raw = JSON.stringify({ data: event });
    const ts = String(Math.floor(Date.now() / 1000));
    return POST(
      new Request('http://localhost/api/telnyx', {
        method: 'POST',
        body: raw,
        headers: { 'telnyx-timestamp': ts, 'telnyx-signature-ed25519': good ? signed(raw, ts) : signed(`${raw}x`, ts) },
      }),
    );
  };
  try {
    await ensureSchema();
    await sql`insert into texts (phone, direction, body, sid, status) values ('6025550191', 'out', 'hi', ${sid}, 'queued')`;
    const failed = { event_type: 'message.finalized', payload: { id: sid, to: [{ status: 'delivery_failed' }], errors: [{ code: '40002' }] } };
    assert.equal((await post(failed, false)).status, 403);
    assert.equal((await post(failed)).status, 200);
    assert.equal((await post({ event_type: 'message.sent', payload: { id: sid, to: [{ status: 'sent' }], errors: [] } })).status, 200); // late, out of order
    const [row] = await sql`select status, error_code from texts where sid = ${sid}`;
    assert.deepEqual({ ...row }, { status: 'undelivered', error_code: '30007' });

    const got = await post({ event_type: 'message.received', payload: { id: inId, from: { phone_number: '+16025550192' }, text: 'Who is this?', media: [] } });
    assert.equal(got.status, 200);
    const [reply] = await sql`select phone, direction, body from texts where sid = ${inId}`;
    assert.deepEqual({ ...reply }, { phone: '6025550192', direction: 'in', body: 'Who is this?' });
    assert.equal((await post({ event_type: 'message.received', payload: { id: inId, from: { phone_number: '+16025550192' }, text: 'Who is this?' } })).status, 200); // sent twice: kept once
    assert.equal((await sql`select count(*)::int as n from texts where sid = ${inId}`)[0].n, 1);
  } finally {
    await sql`delete from texts where sid in (${sid}, ${inId})`;
    await sql.end();
    process.env = keep;
  }
});
