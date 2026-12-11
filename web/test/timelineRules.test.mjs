// A lead's timeline (Thomas, 2026-12-11): lib/timelineRules.js.
import assert from 'node:assert/strict';
import test from 'node:test';
import { broughtIn, buildTimeline } from '../lib/timelineRules.js';

test('who brought a lead in: Automation, the owner for screenshots, the importer for lists', () => {
  assert.equal(broughtIn({ page_id: '123456789', source: null }).who, 'Automation');
  assert.equal(broughtIn({ page_id: 'shot:1', source: 'screenshot' }, { owner: 'Thomas' }).who, 'Thomas');
  assert.equal(broughtIn({ page_id: 'shot:1', source: 'screenshot' }).who, 'Owner');
  assert.equal(broughtIn({ page_id: 'import:4805550111', source: 'import' }, { importer: 'Drew' }).who, 'Drew');
  assert.match(broughtIn({ page_id: 'import:4805550111' }).what, /Imported/);
});

test('the timeline: oldest first, the lead coming in first, with who did each thing', () => {
  const events = buildTimeline({
    lead: { found_at: '2026-12-10T15:00:00Z', page_id: 'import:4805550111', source: 'import' },
    importer: 'Drew',
    activities: [
      { outcome: 'no_answer', by: 'Drew', created_at: '2026-12-10T16:00:00Z' },
      { outcome: 'interested', by: 'Drew', notes: 'Wants pool flyer', created_at: '2026-12-10T18:00:00Z' },
      { outcome: 'text_sent', notes: 'hi', created_at: '2026-12-10T18:01:00Z' },
      { outcome: 'note', by: 'Sam', notes: 'Call after 3', created_at: '2026-12-10T17:00:00Z' },
    ],
    texts: [
      { day: '2026-12-10', at: '2026-12-10T18:01:00Z', direction: 'out', sender: 'Bot', n: 2, pay: 0 },
      { day: '2026-12-10', at: '2026-12-10T18:30:00Z', direction: 'in', sender: '', n: 1, pay: 0 },
      { day: '2026-12-11', at: '2026-12-11T17:00:00Z', direction: 'out', sender: 'Bot', n: 1, pay: 1 },
    ],
    tags: [
      { tag: 'ai-outreach-eligible', added_by: 'Drew', created_at: '2026-12-10T18:00:01Z' },
      { tag: 'some-other-tag', added_by: 'Drew', created_at: '2026-12-10T18:00:02Z' },
    ],
    touches: [{ person: 'Drew', kind: 'released', at: '2026-12-11T10:00:00Z' }],
    orders: [{ id: 'a', number: 1007, created_at: '2026-12-11T17:05:00Z', status: 'paid', paid_at: '2026-12-11T17:20:00Z', price: 18.99, source: 'text', package: 'quality' }],
  });
  const what = events.map((e) => e.what);
  assert.equal(what[0], 'Imported from a list');
  assert.equal(events[0].who, 'Drew');
  assert.ok(what.includes('Missed call: Rang and no answer'));
  assert.ok(what.includes('Call answered: Interested'));
  assert.ok(what.includes('Said yes to texts'));
  assert.ok(what.includes('Sent 2 texts'));
  assert.ok(what.includes('Texted back (1 text)'));
  assert.ok(what.includes('Pay link texted'));
  assert.ok(what.includes('WAS-1007 placed by text for $18.99'));
  assert.ok(what.includes('WAS-1007 paid'));
  assert.ok(what.includes('Went back to the shared pool'));
  assert.ok(!what.some((w) => /text_sent|some-other-tag/.test(w)), 'app-logged text lines and unknown tags are left out');
  const times = events.slice(1).map((e) => new Date(e.at).getTime());
  assert.deepEqual(
    times,
    [...times].sort((a, b) => a - b),
  );
  assert.equal(events.find((e) => e.kind === 'note')?.who, 'Sam');
});
