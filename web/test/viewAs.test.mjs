import assert from 'node:assert/strict';
import { test } from 'node:test';
import { viewOf } from '../lib/viewRules.js';

test('view as: only the owner, only as a person who exists, and the owner name is kept', () => {
  const owner = { role: 'owner', name: 'Thomas' };
  assert.deepEqual(viewOf(owner, { name: 'Maria' }), { role: 'person', name: 'Maria', viewing: true, admin: 'Thomas' });
  assert.deepEqual(viewOf(owner, null), owner);
  // A person's own session never becomes someone else, whatever the cookie says.
  const person = { role: 'person', name: 'Maria' };
  assert.deepEqual(viewOf(person, { name: 'Jake' }), person);
  assert.equal(viewOf(null, { name: 'Maria' }), null);
});
