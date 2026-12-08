import test from 'node:test';
import assert from 'node:assert/strict';
import { coveredAreas, dncState, newScan, scanLines } from '../lib/dncWords.js';

test('reads the registry text file and finds only our numbers', () => {
  const acc = newScan();
  const lines = ['602,5550001', '602,5550002', '6025550003', '602-555-0004', 'junk', '', '480,5550009'];
  scanLines(lines, new Set(['6025550002', '6025550004', '4805550009', '6235550000']), acc);
  assert.equal(acc.lines, 5);
  assert.deepEqual([...acc.found].sort(), ['4805550009', '6025550002', '6025550004']);
  assert.equal(acc.perArea.get('602'), 4);
});

test('reads the registry XML file, area code by area code', () => {
  const acc = newScan();
  const xml = "<list><ac val='602'><ph val='5550001'/><ph val='5550002'/></ac><ac val='480'><ph val='5550001'/></ac></list>";
  scanLines(xml.split(/\r?\n|(?=<ph\s)/), new Set(['6025550002', '4805550001', '4805550002']), acc);
  assert.equal(acc.lines, 3);
  assert.deepEqual([...acc.found].sort(), ['4805550001', '6025550002']);
});

test('a list of changes does not count as a whole area code', () => {
  const acc = newScan();
  scanLines(['6025550001,2026-12-01 10:00:00,A', '602,5550002'], new Set(), acc);
  assert.deepEqual(coveredAreas(acc), []);
  for (let i = 0; i < 1000; i++) scanLines([`623,${String(5550000 + i)}`], new Set(), acc);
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
