// The calling numbers on the Results page: how every called lead ended (the pie), how often
// someone picks up, how many warm leads buy, and the three leaderboards. The counting is in
// shape(), which has no database in it and is tested (test/callStats.test.mjs).
import { OUTCOMES } from './outcomes.js';

/** The buttons under "Answered" and "Didn't Answer" on the call card, and the older ones that meant the same. */
const ANSWERED = ['buy_now', 'interested', 'not_interested', 'wrong_number', 'robot', 'do_not_call', 'callback', 'mockup_sent', 'sold'];
const MISSED = ['disconnected', 'no_answer', 'voicemail'];
const CALLS = [...ANSWERED, ...MISSED];
/** A lead counts as warm once someone tapped one of these: the close rate is how many of them paid. */
const WARM = ['interested', 'buy_now'];

// The slices of the pie, in the order they go round it. Each card keeps its own colour slot
// (app/globals.css, .cs-1 to .cs-8, in the validated order); "Rang and no answer" is the neutral
// grey, and the buttons that no longer exist are folded into "Older buttons".
export const SLICES = [
  ['interested', 1],
  ['not_interested', 2],
  ['robot', 3],
  ['wrong_number', 4],
  ['voicemail', 5],
  ['buy_now', 6],
  ['disconnected', 7],
  ['do_not_call', 8],
  ['no_answer', 'quiet'],
  ['other', 'other'],
];

/** The time filter on Results: how far back the calling numbers look. */
/** @type {Array<[string, string, number | null]>} */
export const RANGES = [
  ['week', 'Week', 7],
  ['month', 'Month', 30],
  ['year', 'Year', 365],
  ['all', 'All time', null],
];
/** The range from the page address (?range=week), or All time. */
export const rangeOf = (v) => RANGES.find(([k]) => k === v) || RANGES[3];

const keyOf = (name) =>
  String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);

/**
 * taps:   [{ outcome, by, n }]            every call button tapped, by who tapped it
 * finals: [{ outcome, n }]                each called lead's latest call button
 * warm:   [{ lead_id, by }]               leads someone marked Interested or Wants to buy now
 * paid:   [{ lead_id, owner, price }]     paid orders in the time range, matched to their lead
 * bought: [lead_id]                       every lead with a paid order, any time (for the close rate;
 *                                         defaults to the leads in paid)
 * uncalled: how many call leads have no call logged yet
 */
export function shape({ taps = [], finals = [], warm = [], paid = [], bought: boughtIds = null, uncalled = 0 }) {
  // The pie: how each called lead ended.
  const ended = new Map();
  for (const f of finals) {
    const key = SLICES.some(([k]) => k === f.outcome) ? f.outcome : 'other';
    ended.set(key, (ended.get(key) || 0) + Number(f.n));
  }
  const called = [...ended.values()].reduce((a, b) => a + b, 0);
  const pie = SLICES.map(([key, slot]) => ({
    key,
    slot,
    label: key === 'other' ? 'Older buttons' : OUTCOMES[key].label,
    n: ended.get(key) || 0,
    pct: pct(ended.get(key) || 0, called) ?? 0,
  })).filter((s) => s.n > 0);

  // How often someone picks up: taps under Answered out of all call taps.
  const answered = taps.filter((t) => ANSWERED.includes(t.outcome)).reduce((a, t) => a + Number(t.n), 0);
  const total = taps.filter((t) => CALLS.includes(t.outcome)).reduce((a, t) => a + Number(t.n), 0);

  // Who bought: leads with a paid order.
  const boughtLeads = new Set((boughtIds ?? paid.map((p) => p.lead_id)).filter((id) => id != null).map(String));
  const warmLeads = new Set(warm.map((w) => String(w.lead_id)));
  const bought = [...warmLeads].filter((id) => boughtLeads.has(id)).length;

  // Per person. A name is one person whatever its capitals; the bot is not a salesperson.
  const people = new Map();
  const person = (name) => {
    const k = keyOf(name);
    if (!k || /^bot\b/.test(k)) return null;
    if (!people.has(k)) people.set(k, { name: String(name).trim(), calls: 0, warm: new Set(), sales: 0, revenue: 0 });
    return people.get(k);
  };
  for (const t of taps) {
    const p = CALLS.includes(t.outcome) && person(t.by);
    if (p) p.calls += Number(t.n);
  }
  for (const w of warm) {
    const p = person(w.by);
    if (p) p.warm.add(String(w.lead_id));
  }
  for (const s of paid) {
    const p = person(s.owner);
    if (p) {
      p.sales += 1;
      p.revenue += Number(s.price) || 0;
    }
  }
  const rows = [...people.values()].map((p) => {
    const closed = [...p.warm].filter((id) => boughtLeads.has(id)).length;
    return { name: p.name, calls: p.calls, warm: p.warm.size, closed, closePct: pct(closed, p.warm.size), sales: p.sales, revenue: p.revenue };
  });
  const by = (f) => (a, b) => f(b) - f(a) || a.name.localeCompare(b.name);

  return {
    called,
    uncalled: Number(uncalled) || 0,
    pie,
    answer: { answered, total, pct: pct(answered, total) },
    close: { bought, warm: warmLeads.size, pct: pct(bought, warmLeads.size) },
    people: rows.filter((p) => p.warm > 0).sort((a, b) => (b.closePct ?? -1) - (a.closePct ?? -1) || b.closed - a.closed || a.name.localeCompare(b.name)),
    boards: {
      calls: rows.filter((p) => p.calls > 0).sort(by((p) => p.calls)),
      close: rows.filter((p) => p.warm > 0).sort((a, b) => (b.closePct ?? -1) - (a.closePct ?? -1) || b.closed - a.closed || b.warm - a.warm || a.name.localeCompare(b.name)),
      sales: rows.filter((p) => p.sales > 0).sort((a, b) => b.sales - a.sales || b.revenue - a.revenue || a.name.localeCompare(b.name)),
    },
  };
}

