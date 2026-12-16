// "A finished flyer from my computer" on Signed up on the phone (Thomas, 2026-12-16): which uploads are accepted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OWN_FLYER_MAX, ownFlyerProblem } from '../lib/ownFlyer.js';

const mp4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0]);

test('an MP4 under the limit is accepted', () => {
  assert.equal(ownFlyerProblem({ size: 3_000_000 }, mp4), '');
});

test('no file, too big, and not an MP4 are each refused with words', () => {
  assert.match(ownFlyerProblem(null, mp4), /Choose the finished flyer/);
  assert.match(ownFlyerProblem({ size: 0 }, mp4), /Choose the finished flyer/);
  assert.match(ownFlyerProblem({ size: OWN_FLYER_MAX + 1 }, mp4), /too large/);
  assert.match(ownFlyerProblem({ size: 1000 }, new Uint8Array(20)), /not an MP4/);
  assert.match(ownFlyerProblem({ size: 1000 }, new Uint8Array(4)), /not an MP4/);
});
