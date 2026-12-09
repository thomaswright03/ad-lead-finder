import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { appUrl, LIVE, siteUrl } from '../lib/urls.js';
import { deliveryLabel } from '../lib/textStatus.js';

test('the line under a text we sent says whether it arrived, in plain words', () => {
  assert.equal(deliveryLabel({ direction: 'in', status: 'received' }), null);
  assert.deepEqual(deliveryLabel({ direction: 'out', status: 'delivered' }), { text: 'Delivered', bad: false });
  assert.deepEqual(deliveryLabel({ direction: 'out', status: 'undelivered', error_code: '30007' }), { text: 'Not delivered: the carrier filtered it as spam', bad: true });
  assert.deepEqual(deliveryLabel({ direction: 'out', status: 'failed', error_code: '99999' }), { text: 'Not delivered: error 99999', bad: true });
});

test('only production falls back to the live address; a test copy links to itself', () => {
  assert.equal(appUrl({ env: { APP_URL: 'https://x.example/' } }), 'https://x.example');
  assert.equal(appUrl({ env: { VERCEL_ENV: 'production' } }), LIVE.app);
  assert.equal(appUrl({ self: true, env: { VERCEL_ENV: 'preview', VERCEL_URL: 'lead-calls-abc.vercel.app' } }), 'https://lead-calls-abc.vercel.app');
  assert.equal(appUrl({ env: {} }), 'http://localhost:3000');
  // The other app, seen from a preview: never the production address.
  assert.equal(siteUrl({ env: { VERCEL_ENV: 'preview', VERCEL_URL: 'lead-calls-abc.vercel.app' } }), 'http://localhost:3001');
  assert.equal(siteUrl({ env: { VERCEL_ENV: 'production' } }), LIVE.site);
});

const url = process.env.TEST_DATABASE_URL;
test('Twilio status reports are saved, signed only, and never go backwards', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  process.env.TWILIO_AUTH_TOKEN = 'tok';
  process.env.TEXT_STATUS_URL = 'https://calls.example/api/twilio/status';
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { POST } = await import('../app/api/twilio/status/route.js');
  const sid = `SMstatus${Date.now()}`;
  const report = (fields, sign = true) => {
    const data = Object.keys(fields)
      .sort()
      .reduce((s, k) => s + k + fields[k], process.env.TEXT_STATUS_URL);
    const signature = createHmac('sha1', 'tok').update(data).digest('base64');
    return POST(new Request('http://localhost/api/twilio/status', { method: 'POST', body: new URLSearchParams(fields), headers: sign ? { 'x-twilio-signature': signature } : {} }));
  };
  try {
    await ensureSchema();
    await sql`insert into texts (phone, direction, body, sid, status) values ('6025550190', 'out', 'hi', ${sid}, 'queued')`;
    assert.equal((await report({ MessageSid: sid, MessageStatus: 'undelivered', ErrorCode: '30007' }, false)).status, 403);
    assert.equal((await report({ MessageSid: sid, MessageStatus: 'undelivered', ErrorCode: '30007' })).status, 204);
    assert.equal((await report({ MessageSid: sid, MessageStatus: 'sent' })).status, 204); // late, out of order
    const [row] = await sql`select status, error_code from texts where sid = ${sid}`;
    assert.deepEqual({ ...row }, { status: 'undelivered', error_code: '30007' });
  } finally {
    await sql`delete from texts where sid = ${sid}`;
    await sql.end();
  }
});