/** Reads the numbers from the database, for the last `days` days (null = all time).
 * @param {number | null} [days] */
export async function callStats(days = null) {
  const { sql } = await import('./db.js');
  const { ensureSchema } = await import('./schema.js');
  await ensureSchema();
  const since = days ? new Date(Date.now() - days * 86400_000) : new Date(0);
  const taps = await sql`select outcome, coalesce(by, '') as by, count(*)::int as n from activities
    where outcome in ${sql(CALLS)} and created_at >= ${since} group by 1, 2`;
  // How each lead called in the range ended: its latest call button in the range.
  const finals = await sql`
    select outcome, count(*)::int as n from (
      select distinct on (lead_id) lead_id, outcome from activities where outcome in ${sql(CALLS)} and created_at >= ${since}
      order by lead_id, created_at desc, id desc) x group by 1`;
  const [{ n: uncalled }] = await sql`
    select count(*)::int as n from leads l where l.kind = 'call'
      and not exists (select 1 from activities a where a.lead_id = l.id and a.outcome in ${sql(CALLS)})`;
  const warm = await sql`select distinct lead_id, coalesce(by, '') as by from activities where outcome in ${sql(WARM)} and created_at >= ${since}`;
  // A paid order belongs to the lead it names, or, for a website order, to the lead with its phone
  // number. The sale is tied to whoever was credited for it on Payouts, else to the lead's owner.
  const all = await sql`
    select distinct on (o.id) l.id as lead_id, coalesce(pp.name, l.owner) as owner, (o.data->>'price')::float as price,
           coalesce((o.data->>'paidAt')::timestamptz, o.created_at) as paid_at
    from orders o
    left join leads l on l.id::text = o.data->>'leadId'
      or (coalesce(o.data->>'leadId', '') = '' and length(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g')) >= 10
          and right(regexp_replace(coalesce(o.data->>'phone', ''), '\\D', '', 'g'), 10) = right(regexp_replace(l.phone, '\\D', '', 'g'), 10))
    left join payouts p on p.order_id = o.id and p.removed_at is null
    left join people pp on pp.key = p.person
    where o.status = 'paid' and (o.data->>'business') not ilike 'TEST ORDER%' and (l.id is not null or pp.key is not null)
    order by o.id, l.id`.catch((e) => {
    if (e.code === '42P01') return [];
    throw e;
  });
  // Sales count in the range they were paid; a warm lead from the range counts as closed whenever it paid.
  const paid = all.filter((o) => new Date(o.paid_at) >= since);
  return shape({ taps, finals, warm, paid, bought: all.map((o) => o.lead_id), uncalled });
}
