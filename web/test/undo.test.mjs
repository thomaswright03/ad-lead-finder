import test from 'node:test';
import assert from 'node:assert/strict';

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('undo puts a lead back exactly as it was, and only inside its ten seconds', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { logOne } = await import('../lib/outcomeSave.js');
  const { markYes, pendingUndo, rememberUndo, settleUndo, undoLast, UNDO_SECONDS } = await import('../lib/undo.js');
  const tag = `undo-test-${Date.now()}`;
  const who = `Undo Tester ${Date.now()}`;
  const phones = ['6025550171', '6025550172', '6025550173'];
  try {
    await ensureSchema();
    const rows = await sql`insert into leads (page_id, business, kind, phone, status, attempts, next_follow_up) values
      (${`${tag}-a`}, 'Stop Pools', 'call', '602-555-0171', 'attempted', 2, '2027-01-05'),
      (${`${tag}-b`}, 'Late Pools', 'call', '602-555-0172', 'new', 0, null),
      (${`${tag}-c`}, 'Yes Pools', 'call', '602-555-0173', 'new', 0, null)
      returning id`;
    const [a, b, c] = rows.map((r) => r.id);
    const tap = async (id, key, status, extra = {}) => {
      const one = await logOne(sql, { id, key, by: who, status, follow: null });
      assert.equal(one.saved, true);
      await rememberUndo(who, {
        activityId: one.activityId,
        leadId: id,
        key,
        label: key,
        business: 'x',
        at: new Date().toISOString(),
        since: one.since,
        before: one.before,
        ...extra,
      });
      return one;
    };

    // DO NOT CONTACT AGAIN, then Undo: the lead, its tries and follow-up date are back, the history
    // line is gone and the number is off the no-call list again.
    await tap(a, 'do_not_call', 'do_not_call');
    assert.equal((await sql`select 1 from no_contact where phone = '6025550171'`).length, 1);
    const pending = await pendingUndo(who);
    assert.ok(pending.msLeft > 0 && pending.msLeft <= UNDO_SECONDS * 1000);
    assert.deepEqual(await undoLast(who), { undone: true, business: 'x', label: 'do_not_call' });
    const [lead] = await sql`select status, attempts, next_follow_up::text as f from leads where id = ${a}`;
    assert.deepEqual([lead.status, lead.attempts, lead.f], ['attempted', 2, '2027-01-05']);
    assert.equal((await sql`select 1 from activities where lead_id = ${a}`).length, 0);
    assert.equal((await sql`select 1 from no_contact where phone = '6025550171'`).length, 0);
    // Only once: a second Undo finds nothing.
    assert.deepEqual(await undoLast(who), { undone: false });
    assert.equal(await pendingUndo(who), null);

    // Too late: the tap stands.
    const late = await logOne(sql, { id: b, key: 'not_interested', by: who, status: 'not_interested', follow: null });
    await rememberUndo(who, {
      activityId: late.activityId,
      leadId: b,
      key: 'not_interested',
      at: new Date(Date.now() - 60_000).toISOString(),
      since: late.since,
      before: late.before,
    });
    assert.equal((await pendingUndo(who)).msLeft, 0);
    assert.deepEqual(await undoLast(who), { undone: false });
    assert.equal((await sql`select status from leads where id = ${b}`)[0].status, 'not_interested');

    // Interested, then Undo: the yes tag and its note come off again and no text was ever sent.
    const yes = await logOne(sql, { id: c, key: 'interested', by: who, status: 'interested', follow: null });
    const taggedYes = await markYes(c, who);
    assert.equal(taggedYes, true);
    await rememberUndo(who, {
      activityId: yes.activityId,
      leadId: c,
      key: 'interested',
      business: 'Yes Pools',
      label: 'Interested',
      at: new Date().toISOString(),
      since: yes.since,
      before: yes.before,
      hello: true,
      taggedYes,
    });
    assert.equal((await undoLast(who)).undone, true);
    assert.equal((await sql`select 1 from lead_tags where lead_id = ${c}`).length, 0);
    assert.equal((await sql`select 1 from activities where lead_id = ${c}`).length, 0);
    assert.equal((await sql`select 1 from texts where lead_id = ${c}`).length, 0);
    assert.equal((await sql`select status from leads where id = ${c}`)[0].status, 'new');

    // The next tap settles the one before it: its record is taken and nothing is left to undo.
    await tap(b, 'wrong_number', 'bad_number');
    assert.equal((await settleUndo(who)).key, 'wrong_number');
    assert.equal(await settleUndo(who), null);
    assert.deepEqual(await undoLast(who), { undone: false });
    assert.equal((await sql`select status from leads where id = ${b}`)[0].status, 'bad_number');

    // Interested and the time runs out: the first text is tried, and its result comes back so the
    // undo bar can say whether it went out (here Twilio is not set up, so it did not).
    const again = await logOne(sql, { id: c, key: 'interested', by: who, status: 'interested', follow: null });
    await markYes(c, who);
    await rememberUndo(who, {
      activityId: again.activityId,
      leadId: c,
      key: 'interested',
      business: 'Yes Pools',
      label: 'Interested',
      at: new Date().toISOString(),
      since: again.since,
      before: again.before,
      hello: true,
    });
    const settled = await settleUndo(who);
    assert.equal(settled.sent.ok, false);
    assert.ok(settled.sent.error.length > 0);
    assert.equal((await sql`select 1 from texts where lead_id = ${c}`).length, 0);
  } finally {
    await sql`delete from bot_settings where key like 'undo:undo tester%'`;
    await sql`delete from no_contact where phone in ${sql(phones)}`;
    await sql`delete from leads where page_id like ${`${tag}%`}`;
  }
});

