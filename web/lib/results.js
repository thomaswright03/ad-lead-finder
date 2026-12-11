import { sql, TZ, today } from './db';
import { ensureSchema } from './schema';
import { PRICE_LIST } from './prices.js';
import { listedSql } from './dnc.js';

// Results: from a lead found to money in the bank, for today, 7 and 30 days, straight from the
// leads, texts, tags and orders tables. Each number has a list of the records behind it.
export const WINDOWS = [
  [1, 'Today'],
  [7, 'Last 7 days'],
  [30, 'Last 30 days'],
  [365, 'Last 12 months'],
];
export const STEPS = [
  ['found', 'Leads found'],
  ['contacted', 'Contacted'],
  ['yes', 'Said yes to texts'],
  ['replied', 'Replied to a text'],
  ['ordered', 'Ordered'],
  ['paid', 'Paid'],
];

// Where leads stop: every lead found in the period, counted once at the furthest pipeline step it
// has reached so far (the side menu's steps, worded for texting: Thomas, 2026-12-11, wants no call
// words on Results; Payout is about money, not leads).
export const STOPS = [
  ['find', 'Find leads', 'No phone number we can use, or on the Do Not Call list'],
  ['call', 'Ready to text', 'Has a number we can use, has not got the first text yet'],
  ['text', 'First text', 'Got the first text, never answered it'],
  ['order', 'Order by text', 'Answered and talked with the bot, never got a pay link'],
  ['pay', 'Pay', 'Got the pay link or ordered, has not paid'],
  ['flyer', 'Flyer made', 'Paid: the flyer is made or being made'],
];
const LD = sql`right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10)`;
const leadOrder = sql`(o.data->>'leadId' = l.id::text
  or (length(${LD}) = 10 and right(regexp_replace(coalesce(o.data->>'phone', ''), '\\D', '', 'g'), 10) = ${LD}))`;
const hasTag = (/** @type {string[]} */ t) => sql`exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag in ${sql(t)})`;
/** The furthest step one lead (aliased l) has reached, as a STOPS key. */
const furthest = sql`case
  when exists (select 1 from orders o where o.status = 'paid' and ${leadOrder}) then 'flyer'
  when ${hasTag(['ai-order-link-sent', 'ai-order-placed'])} or exists (select 1 from orders o where ${leadOrder}) then 'pay'
  when exists (select 1 from text_consents c where c.phone = ${LD} and c.yes_at is not null)
    or exists (select 1 from funnel_events e where e.lead_id = l.id and e.event = 'responded')
    or exists (select 1 from texts t where t.lead_id = l.id and t.direction = 'in') then 'order'
  when exists (select 1 from text_consents c where c.phone = ${LD})
    or exists (select 1 from texts t where t.lead_id = l.id and t.direction = 'out') then 'text'
  when exists (select 1 from activities a where a.lead_id = l.id and a.outcome <> 'note')
    or (length(${LD}) = 10 and l.status <> 'do_not_call' and not ${listedSql()}) then 'call'
  else 'find' end`;

/** @param {number} days */
const since = (days) => sql`(${today()}::date - ${days - 1}::int)`;
/** @param {string} col */
const local = (col) => sql`(${sql(col)} at time zone ${TZ})::date`;
const paidAt = sql`coalesce((data->>'paidAt')::timestamptz, created_at)`;

// The lead an order belongs to: the lead it was placed from, or the lead with the same phone number.
const orderLead = sql`(select l.id from leads l where l.id::text = o.data->>'leadId'
  or (length(regexp_replace(coalesce(o.data->>'phone', ''), '\\D', '', 'g')) >= 10
      and right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10) = right(regexp_replace(o.data->>'phone', '\\D', '', 'g'), 10))
  order by l.id limit 1)`;

/** Leads contacted (call or text) in the period: the start of the chain. */
/** @param {any} from */
const contacted = (from) => sql`
  select distinct lead_id as id from activities where outcome <> 'note' and ${local('created_at')} >= ${from}
  union select distinct lead_id from texts where direction = 'out' and lead_id is not null and ${local('created_at')} >= ${from}`;
/** @param {any} from */
const saidYes = (from) => sql`select lead_id as id from lead_tags where tag = 'ai-outreach-eligible' and lead_id in (${contacted(from)})`;
/** @param {any} from */
const replied = (from) => sql`select lead_id as id from funnel_events where event = 'responded' and lead_id in (${saidYes(from)})`;
/** @param {any} from */
const orderedIds = (from) => sql`select o.id from orders o where ${orderLead} in (${replied(from)})`;

/**
 * The lead or order ids behind one number. The funnel follows ONE group of leads, the ones contacted in
 * the period, so each step is a part of the step before it and a count can never be bigger than the
 * one above. "Leads found" is the number of new leads in the period (a separate measure, not the
 * start of the chain). Orders that are not from a lead in that chain (website orders, or a lead that
 * ordered without texting back) are counted apart, as "other".
 */
