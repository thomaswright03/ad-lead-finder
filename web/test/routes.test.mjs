// The calling app's own web addresses (app/api/*), called the way Twilio, the bot run and Vercel's
// cron call them: who is let in, and what an incoming text saves. Needs a throwaway database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';

const url = process.env.TEST_DATABASE_URL;

test('incoming texts, the bot send hook and the watchdog only answer to the right caller', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  process.env.TWILIO_AUTH_TOKEN = 'tok';
  process.env.TEXT_WEBHOOK_URL = 'https://calls.example/api/twilio/sms';
  delete process.env.CRON_SECRET;
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const sms = await import('../app/api/twilio/sms/route.js');
  const send = await import('../app/api/bot/send/route.js');
  const watchdog = await import('../app/api/watchdog/route.js');
  const phone = '6025550177';
  const sid = `SMin${Date.now()}`;
  const text = (fields, sign = true) => {
    const data = Object.keys(fields)
      .sort()
      .reduce((s, k) => s + k + fields[k], process.env.TEXT_WEBHOOK_URL);
    const signature = createHmac('sha1', 'tok').update(data).digest('base64');
    return sms.POST(
      new Request('http://localhost/api/twilio/sms', { method: 'POST', body: new URLSearchParams(fields), headers: sign ? { 'x-twilio-signature': signature } : {} }),
    );
  };
  const bearer = (route, token, method = 'POST') => route[method](new Request('http://localhost/x', { method, headers: token ? { authorization: `Bearer ${token}` } : {} }));
  try {
    await ensureSchema();
    const fields = { From: `+1${phone}`, Body: 'my card is 4242 4242 4242 4242 thanks', MessageSid: sid, NumMedia: '0' };

    // Twilio's signature is required; a forged text saves nothing.
    assert.equal((await text(fields, false)).status, 403);
    assert.equal((await sql`select count(*)::int n from texts where sid = ${sid}`)[0].n, 0);

    // A real one is saved once, with the card number hidden, and answered with empty TwiML.
    const res = await text(fields);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /<Response><\/Response>/);
    await text(fields); // Twilio retried the same message
    const rows = await sql`select body, direction from texts where sid = ${sid}`;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].direction, 'in');
    assert.doesNotMatch(rows[0].body, /4242 4242/);

    // The bot's send hook: a one-time token from the database, used once.
    assert.equal((await bearer(send, '')).status, 401);
    assert.equal((await bearer(send, 'x'.repeat(30))).status, 401);
    const token = randomBytes(24).toString('hex');
    await sql`insert into bot_tokens (token) values (${token})`;
    const ok = await bearer(send, token);
    assert.equal(ok.status, 200);
    assert.equal((await bearer(send, token)).status, 401); // spent
    // The jobs now store only the token's hash; the token itself still opens the door once.
    const { tokenHash, sameSecret } = await import('../lib/botToken.js');
    const hashed = randomBytes(24).toString('hex');
    await sql`insert into bot_tokens (token) values (${tokenHash(hashed)})`;
    assert.equal((await bearer(send, tokenHash(hashed))).status, 401); // what the table holds is not a token
    assert.equal((await bearer(send, hashed)).status, 200);
    assert.equal((await bearer(send, hashed)).status, 401);
    assert.equal(sameSecret('Bearer abc', 'Bearer abc'), true);
    assert.equal(sameSecret('Bearer abc', 'Bearer abd'), false);
    assert.equal(sameSecret(null, 'Bearer abc'), false);

    // The watchdog: the same token rule by POST; Vercel's cron by GET.
    assert.equal((await bearer(watchdog, 'y'.repeat(30))).status, 401);
    process.env.VERCEL_ENV = 'production'; // in production the secret is required, even when it is not set yet
    assert.equal((await bearer(watchdog, '', 'GET')).status, 401);
    process.env.CRON_SECRET = 'cron-secret-for-tests';
    assert.equal((await bearer(watchdog, 'wrong', 'GET')).status, 401);
  } finally {
    delete process.env.CRON_SECRET;
    delete process.env.VERCEL_ENV;
    await sql`delete from texts where sid = ${sid}`;
    await sql.end();
  }
});
