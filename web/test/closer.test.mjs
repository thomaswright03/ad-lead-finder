// Interested, never bought (Thomas, 2026-12-11): lib/closerRules.js, and closer_listed() /
// closer_locked() in db/schema.sql with lib/closer.js.
import assert from 'node:assert/strict';
import test from 'node:test';
import { almostBought, almostDue, hardNo, introLocked, saysNo, whyListed } from '../lib/closerRules.js';

const now = new Date('2026-12-11T19:00:00Z');
const ago = (days) => new Date(now.getTime() - days * 86_400_000);

test('a "no" in their last text keeps them off the list', () => {
  for (const no of ['Not interested', "we're good thanks", 'No thank you', 'wrong number', 'Already have a guy']) assert.ok(saysNo(no), no);
  for (const yes of ['I like the second one', 'How much for 3?', 'Yes this is Ace Fence', 'no rush, next week']) assert.ok(!saysNo(yes), yes);
});

test('why a lead is on the list', () => {
  assert.equal(whyListed({ tags: ['ai-order-link-sent'], lastAt: ago(4) }, now), 'Got the pay link, never paid, quiet 4 days');
  assert.equal(whyListed({ tags: ['ai-needs-human'], lastAt: ago(3) }, now), 'Was under Needs you, quiet 3 days');
  assert.equal(whyListed({ tags: ['ai-followup-2-sent'], lastAt: ago(5) }, now), 'Drip finished, quiet 5 days');
  assert.equal(whyListed({ tags: [], lastAt: ago(1) }, now), 'Went quiet, quiet 1 day');
});

test('the owner\'s own "I know them" leads are closed to everyone else until listed or taken', () => {
  assert.equal(introLocked({ level: 'owner', intro: true, listed: false, taken: false }), false);
  assert.equal(introLocked({ level: 'partner', intro: true, listed: false, taken: false }), true);
  assert.equal(introLocked({ level: 'sales', intro: true, listed: false, taken: false }), true);
  assert.equal(introLocked({ level: 'partner', intro: true, listed: true, taken: false }), false);
  assert.equal(introLocked({ level: 'partner', intro: true, listed: false, taken: true }), false);
  assert.equal(introLocked({ level: 'partner', intro: false, listed: false, taken: false }), false);
});

