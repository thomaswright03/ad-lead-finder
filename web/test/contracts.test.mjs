// The contract app (Thomas, 2026-12-26): lib/contractRules.js and lib/contracts.js.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { contractsOn, intakeResult, orderIntake, readEvent, validContractSignature } from '../lib/contractRules.js';

const url = process.env.TEST_DATABASE_URL;
const REF = 'a'.repeat(32);

test('a call from the contract app is checked against its published example', () => {
  const body = '{"event_id":"1","status":"signed"}';
  const sig = 'v1=7366852da2395b074c972667bbff670b397b1884d84ff407c44a1bebdd9c62bf';
  const secret = 'example-secret-example-secret-32';
  const now = 1800000000;
  assert.equal(validContractSignature(body, String(now), sig, secret, now), true);
  assert.equal(validContractSignature(body, String(now), sig, secret, now + 301), false, 'too old');
  assert.equal(validContractSignature(`${body} `, String(now), sig, secret, now), false, 'changed body');
  assert.equal(validContractSignature(body, String(now), sig.slice(3), secret, now), false);
  assert.equal(validContractSignature(body, null, null, secret, now), false);
  const empty = `v1=${createHmac('sha256', '').update(`${now}.${body}`).digest('hex')}`;
  assert.equal(validContractSignature(body, String(now), empty, '', now), false, 'no secret set: nothing passes');
});

test('what is sent for a sale: the lead’s ref or the short order number, never the pay link id', () => {
  const o = { number: '1042', business: 'Desert Pools', name: 'Pat', email: '', phone: '4805550100', service: 'Pool cleaning', area: 'Mesa', price: '28.99' };
  const lead = { ref: REF, business: 'Desert Pools LLC', email: 'pat@example.com', phone: '480-555-0100', trade: 'Pool service', city: 'Phoenix' };
  assert.deepEqual(orderIntake(o, lead), {
    ref: REF,
    reason: 'bought_flyer',
    business: 'Desert Pools',
    contact_name: 'Pat',
    email: 'pat@example.com',
    phone: '4805550100',
    trade: 'Pool service',
    city: 'Mesa',
    note: 'Bought flyer order 1042 ($28.99). Sells: Pool cleaning',
  });
  const alone = orderIntake(o, null);
  assert.equal(alone.ref, 'order-1042');
  assert.ok(!('email' in alone), 'a blank is left out');
});

test('answers and events are read safely', () => {
  assert.equal(intakeResult(200), 'sent');
  assert.equal(intakeResult(422), 'refused');
  for (const s of [0, 302, 401, 404, 429, 500]) assert.equal(intakeResult(s), 'waiting', String(s));
  assert.equal(contractsOn({ INTAKE_TOKEN: 'short' }), false);
  assert.equal(readEvent('no'), null);
  assert.equal(readEvent('{"status":"signed"}'), null);
  assert.deepEqual(readEvent(JSON.stringify({ event_id: 7, status: 'signed', ref: REF, refs: [REF, 'order-12', 'x'] })), { id: '7', status: 'signed', refs: [REF, 'order-12'] });
});

test('buyers and marked leads go over once, wait while it is down, and events count once', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  // A database of its own: the sweep reads every paid order, and the other test files add theirs at the same time.
  const { default: postgres } = await import('postgres');
  const admin = postgres(/** @type {string} */ (url), { max: 1, prepare: false, onnotice: () => {} });
  await admin.unsafe('drop database if exists contracts_test_db with (force)');
  await admin.unsafe('create database contracts_test_db');
  const own = new URL(/** @type {string} */ (url));
  own.pathname = '/contracts_test_db';
  process.env.DATABASE_URL = own.toString();
  process.env.INTAKE_TOKEN = 't'.repeat(32);
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { contractEvent, contractMark, markForContract, sweepContracts } = await import('../lib/contracts.js');
  const { tagsOf } = await import('../lib/tags.js');
  await ensureSchema();
  const stamp = String(Date.now());
  const n = stamp.slice(-7);
  /** @type {any[]} */
  const got = [];
  let status = 500;
  const post = /** @type {any} */ (
    async (/** @type {string} */ to, /** @type {any} */ init) => {
      assert.equal(to, 'https://customer-relations.vercel.app/api/intake');
      assert.equal(init.headers.authorization, `Bearer ${'t'.repeat(32)}`);
      got.push(JSON.parse(init.body));
      return Response.json(status === 200 ? { id: 12, status: 'waiting' } : { error: 'down' }, { status });
    }
  );
  const add = async (/** @type {string} */ name, /** @type {string} */ phone, state = 'new') =>
    (
      await sql`insert into leads (page_id, business, kind, phone, status) values (${`${name}-${stamp}`}, ${`${name} ${stamp}`}, 'message', ${phone}, ${state}) returning id, ref`
    )[0];
  const buyer = await add('Buyer', `480${n}`);
  const stop = await add('Stop', `602${n}`, 'do_not_call');
  const marked = await add('Marked', `623${n}`);
  const order = (/** @type {string} */ id, /** @type {any} */ data, st = 'paid') =>
    sql`insert into orders (id, status, data) values (${`${id}-${stamp}`}, ${st}, ${sql.json(data)}) returning number`;
  const [{ number }] = await order('byphone', { business: `Buyer ${stamp}`, phone: `480${n}`, price: '18.99' });
  await order('stop', { business: `Stop ${stamp}`, leadId: String(stop.id) });
  await order('test', { business: `TEST ORDER ${stamp}` });
  await order('unpaid', { business: `Unpaid ${stamp}` }, 'unpaid');
  const [{ number: alone }] = await order('alone', { business: `Alone ${stamp}`, phone: '' });
  try {
    // It is down: the sweep stops at the first try and nothing is lost.
    assert.equal((await sweepContracts({ post })).down, true);
    assert.equal((await markForContract(marked.id, { by: 'Drew', name: 'Sam' }, post)).state, 'waiting');
    assert.equal((await contractMark(marked.id)).state, 'waiting');

    // Up again: everything waiting goes, and only once.
    status = 200;
    got.length = 0;
    await sweepContracts({ post });
    assert.deepEqual(
      got.map((b) => [b.ref, b.reason]).sort(),
      [
        [buyer.ref, 'bought_flyer'],
        [`order-${alone}`, 'bought_flyer'],
        [marked.ref, 'marked'],
      ].sort(),
    );
    assert.equal(got.find((b) => b.reason === 'marked').contact_name, 'Sam');
    got.length = 0;
    await sweepContracts({ post });
    assert.deepEqual(got, []);
    assert.equal((await contractMark(marked.id)).id, '12');
    assert.ok((await tagsOf(buyer.id)).includes('contract-app'));

    // Bounced, then signed; the same event again changes nothing.
    assert.deepEqual(await contractEvent({ id: `b${stamp}`, status: 'bounced', refs: [buyer.ref] }), { leads: 1 });
    assert.ok((await tagsOf(buyer.id)).includes('contract-bounced'));
    const signed = { id: `s${stamp}`, status: 'signed', refs: [buyer.ref, `order-${number}`] };
    assert.deepEqual(await contractEvent(signed), { leads: 1 });
    assert.deepEqual(await contractEvent(signed), { repeated: true });
    const tags = await tagsOf(buyer.id);
    assert.ok(tags.includes('contract-signed') && !tags.includes('contract-bounced'));
  } finally {
    await sql.end();
    await admin.unsafe('drop database if exists contracts_test_db with (force)');
    await admin.end();
  }
});
