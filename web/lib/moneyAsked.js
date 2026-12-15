// "Money asked for" at the top of Results (Thomas, 2026-12-15): every dollar we have ever asked a
// lead to pay, all time. Only an outgoing text that names a price counts ("do you want this flyer for
// $25.79?"), never a plain "do you want this flyer?". Each ask is counted once:
//   1. Each order whose pay link we texted counts once, at the order's own price. A second text with the
//      same link (a reminder) adds nothing, and nor do the prices the bot named on the way to that order:
//      they were the same ask.
//   2. A number that was named a price but never sent a pay link counts once, at the FIRST price from our
//      price list that we texted it. Listing choices ("$25.79, or 3 for $52.19") is one ask, not two.
// Only amounts on the price list (full or promo price) count, so a lead's own "$50 off" that the bot
// repeats back is not money we asked for. Orders made on the website alone (no text from us) do not count.
// One query, read once per page load (no polling): only one row comes back from the database.
import { sql } from './db.js';
import { ensureSchema } from './schema';
import { ASK_PRICES } from './moneyAskedRules.js';

/**
 * { total, orders, offers }: dollars asked for all time, how many pay-link orders and how many numbers
 * named a price without a pay link. `phones` (ten digits) limits it to those numbers, for tests.
 * @param {{ phones?: string[] }} [opts]
 */
export async function moneyAsked({ phones } = {}) {
  await ensureSchema();
  const list = `{${ASK_PRICES.join(',')}}`;
  const only = phones ? sql`and t.phone = any(${`{${phones.join(',')}}`}::text[])` : sql``;
  const [row] = await sql`
    with ours as (
      select t.phone, t.created_at, t.id, t.body from texts t
      where t.direction = 'out' and (t.body like '%$%' or t.body like '%/pay/%') ${only}
    ),
    linked as (
      select distinct on (o.id) o.id, w.phone, coalesce((o.data->>'price')::numeric, 0) as price
      from (select phone, substring(body from '/pay/([0-9]{8}-[0-9a-f]{32})') as oid from ours where body like '%/pay/%') w
      join orders o on o.id = w.oid
    ),
    offers as (
      select distinct on (p.phone) p.phone, replace(m.a[1], ',', '')::numeric as price
      from ours p
      cross join lateral regexp_matches(p.body, '\\$\\s?([0-9]{1,4}(?:,[0-9]{3})*\\.[0-9]{2})', 'g') with ordinality as m(a, n)
      where replace(m.a[1], ',', '')::numeric = any(${list}::numeric[])
        and not exists (select 1 from linked k where k.phone = p.phone)
      order by p.phone, p.created_at, p.id, m.n
    )
    select (select coalesce(sum(price), 0) from linked)::float + (select coalesce(sum(price), 0) from offers)::float as total,
           (select count(*) from linked)::int as orders,
           (select count(*) from offers)::int as offers`;
  return row;
}