test('almost bought: a polite no after really looking at the examples (Got Screens? AZ, 12-12)', () => {
  const base = {
    tags: ['ai-closed', 'ai-followups-stopped'],
    status: 'not_interested',
    repliesAfterExamples: 3,
    theirTexts: ['sliders are main', "I think we're okay, if we get bigger I'll reach out", 'Thanks! You too'],
  };
  assert.equal(almostBought(base), true, 'Got Screens');
  assert.equal(almostBought({ ...base, repliesAfterExamples: 1 }), false, 'said no right after the examples');
  // SolTerra Roofing (12-12): a real back-and-forth before any examples, then a polite no.
  assert.equal(almostBought({ ...base, repliesAfterExamples: 0, replies: 3 }), true, 'three texts in all');
  assert.equal(almostBought({ ...base, repliesAfterExamples: 0, replies: 2 }), false, '"yes" then "no thanks"');
  assert.equal(almostBought({ ...base, repliesAfterExamples: 0, tags: [...base.tags, 'ai-order-link-sent'] }), true, 'got the pay link');
  assert.equal(almostBought({ ...base, theirTexts: [...base.theirTexts, 'please stop texting me'] }), false, 'hard no');
  assert.equal(almostBought({ ...base, tags: ['ai-followups-stopped'] }), false, 'the bot did not close it');
  assert.equal(almostBought({ ...base, calledSince: true }), false, 'already called');
  assert.equal(almostBought({ ...base, optedOut: true }), false);
  assert.equal(almostBought({ ...base, paid: true }), false);
  for (const no of ['STOP', 'Remove me from your list', "Don't text me", 'this is a scam', 'wrong number']) assert.ok(hardNo(no), no);
  for (const ok of ["I think we're okay", 'Thanks! You too', 'not right now', 'sliders are main']) assert.ok(!hardNo(ok), ok);
  const closed = new Date('2026-12-12T20:12:00Z');
  assert.equal(almostDue(closed, new Date('2026-12-15T20:11:00Z')), false);
  assert.equal(almostDue(closed, new Date('2026-12-15T20:12:00Z')), true);
});

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('the list, the lock, taking a lead and the closer share', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { closerLeads, isLocked, takeLead } = await import('../lib/closer.js');
  const { creditPaidOrders } = await import('../lib/people.js');
  await ensureSchema();
  const tag = `closer-${Date.now()}`;
  const end = String(Date.now()).slice(-4);
  const ids = [];
  const lead = async (i, extra = {}) => {
    const phone = `480${end}${String(i).padStart(3, '0')}`;
    const [r] = await sql`insert into leads (page_id, business, kind, phone, status, text_ok)
                          values (${`${tag}-${i}`}, ${`Biz ${i}`}, 'call', ${phone}, ${extra.status || 'new'}, true) returning id`;
    ids.push(r.id);
    return { id: Number(r.id), phone };
  };
  const tagIt = (id, t, by = 'Bot') => sql`insert into lead_tags (lead_id, tag, added_by) values (${id}, ${t}, ${by}) on conflict do nothing`;
  const listed = async (id) => (await sql`select public.closer_listed(${id}) as x`)[0].x;
  try {
    // Real clock in the database: write the texts relative to now().
    const at = (phone, id, dir, body, days) =>
      sql`insert into texts (lead_id, phone, direction, body, created_at) values (${id}, ${phone}, ${dir}, ${body}, now() - ${days}::float8 * interval '1 day')`;
    // 1. Interested (2 replies), drip finished, quiet 4 days: listed.
    const a = await lead(1);
    await at(a.phone, a.id, 'out', 'Hey is this Biz 1?', 9);
    await at(a.phone, a.id, 'in', 'yes', 9);
    await at(a.phone, a.id, 'out', 'examples', 9);
    await at(a.phone, a.id, 'in', 'I like the second one, how much?', 8);
    await at(a.phone, a.id, 'out', 'nudge 2', 4);
    await tagIt(a.id, 'ai-followup-2-sent');
    assert.equal(await listed(a.id), true);
    // 2. Only answered text 1: not listed.
    const b = await lead(2);
    await at(b.phone, b.id, 'out', 'Hey is this Biz 2?', 9);
    await at(b.phone, b.id, 'in', 'yes', 9);
    await tagIt(b.id, 'ai-followup-2-sent');
    assert.equal(await listed(b.id), false);
    // 3. Said no last: not listed.
    const c = await lead(3);
    await at(c.phone, c.id, 'in', 'yes', 9);
    await at(c.phone, c.id, 'in', "No thanks, we're good", 8);
    assert.equal(await listed(c.id), false);
    // 4. Interested but texted 1 day ago: not yet.
    const d = await lead(4);
    await at(d.phone, d.id, 'in', 'yes', 3);
    await at(d.phone, d.id, 'in', 'send me prices', 1);
    await tagIt(d.id, 'ai-followup-2-sent');
    assert.equal(await listed(d.id), false);
    // 5. Pay link sent, one reply, quiet 3+ days: listed. Paid: not.
    const e = await lead(5);
    await at(e.phone, e.id, 'in', 'ok', 5);
    await tagIt(e.id, 'ai-order-link-sent');
    assert.equal(await listed(e.id), true);
    await tagIt(e.id, 'ai-order-placed');
    assert.equal(await listed(e.id), false);
    // 6. Interested, quiet 4 days but the drip is not done: not yet; 8 days: yes.
    const f = await lead(6);
    await at(f.phone, f.id, 'in', 'yes', 9);
    await at(f.phone, f.id, 'in', 'maybe next week', 4);
    assert.equal(await listed(f.id), false);
    await sql`update texts set created_at = created_at - interval '4 days' where lead_id = ${f.id}`;
    assert.equal(await listed(f.id), true);

    // The lock: an "I know them" lead that only answered text 1 is the owner's alone.
    await sql`insert into activities (lead_id, outcome, notes, by) values (${b.id}, 'know_them', 'Is this Biz 2?', 'Thomas')`;
    await sql`insert into activities (lead_id, outcome, notes, by) values (${a.id}, 'know_them', 'Is this Biz 1?', 'Thomas')`;
    assert.equal(await isLocked(b.id), true, 'opener only');
    assert.equal(await isLocked(a.id), false, 'showed interest and went quiet');
    assert.equal(await isLocked(c.id), false, 'not an "I know them" lead');

    // 7. Almost bought: examples (a text with pictures), 3 replies after, polite no, bot closed it.
    const g = await lead(7);
    const pic = (phone, id, days) =>
      sql`insert into texts (lead_id, phone, direction, body, pictures, created_at) values (${id}, ${phone}, 'out', 'Do any of these three stick out?', ${sql.json(['https://x/1.mp4'])}, now() - ${days}::float8 * interval '1 day')`;
    await at(g.phone, g.id, 'out', 'Is this Biz 7?', 5);
    await at(g.phone, g.id, 'in', 'yes', 5);
    await pic(g.phone, g.id, 4.9);
    await at(g.phone, g.id, 'in', 'the second one', 4.8);
    await at(g.phone, g.id, 'in', 'sliders are main', 4.7);
    await at(g.phone, g.id, 'in', "I think we're okay, if we get bigger I'll reach out", 4.6);
    await sql`update leads set status = 'not_interested' where id = ${g.id}`;
    await sql`insert into lead_tags (lead_id, tag, added_by, created_at) values (${g.id}, 'ai-closed', 'Bot', now() - interval '4 days'), (${g.id}, 'ai-followups-stopped', 'Bot', now() - interval '4 days')`;
    await sql`insert into activities (lead_id, outcome, notes, by) values (${g.id}, 'know_them', 'Is this Biz 7?', 'Thomas')`;
    const almostAt = async (id) => (await sql`select public.closer_almost(${id}) as x`)[0].x;
    assert.ok(await almostAt(g.id), 'almost bought');
    assert.equal(await listed(g.id), false, 'not on the quiet list: it said no');
    assert.equal(await isLocked(g.id), false, 'an "I know them" lead opens to Drew once it almost bought');
    // 8. Said no right after the examples: not almost bought.
    const h = await lead(8);
    await pic(h.phone, h.id, 5);
    await at(h.phone, h.id, 'in', 'no thanks', 4.9);
    await sql`update leads set status = 'not_interested' where id = ${h.id}`;
    await sql`insert into lead_tags (lead_id, tag, added_by, created_at) values (${h.id}, 'ai-closed', 'Bot', now() - interval '4 days')`;
    assert.equal(await almostAt(h.id), null);
    // 9. Like 7 but closed 1 day ago: on the list as coming up, and cannot be taken yet.
    const k = await lead(9);
    await pic(k.phone, k.id, 2);
    await at(k.phone, k.id, 'in', 'how much?', 1.9);
    await at(k.phone, k.id, 'in', 'we will pass for now, thanks', 1.8);
    await sql`update leads set status = 'not_interested' where id = ${k.id}`;
    await sql`insert into lead_tags (lead_id, tag, added_by, created_at) values (${k.id}, 'ai-closed', 'Bot', now() - interval '1 day')`;
    assert.ok(await almostAt(k.id));
    assert.match((await takeLead(k.id, 'Drew Test')).error, /Not yet/);
    // 11. SolTerra Roofing (12-12): "Yessir, this is Joe", "We started in 2023, who is this?", then a
    // polite no before any examples: almost bought. Two texts and quiet with a promised follow-up: on
    // the quiet list after 3 days.
    const n = await lead(11);
    await at(n.phone, n.id, 'out', 'Is this SolTerra Roofing?', 5);
    await at(n.phone, n.id, 'in', 'Yessir, this is Joe from SolTerra Roofing', 5);
    await at(n.phone, n.id, 'in', 'We started in 2023, may I ask who this is?', 4.9);
    await at(n.phone, n.id, 'in', "Appreciate it but we're good for now", 4.8);
    await sql`update leads set status = 'not_interested' where id = ${n.id}`;
    await sql`insert into lead_tags (lead_id, tag, added_by, created_at) values (${n.id}, 'ai-closed', 'Bot', now() - interval '4 days')`;
    assert.ok(await almostAt(n.id), 'a real back-and-forth, then a polite no');
    const q = await lead(12);
    await at(q.phone, q.id, 'in', 'Yessir, this is Joe', 3.5);
    await at(q.phone, q.id, 'in', 'We started in 2023, may I ask who this is?', 3.4);
    await tagIt(q.id, 'ai-follow-up-promised');
    assert.equal(await listed(q.id), true, 'went quiet after two texts');
    // 10. A hard no anywhere: never.
    const m = await lead(10);
    await pic(m.phone, m.id, 5);
    await at(m.phone, m.id, 'in', 'what is this', 4.9);
    await at(m.phone, m.id, 'in', 'remove me', 4.8);
    await sql`update leads set status = 'not_interested' where id = ${m.id}`;
    await sql`insert into lead_tags (lead_id, tag, added_by, created_at) values (${m.id}, 'ai-closed', 'Bot', now() - interval '4 days')`;
    assert.equal(await almostAt(m.id), null);

    const list = await closerLeads();
    const mine = list.filter((r) => ids.includes(r.id));
    assert.deepEqual(mine.map((r) => Number(r.id)).sort(), [a.id, f.id, g.id, k.id, n.id, q.id].sort());
    assert.ok(mine.find((r) => Number(r.id) === g.id).almost_at);
    assert.ok(mine.find((r) => Number(r.id) === a.id).intro);

    // Taking: Drew owns it, it stays open to him after it leaves the list, a second take fails.
    await sql`insert into people (key, name, rate, closer_rate, access) values ('drew test', 'Drew Test', 45, 70, 'partner') on conflict (key) do update set closer_rate = 70`;
    assert.deepEqual(await takeLead(a.id, 'Drew Test'), { ok: true });
    assert.match((await takeLead(a.id, 'Someone')).error, /already took/);
    assert.match((await takeLead(b.id, 'Drew Test')).error, /no longer on the list|not on the list/);
    // Needs you unlocks an opener lead, and a partner may take it from there.
    await tagIt(b.id, 'ai-needs-human');
    assert.equal(await isLocked(b.id), false, 'handed to a person');
    assert.deepEqual(await takeLead(b.id, 'Drew Test'), { ok: true });
    const [needsNote] = await sql`select notes from activities where lead_id = ${b.id} and notes like '%took this lead%'`;
    assert.match(needsNote.notes, /Needs you/);
    // One list (12-12): My work's "ready to take" counts the due polite-no lead with the quiet ones.
    const { workCounts: counts0 } = await import('../lib/closer.js');
    const before = await counts0('');
    assert.ok(before.ready >= 2 && before.almost_soon >= 1, 'f (went quiet) + g (polite no, due) ready; k coming up');
    // Almost bought, due: Drew takes it, it stays his until a call is logged; a call ends it.
    assert.deepEqual(await takeLead(g.id, 'Drew Test'), { ok: true });
    assert.ok(await almostAt(g.id), 'still waiting for his call');
    await sql`insert into activities (lead_id, outcome, notes, by) values (${g.id}, 'no_answer', '', 'Drew Test')`;
    assert.equal(await almostAt(g.id), null, 'a logged call takes it off');
    const { workCounts } = await import('../lib/closer.js');
    const counts = await workCounts('Drew Test');
    assert.ok(counts.mine_open >= 2 && counts.needs >= 1, 'My work counts his taken leads and Needs you');
    const [owned] = await sql`select owner from leads where id = ${a.id}`;
    assert.equal(owned.owner, 'Drew Test');
    await at(a.phone, a.id, 'out', 'Hey, Drew here', 0);
    assert.equal(await listed(a.id), false);
    assert.equal(await isLocked(a.id), false, 'taken leads stay open');

    // A sale on it earns Drew's closer share (70%), not his usual 45%.
    const oid = `${tag}-order`;
    await sql`insert into orders (id, status, data) values (${oid}, 'paid', ${sql.json({ leadId: String(a.id), phone: a.phone, price: '42.99', business: 'Biz 1', paidAt: new Date().toISOString() })})`;
    await sql`insert into lead_touches (lead_id, person, kind) values (${a.id}, 'Drew Test', 'call')`;
    await creditPaidOrders();
    const [pay] = await sql`select person, rate, cents from payouts where order_id = ${oid}`;
    assert.equal(pay.person, 'drew test');
    assert.equal(pay.rate, 70);
    assert.equal(pay.cents, Math.round(4299 * 0.7));
  } finally {
    await sql`delete from payouts where order_id like ${`${tag}%`}`;
    await sql`delete from orders where id like ${`${tag}%`}`;
    await sql`delete from texts where lead_id in ${sql(ids.length ? ids : [0])}`;
    await sql`delete from leads where id in ${sql(ids.length ? ids : [0])}`;
    await sql`delete from people where key = 'drew test'`;
    await sql.end({ timeout: 1 });
  }
});
