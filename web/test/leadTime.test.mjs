import test from 'node:test';
import assert from 'node:assert/strict';
import { afterHoursFor, callableFirst, leadClock, quietHoursRefusal, zonesFor } from '../lib/leadTime.js';

// The lead's own clock by area code, and After hours (8 AM to 8 PM their time).
// 2026-12-11 03:30 UTC = 8:30 PM Phoenix, 10:30 PM New York, 7:30 PM Los Angeles, 9:30 PM Chicago.
const night = new Date('2026-12-11T03:30:00Z');
// 2026-12-11 18:00 UTC = 11 AM Phoenix, 1 PM New York, 10 AM Los Angeles.
const noon = new Date('2026-12-11T18:00:00Z');

test('each area code gets its own time zone, Arizona is Phoenix time', () => {
  assert.deepEqual(zonesFor('(480) 555-0101').zones, ['America/Phoenix']);
  assert.deepEqual(zonesFor('+1 928 555 0101').zones, ['America/Phoenix']);
  assert.deepEqual(zonesFor('212-555-0101').zones, ['America/New_York']);
  assert.deepEqual(zonesFor('801-555-0101').zones, ['America/Denver']);
  assert.deepEqual(zonesFor('213-555-0101').zones, ['America/Los_Angeles']);
  assert.deepEqual(zonesFor('808-555-0101').zones, ['Pacific/Honolulu']);
  assert.deepEqual(zonesFor('850-555-0101').zones, ['America/Chicago', 'America/New_York']);
});

test('an unknown area code is Arizona time, and a number with no area code has no clock', () => {
  const c = zonesFor('999-555-0101');
  assert.equal(c.known, false);
  assert.deepEqual(c.zones, ['America/Phoenix']);
  assert.match(leadClock('999-555-0101', noon).why, /not one we know/);
  assert.equal(leadClock('', noon), null);
  assert.equal(leadClock('555-0101', noon), null);
});

test("the clock shows the lead's own time", () => {
  const c = leadClock('212-555-0101', night);
  assert.equal(c.time, '10:30 PM');
  assert.equal(c.abbr, 'EST');
  assert.equal(c.label, "Lead's time 10:30 PM EST");
  assert.equal(leadClock('602-555-0101', noon).label, "Lead's time 11:00 AM MST");
});

test('after hours is before 8 AM or from 8 PM on where the business is', () => {
  assert.equal(afterHoursFor('602-555-0101', night), true); // 8:30 PM Phoenix
  assert.equal(afterHoursFor('213-555-0101', night), false); // 7:30 PM Los Angeles
  assert.equal(afterHoursFor('212-555-0101', night), true);
  assert.equal(afterHoursFor('212-555-0101', noon), false);
  assert.equal(afterHoursFor('808-555-0101', noon), false); // 8 AM Honolulu
  assert.equal(afterHoursFor('808-555-0101', new Date('2026-12-11T17:59:00Z')), true); // 7:59 AM Honolulu
  assert.equal(afterHoursFor('602-555-0101', new Date('2026-12-11T02:59:00Z')), false); // 7:59 PM Phoenix
  assert.equal(afterHoursFor('602-555-0101', new Date('2026-12-11T03:00:00Z')), true); // 8:00 PM Phoenix
  assert.equal(afterHoursFor('', night), false);
});

test('an area code with two zones is after hours when either is', () => {
  // 1:30 AM UTC: 7:30 PM Chicago, 8:30 PM New York. 850 (Florida panhandle) is both.
  const t = new Date('2026-12-11T01:30:00Z');
  assert.equal(afterHoursFor('312-555-0101', t), false);
  assert.equal(afterHoursFor('850-555-0101', t), true);
  assert.equal(leadClock('850-555-0101', t).time, '7:30 PM');
});

test('callable leads come first for salespeople, each group in its order', () => {
  const leads = [
    { id: 1, phone: '212-555-0101' },
    { id: 2, phone: '213-555-0101' },
    { id: 3, phone: '' },
    { id: 4, phone: '602-555-0101' },
    { id: 5, phone: '714-555-0101' },
  ];
  assert.deepEqual(
    callableFirst(leads, night).map((l) => l.id),
    [2, 3, 5, 1, 4],
  );
});

test('a text typed by a person goes out 8 AM to 9 PM where the business is (Thomas, 2026-12-11)', () => {
  // 03:30 UTC = 8:30 PM in Phoenix: after hours for calls, still fine for a text.
  assert.equal(quietHoursRefusal('602-555-0111', new Date('2026-12-11T03:30:00Z')), '');
  // 04:30 UTC = 9:30 PM in Phoenix.
  assert.match(quietHoursRefusal('602-555-0111', new Date('2026-12-11T04:30:00Z')), /9:30 PM/);
  // 14:30 UTC = 7:30 AM in Phoenix, 9:30 AM in New York.
  assert.match(quietHoursRefusal('480-555-0111', new Date('2026-12-11T14:30:00Z')), /7:30 AM/);
  assert.equal(quietHoursRefusal('212-555-0111', new Date('2026-12-11T14:30:00Z')), '');
});
