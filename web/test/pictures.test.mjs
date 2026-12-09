import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchMedia } from '../lib/twilio.js';

process.env.TWILIO_ACCOUNT_SID = 'ACtest';
process.env.TWILIO_AUTH_TOKEN = 'tok';
const picture =
  (type, bytes = 10) =>
  async () =>
    new Response(Buffer.alloc(bytes, 1), { headers: { 'content-type': type } });

test('a texted picture is downloaded from Twilio with the account password', async () => {
  let seen;
  const pic = await fetchMedia('https://api.twilio.com/2010-04-01/Accounts/ACtest/Messages/MM1/Media/ME1', async (url, opts) => {
    seen = opts.headers.authorization;
    return new Response(Buffer.from('abc'), { headers: { 'content-type': 'image/jpeg; charset=binary' } });
  });
  assert.equal(pic.type, 'image/jpeg');
  assert.equal(pic.data.toString(), 'abc');
  assert.match(seen, /^Basic /);
});

test('the password is never sent to an address that is not Twilio', async () => {
  let called = false;
  const get = async () => {
    called = true;
    return new Response('x', { headers: { 'content-type': 'image/png' } });
  };
  for (const url of ['https://evil.example/pic.png', 'http://api.twilio.com/x', 'https://api.twilio.com.evil.example/x', '', undefined]) {
    assert.equal(await fetchMedia(url, get), null, String(url));
  }
  assert.equal(called, false);
});

test('only pictures of a sensible size are kept', async () => {
  const url = 'https://api.twilio.com/m';
  assert.equal(await fetchMedia(url, picture('video/mp4')), null);
  assert.equal(await fetchMedia(url, picture('text/html')), null);
  assert.equal(await fetchMedia(url, picture('image/png', 6 * 1024 * 1024)), null);
  assert.equal(await fetchMedia(url, picture('image/png', 0)), null);
  assert.equal(
    await fetchMedia(url, async () => {
      throw new Error('network down');
    }),
    null,
  );
  assert.ok(await fetchMedia(url, picture('image/webp')));
});
