import test from 'node:test';
import assert from 'node:assert/strict';
import { AREA_BYTES, coveredAreas, dncState, inScan, newScan, scanLines } from '../lib/dncWords.js';

test('reads the registry text file into one bit per number of each area code', () => {
  const acc = newScan();
  const lines = ['602,5550001', '602,5550002', '6025550003', '602-555-0004', 'junk', '', '480,5550009', '602,5550002'];
  scanLines(lines, acc);
  assert.equal(acc.perArea.get('602'), 4); // the repeated number counts once
  assert.equal(acc.bits.get('602').length, AREA_BYTES);
  for (const n of ['6025550002', '6025550004', '4805550009']) assert.ok(inScan(acc, n), n);
  for (const n of ['6025550005', '4805550001', '6235550000']) assert.ok(!inScan(acc, n), n);
  // the same bit order as Postgres get_bit (db/schema.sql, dnc_on_saved_list): byte n >> 3, bit n & 7
  assert.equal(acc.bits.get('602')[5550002 >> 3], (1 << (5550001 & 7)) | (1 << (5550002 & 7)) | (1 << (5550003 & 7)) | (1 << (5550004 & 7)));
});

test('reads the registry XML file, area code by area code', () => {
  const acc = newScan();
  const xml = "<list><ac val='602'><ph val='5550001'/><ph val='5550002'/></ac><ac val='480'><ph val='5550001'/></ac></list>";
  scanLines(xml.split(/\r?\n|(?=<ph\s)/), acc);
  assert.equal(acc.lines, 3);
  assert.ok(inScan(acc, '4805550001') && inScan(acc, '6025550002') && !inScan(acc, '4805550002'));
});

test('a list of changes does not count as a whole area code', () => {
  const acc = newScan();
  scanLines(['6025550001,2026-12-01 10:00:00,A', '602,5550002'], acc);
  assert.deepEqual(coveredAreas(acc), []);
  for (let i = 0; i < 1000; i++) scanLines([`623,${String(5550000 + i)}`], acc);
  assert.deepEqual(coveredAreas(acc), ['623']);
});

test('a check is good for 31 days', () => {
  const now = new Date('2026-12-31T12:00:00Z');
  const on = (days, listed) => ({ listed, checked_at: new Date(now - days * 86400000) });
  assert.equal(dncState(undefined, now), 'unchecked');
  assert.equal(dncState(on(1, false), now), 'clear');
  assert.equal(dncState(on(30.9, false), now), 'clear');
  assert.equal(dncState(on(1, true), now), 'listed');
  assert.equal(dncState(on(32, false), now), 'stale');
  assert.equal(dncState(on(32, true), now), 'stale');
});
