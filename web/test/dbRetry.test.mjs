// A connection that never opens is tried again, so one lost connection no longer refuses a sign-in (2026-12-31).
import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import postgres from 'postgres';
import { CONNECT_TRIES, retryConnecting } from '../lib/dbRetry.js';

const url = process.env.TEST_DATABASE_URL;
const skip = !url && 'TEST_DATABASE_URL not set';

/** A door in front of the test database that swallows the first `lost` connections. */
async function door(/** @type {number} */ lost) {
  const to = new URL(String(url));
  const [port, host] = [Number(to.port) || 5432, to.hostname];
  let seen = 0;
  /** @type {Set<net.Socket>} */
  const all = new Set();
  const server = net.createServer((s) => {
    all.add(s);
    s.on('error', () => {});
    seen += 1;
    if (seen <= lost) return; // taken, never answered
    const db = net.connect(port, host);
    all.add(db);
    db.on('error', () => s.destroy());
    s.pipe(db).pipe(s);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', () => r(null)));
  to.hostname = '127.0.0.1';
  to.port = String(/** @type {net.AddressInfo} */ (server.address()).port);
  const sql = retryConnecting(postgres(to.href, { max: 2, prepare: false, connect_timeout: 0.3, backoff: () => 0.05, onnotice: () => {} }));
  const close = async () => {
    await sql.end({ timeout: 1 });
    all.forEach((s) => s.destroy());
    server.close();
  };
  return { sql, close, seen: () => seen };
}

test('a query gets through when the first two connections never open', { skip }, async () => {
  const d = await door(2);
  try {
    assert.equal((await d.sql`select 7 as n`)[0].n, 7);
    assert.equal(d.seen(), 3);
  } finally {
    await d.close();
  }
});

test('a transaction gets through too, and runs once', { skip }, async () => {
  const d = await door(1);
  let runs = 0;
  try {
    const n = await d.sql.begin(async (tx) => {
      runs += 1;
      return (await tx`select 8 as n`)[0].n;
    });
    assert.equal(n, 8);
    assert.equal(runs, 1);
  } finally {
    await d.close();
  }
});

test('several queries at once all get through', { skip }, async () => {
  const d = await door(2);
  try {
    const got = await Promise.all([1, 2, 3, 4, 5].map((i) => d.sql`select ${i}::int as n`));
    assert.deepEqual(
      got.map((r) => r[0].n),
      [1, 2, 3, 4, 5],
    );
  } finally {
    await d.close();
  }
});

test('when the database is really down it still gives up, after the set number of tries', { skip }, async () => {
  const d = await door(1000);
  try {
    await assert.rejects(d.sql`select 1`, { code: 'CONNECT_TIMEOUT' });
    assert.equal(d.seen(), CONNECT_TRIES);
  } finally {
    await d.close();
  }
});

test('any other error is not tried again', { skip }, async () => {
  const d = await door(0);
  try {
    await assert.rejects(d.sql`select 1 / 0`, { code: '22012' });
    assert.equal((await d.sql`select 1 as n`)[0].n, 1);
  } finally {
    await d.close();
  }
});
