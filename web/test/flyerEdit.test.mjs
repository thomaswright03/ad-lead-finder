import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { askProblem, cleanAsk, EDITED_TEXT, isBusy, MAX_ASK, payLinkWait, STUCK_MINUTES, withVersion } from '../lib/flyerEdit.js';

const read = (/** @type {string} */ p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('the typed change is tidied and capped like the run caps it', () => {
  assert.equal(cleanAsk('  make the   phone bigger \n\n\n\n add Licensed  '), 'make the phone bigger \n\n add Licensed');
  assert.equal(cleanAsk(null), '');
  assert.equal(cleanAsk('x'.repeat(5000)).length, MAX_ASK);
  assert.match(read('../../leadfinder/flyeredit.py'), new RegExp(`MAX_ASK = ${MAX_ASK}\\b`));
});

test('a change needs a kept sample, real words and no other change in the works', () => {
  const ok = { ask: 'make the phone bigger', n: 2, kept: [1, 2, 3], busy: false };
  assert.equal(askProblem(ok), '');
  assert.match(askProblem({ ...ok, kept: [] }), /no longer kept/);
  assert.match(askProblem({ ...ok, n: 4 }), /Pick which/);
  assert.match(askProblem({ ...ok, kept: [1, 3] }), /Pick which/);
  assert.match(askProblem({ ...ok, ask: 'ok' }), /Type what should change/);
  assert.match(askProblem({ ...ok, ask: 'card 4242 4242 4242 4242' }), /card number/);
  assert.match(askProblem({ ...ok, busy: true }), /still being made/);
});

test('a change counts as being made only while that is believable', () => {
  const now = new Date('2026-12-16T10:00:00Z');
  const at = (/** @type {number} */ min) => new Date(now.getTime() - min * 60_000).toISOString();
  assert.equal(isBusy({ status: 'waiting', asked_at: at(1) }, now), true);
  assert.equal(isBusy({ status: 'making', asked_at: at(STUCK_MINUTES - 1) }, now), true);
  assert.equal(isBusy({ status: 'making', asked_at: at(STUCK_MINUTES + 1) }, now), false);
  for (const status of ['done', 'failed', 'undone']) assert.equal(isBusy({ status, asked_at: at(1) }, now), false);
  assert.equal(isBusy(null, now), false);
});

test('a changed sample keeps its address and gets the change number on the end', () => {
  const url = `https://app.example/api/sample/${'a'.repeat(32)}`;
  assert.equal(withVersion(url, 12), `${url}?v=12`);
  assert.equal(withVersion(url, null), url);
  assert.ok(withVersion(url, 12).includes('/api/sample/')); // still read as their own sample (lib/phoneSignup.js SAMPLE_MARK)
});

test('the text that carries the changed flyer asks one question and greets nobody', () => {
  assert.equal((EDITED_TEXT.match(/\?/g) || []).length, 1);
  assert.doesNotMatch(EDITED_TEXT, /\b(hey|hi|hello)\b|Thomas|!/i);
});

test('changing a flyer is for the owner and partners, texting it is the owner only, and no page reads the files', () => {
  const src = read('../lib/flyerEditActions.js');
  const part = (/** @type {string} */ name) => src.slice(src.indexOf(`export async function ${name}(`)).split('\nexport async function ')[0];
  for (const name of ['askFlyerEdit', 'undoFlyerEdit', 'flyerEditStatus']) assert.match(part(name), /\(await acting\(\)\)\.level === 'sales'/, name);
  assert.match(part('textEditedFlyer'), /await requireOwner\(\)/);
  assert.match(part('textEditedFlyer'), /quietHoursRefusal/); // a text by a person keeps to their texting hours
  assert.match(part('askFlyerEdit'), /paused\(\)/);
  assert.match(part('askFlyerEdit'), /startWorkflow\('flyer-edit\.yml'/);
  // The kept "before" copies are about a megabyte each: only "is there one" is ever read by the app.
  for (const file of ['../lib/flyerEditActions.js', '../app/texts/page.js']) {
    const selects = read(file).match(/select[^`]*from flyer_edits/g) || [];
    assert.ok(selects.length > 0, file);
    for (const s of selects) assert.doesNotMatch(s.replace(/before_clean is not null/g, ''), /before_|\*/, s);
  }
});

test('undo puts the sample back in place and only for the newest change', () => {
  const src = read('../lib/flyerEditActions.js');
  assert.match(src, /update sample_flyers f set data = e\.before_data, clean = e\.before_clean from flyer_edits e/);
  assert.match(src, /Undo that one first/);
});

test('no pay link while a sample being sold is changed (Thomas, 2026-12-16)', () => {
  const now = new Date('2026-12-16T10:00:00Z');
  const at = (/** @type {number} */ min) => new Date(now.getTime() - min * 60_000).toISOString();
  const making = [{ n: 2, status: 'making', asked_at: at(2) }];
  assert.match(payLinkWait([2], making, now), /Sample 2 is being changed right now/);
  assert.match(payLinkWait([1, 2, 3], making, now), /Sample 2/); // the 3-pack holds it too
  assert.equal(payLinkWait([1], making, now), ''); // another sample is sold as usual
  assert.equal(payLinkWait([], making, now), ''); // a newly made flyer too
  assert.equal(payLinkWait([2], [{ n: 2, status: 'done', asked_at: at(2) }], now), '');
  assert.equal(payLinkWait([2], [{ n: 2, status: 'making', asked_at: at(STUCK_MINUTES + 1) }], now), ''); // a lost run never blocks a sale for good
  assert.match(read('../../leadfinder/orders.py'), new RegExp(`CHANGE_MINUTES = ${STUCK_MINUTES}\\b`));
});