function query(/** @type {string} */ what, /** @type {number} */ days) {
  const from = since(days);
  switch (what) {
    case 'found':
      return sql`select id from leads where ${local('found_at')} >= ${from}`;
    case 'contacted':
      return contacted(from);
    case 'yes':
      return saidYes(from);
    case 'replied':
      return replied(from);
    case 'ordered':
      return orderedIds(from);
    case 'paid':
      return sql`select o.id from orders o where o.status = 'paid' and o.id in (${orderedIds(from)})`;
    case 'other':
      return sql`select o.id from orders o where ${local('o.created_at')} >= ${from} and o.id not in (${orderedIds(from)})`;
    case 'otherPaid':
      return sql`select o.id from orders o where o.status = 'paid' and (${paidAt} at time zone ${TZ})::date >= ${from} and o.id not in (${orderedIds(from)})`;
    case 'stop-find':
    case 'stop-call':
    case 'stop-text':
    case 'stop-order':
    case 'stop-pay':
    case 'stop-flyer':
      return sql`select l.id from leads l where ${local('l.found_at')} >= ${from} and ${furthest} = ${what.slice(5)}`;
    case 'paidAny':
      return sql`select id from orders where status = 'paid' and (${paidAt} at time zone ${TZ})::date >= ${from}`;
    default:
      return null;
  }
}

/** { found, contacted, yes, replied, ordered, paid, other, otherPaid, revenue, tax } for the last `days` days.
 * revenue is the flyer prices only; tax is the Tempe sales tax charged on top (the city's money, to be paid
 * to it, never counted as money taken in or paid as commission). Orders paid before the tax have none. */
/** @param {number} days */
export async function funnelFor(days) {
  await ensureSchema();
  /** @type {Record<string, any>} */
  const out = {};
  for (const what of [...STEPS.map(([k]) => k), 'other', 'otherPaid']) {
    const [{ n }] = await sql`select count(*)::int as n from (${query(what, days)}) x`;
    out[what] = n;
  }
  const [{ revenue, tax }] = await sql`select coalesce(sum((data->>'price')::numeric), 0)::float as revenue,
                                         coalesce(sum((data->>'tax')::numeric), 0)::float as tax from orders
                                  where id in (${query('paidAny', days)})`;
  out.revenue = revenue;
  out.tax = tax;
  out.taxName = `${PRICE_LIST.tax.percent}% ${PRICE_LIST.tax.name}`;
  return out;
}

/** { find: n, call: n, ..., total } for the leads found in the last `days` days: each lead once, at its furthest step. */
/** @param {number} days */
export async function stopsFor(days) {
  await ensureSchema();
  const rows = await sql`select ${furthest} as k, count(*)::int as n from leads l where ${local('l.found_at')} >= ${since(days)} group by 1`;
  /** @type {Record<string, number>} */
  const out = Object.fromEntries(STOPS.map(([k]) => [k, 0]));
  for (const r of rows) out[r.k] = r.n;
  out.total = STOPS.reduce((a, [k]) => a + out[k], 0);
  return out;
}

/** { [lead id]: STOPS key } for these leads: where each one is in the pipeline now. */
/** @param {number[]} ids */
export async function stopOf(ids) {
  if (!ids.length) return {};
  const rows = await sql`select l.id, ${furthest} as k from leads l where l.id in ${sql(ids)}`;
  return Object.fromEntries(rows.map((/** @type {any} */ r) => [String(r.id), r.k]));
}

/**
 * Whole percents that add up to exactly 100 (largest remainder), so the column never shows 99% or 101%.
 * @param {number[]} counts
 */
export function shares(counts) {
  const total = counts.reduce((a, b) => a + b, 0);
  if (!total) return counts.map(() => 0);
  const raw = counts.map((n) => (n * 100) / total);
  const out = raw.map(Math.floor);
  let left = 100 - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (left <= 0) break;
    out[i] += 1;
    left -= 1;
  }
  return out;
}

/** The records behind one number: leads, or orders for "ordered" and "paid". */
// mine: a salesperson's name. They see the totals on Results, but the lists behind them show only
// their own leads (and orders from their own leads), so the team's whole lead book isn't on show.
/**
 * @param {string} what
 * @param {number} days
 * @param {string} [mine]
 */
export async function listFor(what, days, mine = '') {
  await ensureSchema();
  const q = query(what, days);
  if (!q) return { kind: 'none', rows: [] };
  const own = mine ? sql`and lower(trim(l2.owner)) = lower(trim(${mine}))` : sql``;
  if (['ordered', 'paid', 'other', 'otherPaid'].includes(what)) {
    const rows = await sql`
      select o.id, o.status, o.created_at, coalesce((o.data->>'paidAt')::timestamptz, o.created_at) as paid_at,
             o.data->>'business' as business, o.data->>'package' as package,
             (o.data->>'price')::float as price, o.data->>'source' as source,
             ${orderLead} as lead_id,
             (select x.ref from leads x where x.id = (${orderLead})) as lead_ref
      from orders o where o.id in (${q})
        ${mine ? sql`and exists (select 1 from leads l2 where l2.id = (${orderLead}) ${own})` : sql``}
      order by o.created_at desc limit 300`;
    return { kind: 'orders', rows };
  }
  const rows = await sql`select l2.id, l2.ref, l2.business, l2.city, l2.phone, l2.status, l2.found_at from leads l2
    where l2.id in (${q}) ${own} order by l2.found_at desc limit 300`;
  return { kind: 'leads', rows };
}

/** "45%" of the step before, or "–" when there was nothing before. */
/**
 * @param {number} a
 * @param {number} b
 */
export const rate = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '–');
