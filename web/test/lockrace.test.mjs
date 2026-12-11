// Guesses sent at the same instant are counted one after another (security check round 3, issue 2).
import assert from 'node:assert/strict';
import test from 'node:test';

const url = process.env.TEST_DATABASE_URL;

test('40 simultaneous wrong tries are limited to 5', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { lockedFor } = await import('../lib/loginLimit.js');
  const ip = `race-${Date.now()}-${Math.random()}`;
  const tries = await Promise.all(Array.from({ length: 40 }, () => lockedFor('app', ip)));
  assert.equal(tries.filter((m) => m === 0).length, 5, 'only five tries are let through');
});

// Security check round 4, issue 7: guesses at the owner's password from many addresses.
test('the owner sign-in locks after 20 wrong tries from anywhere, and the owner is emailed once', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { alertIfLocked, goodTry, lockedFor } = await import('../lib/loginLimit.js');
  const { sql } = await import('../lib/db.js');
  const door = `owner-test-${Date.now()}`;
  const mails = [];
  const mail = async (/** @type {{ subject: string, text: string }} */ m) => mails.push(m);
  try {
    for (let i = 0; i < 20; i += 1) {
      assert.equal(await lockedFor(door, 'everyone', 20), 0, `try ${i + 1} is let through`);
      assert.equal(await alertIfLocked(door, { from: 'everyone', max: 20, mail }), i === 19, `the email goes out with try 20 only (try ${i + 1})`);
    }
    assert.ok((await lockedFor(door, 'everyone', 20)) > 0, 'try 21 is refused');
    assert.equal(mails.length, 1);
    assert.match(mails[0].subject, /locked after 20 wrong tries/);
    assert.match(mails[0].text, /from several places/);
    // A right password gives its try back, so it never counts toward the lock.
    const other = `${door}-b`;
    await lockedFor(other, 'everyone', 20);
    await goodTry(other, 'everyone');
    const [{ n }] = await sql`select count(*)::int as n from login_tries where door = ${other}`;
    assert.equal(n, 0);
  } finally {
    await sql`delete from login_tries where door like ${door + '%'}`;
  }
});

test('with OWNER_NAME set, the app password works only under that name', async () => {
  const { ownerNameFits } = await import('../lib/auth.js');
  delete process.env.OWNER_NAME;
  assert.equal(ownerNameFits('Anybody'), true);
  process.env.OWNER_NAME = 'Thomas W';
  try {
    assert.equal(ownerNameFits('thomas  w'), true);
    assert.equal(ownerNameFits('Thomas'), false);
    assert.equal(ownerNameFits(''), false);
  } finally {
    delete process.env.OWNER_NAME;
  }
});