test(
  '"Requested an email": Undo takes the address back and the held email never goes; the backstop settles only the same tap',
  { skip: !url && 'TEST_DATABASE_URL not set' },
  async () => {
    process.env.DATABASE_URL = url;
    const { sql } = await import('../lib/db.js');
    const { ensureSchema } = await import('../lib/schema.js');
    const { logOne } = await import('../lib/outcomeSave.js');
    const { addTag } = await import('../lib/tags.js');
    const { rememberUndo, settleIfWaiting, undoLast, pendingUndo } = await import('../lib/undo.js');
    const tag = `undo-mail-${Date.now()}`;
    const who = `Mail Tester ${Date.now()}`;
    await ensureSchema();
    const [{ id }] = await sql`insert into leads (page_id, business, kind, phone, status, email) values
    (${tag}, 'Mail Pools', 'call', '602-555-0181', 'new', 'old@mailpools.com') returning id`;
    try {
      const tap = async () => {
        await sql`update leads set email = 'new@mailpools.com' where id = ${id}`;
        const taggedEmail = Boolean(await addTag(id, 'email-requested', { by: who }));
        const one = await logOne(sql, { id, key: 'email_requested', by: who, status: 'messaged', follow: null });
        await rememberUndo(who, {
          activityId: one.activityId,
          leadId: id,
          key: 'email_requested',
          at: new Date().toISOString(),
          since: one.since,
          before: one.before,
          mail: true,
          emailBefore: 'old@mailpools.com',
          taggedEmail,
        });
        return one.activityId;
      };
      await tap();
      assert.equal((await undoLast(who)).undone, true);
      const [lead] =
        await sql`select email, status, (select count(*)::int from lead_tags t where t.lead_id = ${id} and t.tag = 'email-requested') as tagged from leads where id = ${id}`;
      assert.deepEqual([lead.email, lead.status, lead.tagged], ['old@mailpools.com', 'new', 0]);
      assert.equal((await sql`select 1 from emails where lead_id = ${id}`).length, 0, 'nothing was emailed');

      // The backstop leaves another tap alone, and settles its own one once.
      const act = await tap();
      assert.equal(await settleIfWaiting(who, act + 999999), null);
      assert.ok(await pendingUndo(who));
      const done = await settleIfWaiting(who, act);
      assert.equal(done.mail, true);
      assert.equal(typeof done.sent.ok, 'boolean'); // no email service in tests: it is refused and noted
      assert.equal(await pendingUndo(who), null);
      assert.equal(await settleIfWaiting(who, act), null);
    } finally {
      await sql`delete from leads where id = ${id}`;
      await sql.end();
    }
  },
);
