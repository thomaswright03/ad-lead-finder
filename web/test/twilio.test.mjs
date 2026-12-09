import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { isStart, isStop, sendSms, tenDigits, validSignature } from '../lib/twilio.js';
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
