// A person's profile: the payout methods, and the forgot-password link (one use, 30 minutes, one ask
// every 2 minutes, nothing said about who has an account). The database part needs TEST_DATABASE_URL.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkHandle, cleanEmail, cleanPhone, PAY_METHODS, payWords } from '../lib/profileRules.js';

test('only Zelle, PayPal, Venmo and Apple Cash, each with a handle that fits it', () => {
  assert.deepEqual(Object.keys(PAY_METHODS), ['zelle', 'paypal', 'venmo', 'applecash']);
  assert.deepEqual(checkHandle('zelle', ' Sam@Example.com '), { handle: 'sam@example.com' });
  assert.deepEqual(checkHandle('zelle', '+1 602 555 0123'), { handle: '(602) 555-0123' });
  assert.ok('error' in checkHandle('zelle', 'sam'));
  assert.deepEqual(checkHandle('venmo', 'sam-smith'), { handle: '@sam-smith' });
  assert.deepEqual(checkHandle('venmo', '@sam_smith'), { handle: '@sam_smith' });
  assert.ok('error' in checkHandle('venmo', '@a b'));
  assert.deepEqual(checkHandle('paypal', 'https://www.paypal.me/SamSmith'), { handle: 'paypal.me/SamSmith' });
  assert.deepEqual(checkHandle('paypal', 'sam@example.com'), { handle: 'sam@example.com' });
  assert.deepEqual(checkHandle('applecash', '602-555-0123'), { handle: '(602) 555-0123' });
  assert.ok('error' in checkHandle('cashapp', '$sam'));
  assert.ok('error' in checkHandle('venmo', ''));
  assert.deepEqual(checkHandle('', ''), { handle: '' });
  assert.equal(payWords('venmo', '@sam-smith'), 'Venmo @sam-smith');
  assert.equal(payWords('', ''), '');
  assert.equal(cleanEmail('not an email'), '');
  assert.equal(cleanPhone('555-0123'), '');
});

const url = process.env.TEST_DATABASE_URL;

test('a reset link goes to the profile, works once, and cannot be asked for again at once', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  process.env.APP_URL = 'https://calls.example';
  const { sql } = await import('../lib/db.js');
  const people = await import('../lib/people.js');
  const name = `Reset Test ${Date.now()}`;
  const mails = [];
  const mail = async (m) => (mails.push(m), true);
  try {
    const added = await people.addPerson({ name, rate: 45, code: '' });
    assert.ok(added.ok);
    const key = added.key;
    // No email or phone yet: nothing is sent, and the caller cannot tell.
    assert.deepEqual(await people.askReset(name, { mail }), { sent: [] });
    // A profile needs an email or a phone, and a handle that fits the method.
    assert.match((await people.saveProfile(key, { email: '', phone: '', method: '', handle: '' })).error, /email or a phone/);
    assert.match((await people.saveProfile(key, { email: 'x@example.com', phone: '', method: 'venmo', handle: '' })).error, /Venmo/);
    const email = `reset${Date.now()}@example.com`;
    assert.ok((await people.saveProfile(key, { email, phone: '', method: 'venmo', handle: 'reset-tester' })).ok);
    const [row] = await sql`select pay_method, pay_handle from people where key = ${key}`;
    assert.deepEqual({ ...row }, { pay_method: 'venmo', pay_handle: '@reset-tester' });

    // Asked for by email (any case): one email with the link; the database keeps only its hash.
    assert.deepEqual(await people.askReset(email.toUpperCase(), { mail }), { sent: ['email'] });
    assert.equal(mails.length, 1);
    const token = mails[0].text.match(/\/reset\/([\w-]+)/)[1];
    assert.ok(mails[0].text.includes('https://calls.example/reset/'));
    const [stored] = await sql`select reset_hash from people where key = ${key}`;
    assert.notEqual(stored.reset_hash, token);
    // Asked again at once: nothing more is sent, and the first link still works.
    assert.deepEqual(await people.askReset(name, { mail }), { sent: [] });
    assert.equal((await people.personByResetToken(token))?.key, key);

    // A new password ends their sessions; the link works once.
    await sql`insert into sessions (id_hash, app, role, name, expires_at) values (${`t-${key}`}, 'app', 'person', ${name}, now() + interval '1 day')`;
    assert.match((await people.resetPasswordWithToken(token, 'short')).error, /at least/);
    assert.ok((await people.resetPasswordWithToken(token, 'a-new-password-123')).ok);
    assert.equal((await sql`select count(*)::int n from sessions where name = ${name}`)[0].n, 0);
    assert.match((await people.resetPasswordWithToken(token, 'another-password-456')).error, /used or has run out/);
    const [after] = await sql`select pass_hash from people where key = ${key}`;
    assert.ok(people.passwordMatches('a-new-password-123', after.pass_hash));

    // A link that ran out does not work.
    await sql`update people set reset_sent_at = null where key = ${key}`;
    await people.askReset(name, { mail });
    const old = mails[1].text.match(/\/reset\/([\w-]+)/)[1];
    await sql`update people set reset_expires = now() - interval '1 second' where key = ${key}`;
    assert.equal(await people.personByResetToken(old), null);
    assert.ok((await people.resetPasswordWithToken(old, 'a-third-password-789')).error);

    // Changing it from the profile needs the current password.
    assert.match((await people.changeOwnPassword(key, 'wrong', 'a-fourth-password-0')).error, /current password/);
    assert.ok((await people.changeOwnPassword(key, 'a-new-password-123', 'a-fourth-password-0')).ok);

    // Someone whose sign-in is off gets nothing.
    await sql`update people set active = false, reset_sent_at = null where key = ${key}`;
    assert.deepEqual(await people.askReset(email, { mail }), { sent: [] });
    // Two people cannot share one email.
    const other = await people.addPerson({ name: `${name} B`, rate: 45, code: '' });
    assert.match((await people.saveProfile(other.key, { email, phone: '', method: '', handle: '' })).error, /already uses/);
    await sql`delete from people where key = ${other.key}`;
  } finally {
    await sql`delete from people where name = ${name}`;
    await sql.end();
  }
});
