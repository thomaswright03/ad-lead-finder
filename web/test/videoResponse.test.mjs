import assert from 'node:assert/strict';
import { test } from 'node:test';
import { videoResponse } from '../lib/videoResponse.js';

// iPhone Safari plays a video only from a server that answers byte ranges (Locks & Keys, 2026-12-15: the sample
// flyer showed a crossed-out play button in the conversation).
const data = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
const ask = (/** @type {string} */ range) => videoResponse(new Request('https://x/v', range ? { headers: { range } } : {}), data, 'video/mp4', { 'Cache-Control': 'private' });
const bytes = async (/** @type {Response} */ r) => [...new Uint8Array(await r.arrayBuffer())];

test('a video answers byte ranges the way iPhone Safari asks for them', async () => {
  const whole = await ask('');
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get('accept-ranges'), 'bytes');
  assert.equal(whole.headers.get('content-length'), '10');
  assert.equal(whole.headers.get('cache-control'), 'private');
  assert.deepEqual(await bytes(whole), [...data]);

  const probe = await ask('bytes=0-1'); // Safari's first ask
  assert.equal(probe.status, 206);
  assert.equal(probe.headers.get('content-range'), 'bytes 0-1/10');
  assert.equal(probe.headers.get('content-length'), '2');
  assert.deepEqual(await bytes(probe), [1, 2]);

  assert.deepEqual(await bytes(await ask('bytes=7-')), [8, 9, 10]);
  assert.deepEqual(await bytes(await ask('bytes=-3')), [8, 9, 10]);
  assert.deepEqual(await bytes(await ask('bytes=8-99')), [9, 10], 'an end past the file stops at its end');
  assert.equal((await ask('bytes=8-99')).headers.get('content-range'), 'bytes 8-9/10');

  const past = await ask('bytes=10-');
  assert.equal(past.status, 416);
  assert.equal(past.headers.get('content-range'), 'bytes */10');
  assert.equal((await ask('bytes=-0')).status, 416);
  // Several ranges at once: not done, so the whole file.
  assert.equal((await ask('bytes=0-1,4-5')).status, 200);
});
