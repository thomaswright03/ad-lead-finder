import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GOOGLE_STEPS, googleLink, photoProblem, refused } from '../lib/flyerPhoto.js';

test('the Google link searches images with the Creative Commons filter on', () => {
  const u = new URL(googleLink({ service: 'pool cleaning' }));
  assert.equal(u.hostname, 'www.google.com');
  assert.equal(u.searchParams.get('tbs'), 'sur:cl');
  assert.equal(u.searchParams.get('udm'), '2');
  assert.match(u.searchParams.get('q'), /pool cleaning/);
  assert.match(new URL(googleLink({ service: 'fence' })).searchParams.get('q'), /fence problem house/);
  assert.ok(GOOGLE_STEPS.some((s) => /CC0.*Public Domain.*CC BY/.test(s) && /NC, ND or SA/.test(s)));
});

test('only a paid order stuck on a photo can be made again, with one or two pictures', async () => {
  assert.equal(refused({ status: 'paid', flyer_status: 'needs_photo' }), '');
  assert.equal(refused({ status: 'paid', flyer_status: 'failed' }), '');
  assert.match(refused({ status: 'paid', flyer_status: 'done' }), /already has a finished flyer/);
  assert.match(refused({ status: 'paid', flyer_status: null }), /already being made/);
  assert.match(refused({ status: 'unpaid', flyer_status: 'needs_photo' }), /not paid/);
  assert.match(refused(undefined), /gone/);
  const jpeg = (name = 'a.jpg') => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])], name, { type: 'image/jpeg' });
  assert.equal(await photoProblem([jpeg()]), '');
  assert.match(await photoProblem([]), /Choose a photo/);
  assert.match(await photoProblem([jpeg(), jpeg(), jpeg()]), /at most 2/);
  assert.match(await photoProblem([new File(['%PDF-1.4'], 'x.pdf', { type: 'application/pdf' })]), /isn't a picture/);
  const big = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), new Uint8Array(9e6)], 'big.jpg', { type: 'image/jpeg' });
  assert.match(await photoProblem([big]), /too large/);
  // A script in an SVG, or a page renamed .jpg, is not a picture (security check round 3).
  assert.match(await photoProblem([new File(['<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'], 'x.svg', { type: 'image/svg+xml' })]), /isn't a picture/);
  assert.match(await photoProblem([new File(['<html><script>1</script></html>'], 'a.jpg', { type: 'image/jpeg' })]), /isn't a picture/);
});
