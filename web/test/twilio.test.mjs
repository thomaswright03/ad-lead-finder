import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { fetchMedia, fetchMediaPatiently, isStart, isStop, sendSms, smsPlain, tenDigits, validSignature } from '../lib/twilio.js';
import { fill, TEMPLATES } from '../lib/templates.js';

test('phone numbers are reduced to ten digits', () => {
  assert.equal(tenDigits('602-555-0123'), '6025550123');
  assert.equal(tenDigits('+1 (602) 555-0123'), '6025550123');
  assert.equal(tenDigits('555-0123'), null);
});

test('only a correctly signed webhook is accepted', () => {
  const url = 'https://example.test/api/twilio/sms';
  const params = { To: '+16025550100', From: '+16025550123', Body: 'hi' };
  const data = url + 'Bodyhi' + 'From+16025550123' + 'To+16025550100';
  const sig = createHmac('sha1', 'secret').update(data).digest('base64');
  assert.equal(validSignature(url, params, sig, 'secret'), true);
  assert.equal(validSignature(url, { ...params, Body: 'changed' }, sig, 'secret'), false);
  assert.equal(validSignature(url, params, '', 'secret'), false);
  assert.equal(validSignature(url, params, sig, ''), false);
});

test('stop words are recognised and ordinary replies are not', () => {
  for (const w of ['STOP', ' stop. ', 'Unsubscribe', 'QUIT']) assert.equal(isStop(w), true, w);
  for (const w of ['please stop by tomorrow', 'sure', '']) assert.equal(isStop(w), false, w);
  assert.equal(isStart('START'), true);
});

test('a text goes to Twilio with the right sender and reports refusals', async () => {
  Object.assign(process.env, { TWILIO_ACCOUNT_SID: 'ACtest', TWILIO_AUTH_TOKEN: 'tok', TWILIO_FROM: 'MGabc' });
  let seen;
  const ok = async (url, init) => {
    seen = { url, init };
    return { ok: true, json: async () => ({ sid: 'SM1', status: 'queued' }) };
  };
  assert.deepEqual(await sendSms('602-555-0123', 'hello', ok), { sid: 'SM1', status: 'queued' });
  assert.match(seen.url, /Accounts\/ACtest\/Messages\.json$/);
  assert.equal(seen.init.body.get('To'), '+16025550123');
  assert.equal(seen.init.body.get('MessagingServiceSid'), 'MGabc');
  // Twilio is asked to report whether the text arrived, but only to a public https address.
  assert.equal(seen.init.body.get('StatusCallback'), null); // a local copy (http://localhost)
  process.env.APP_URL = 'https://calls.example';
  await sendSms('602-555-0123', 'hello', ok);
  assert.equal(seen.init.body.get('StatusCallback'), 'https://calls.example/api/twilio/status');
  delete process.env.APP_URL;
  const no = async () => ({ ok: false, status: 400, json: async () => ({ code: 21610, message: 'unsubscribed' }) });
  await assert.rejects(sendSms('6025550123', 'x', no), (e) => e.code === 21610);
  await assert.rejects(sendSms('123', 'x', ok));
  // A timeout may come after Twilio took the text: the message must not say it was not sent.
  const slow = async () => {
    const e = new Error('t');
    e.name = 'TimeoutError';
    throw e;
  };
  await assert.rejects(sendSms('6025550123', 'x', slow), (e) => /not known whether the text went out/.test(e.message) && !/Nothing was sent/.test(e.message));
});

test('scripts are filled in for the lead', () => {
  const lead = { business: "Joe's Fence", lazy_reasons: 'short post text, no button' };
  const t = fill(TEMPLATES[0].text, lead);
  assert.match(t, /^Saw Joe's Fence's ad/);
  assert.match(t, /There's no call button on it, so people have to hunt for your number\. I made these/);
  assert.doesNotMatch(t, /[{}]/);
  assert.doesNotMatch(fill(TEMPLATES[0].text, { business: 'X' }), / {2}/);
});

const MEDIA = 'https://api.twilio.com/2010-04-01/Accounts/ACtest/Messages/MM1/Media/ME1';
const answer = (status, type = 'image/jpeg', bytes = 10) => ({
  ok: status < 400,
  status,
  headers: new Headers(type ? { 'content-type': type } : {}),
  arrayBuffer: async () => new Uint8Array(bytes).buffer,
});
const noWait = async () => {};

test('a texted picture that is not ready yet (404) is fetched again instead of asking for it again', async () => {
  const replies = [answer(404), answer(404), answer(200)];
  let calls = 0;
  const get = async () => replies[calls++];
  const pic = await fetchMediaPatiently(MEDIA, { get, wait: noWait, deadline: Date.now() + 60_000 });
  assert.equal(calls, 3);
  assert.equal(pic.type, 'image/jpeg');
  assert.equal(pic.data.length, 10);
});

test('a network hiccup or busy Twilio is tried again, a refusal or a non-picture is not', async () => {
  let calls = 0;
  const flaky = async () => {
    calls += 1;
    if (calls === 1) throw Object.assign(new Error('reset'), { cause: { code: 'ECONNRESET' } });
    return calls === 2 ? answer(503) : answer(200, 'image/png');
  };
  assert.equal((await fetchMediaPatiently(MEDIA, { get: flaky, wait: noWait, deadline: Date.now() + 60_000 })).type, 'image/png');
  for (const a of [answer(401), answer(200, 'video/mp4'), answer(200, 'image/png', 6 * 1024 * 1024)]) {
    let n = 0;
    const get = async () => (n++, a);
    assert.equal(await fetchMediaPatiently(MEDIA, { get, wait: noWait, deadline: Date.now() + 60_000 }), null);
    assert.equal(n, 1, 'no second try when waiting cannot help');
  }
});

test('retries stop after the last pause and never pass the deadline', async () => {
  let n = 0;
  const get = async () => (n++, answer(404));
  assert.equal(await fetchMediaPatiently(MEDIA, { get, wait: noWait, pauses: [1, 1], deadline: Date.now() + 60_000 }), null);
  assert.equal(n, 3);
  n = 0;
  assert.equal(await fetchMediaPatiently(MEDIA, { get, wait: noWait, pauses: [30_000], deadline: Date.now() + 5_000 }), null);
  assert.equal(n, 1, 'a pause that would run past the deadline is not taken');
});

test('image/jpg is kept as a JPEG, and the password only goes to Twilio', async () => {
  assert.equal((await fetchMedia(MEDIA, async () => answer(200, 'image/jpg'))).type, 'image/jpeg');
  let asked = false;
  assert.equal(await fetchMedia('https://evil.example/x.jpg', async () => ((asked = true), answer(200))), null);
  assert.equal(asked, false);
});

test('look-alike quotes, dashes and dots are made plain so a text costs fewer parts; accents and emoji stay', async () => {
  assert.equal(smsPlain('It’s “great” — really… ok now'), 'It\'s "great" - really... ok now');
  assert.equal(smsPlain('¿Cuánto tiempo lleva? 👍'), '¿Cuánto tiempo lleva? 👍');
  /** @type {URLSearchParams | undefined} */ let sent;
  process.env.TWILIO_ACCOUNT_SID ??= 'AC1';
  await sendSms('6025550123', 'Can’t wait', async (_url, /** @type {any} */ init) => {
    sent = init.body;
    return new Response(JSON.stringify({ sid: 'SM1', status: 'queued' }), { status: 201 });
  });
  assert.equal(sent?.get('Body'), "Can't wait");
});
