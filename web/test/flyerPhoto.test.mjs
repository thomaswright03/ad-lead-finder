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

test('only a paid order stuck on a photo can be made again, with one or two pictures', () => {
  assert.equal(refused({ status: 'paid', flyer_status: 'needs_photo' }), '');
  assert.equal(refused({ status: 'paid', flyer_status: 'failed' }), '');
  assert.match(refused({ status: 'paid', flyer_status: 'done' }), /already has a finished flyer/);
  assert.match(refused({ status: 'paid', flyer_status: null }), /already being made/);
  assert.match(refused({ status: 'unpaid', flyer_status: 'needs_photo' }), /not paid/);
  assert.match(refused(undefined), /gone/);
  const pic = { name: 'a.jpg', type: 'image/jpeg', size: 1000 };
  assert.equal(photoProblem([pic]), '');
  assert.match(photoProblem([]), /Choose a photo/);
  assert.match(photoProblem([pic, pic, pic]), /at most 2/);
  assert.match(photoProblem([{ name: 'x.pdf', type: 'application/pdf', size: 10 }]), /isn't a picture/);
  assert.match(photoProblem([{ ...pic, size: 9e6 }]), /too large/);
});
