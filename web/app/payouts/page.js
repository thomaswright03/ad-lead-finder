import Nav from '@/components/Nav';
import { AddPerson, PersonTools } from '@/components/PeopleForms';
import { requireAuth } from '@/lib/auth';
import { markPaidOut, removeCredit } from '@/lib/actions';
import { sql, today } from '@/lib/db';
import { creditPaidOrders, listPeople, peopleTables, WINDOW_DAYS } from '@/lib/people';
import { dollars, nameKey } from '@/lib/payoutRules';

export const dynamic = 'force-dynamic';

const PACKAGES = { basic: 'Basic flyer', 'basic-3': '3 basic flyers', quality: 'Quality flyer', 'quality-3': '3 quality flyers', animated: 'Animated flyer', 'animated-3': '3 animated flyers' };
const monthName = (m) => new Date(`${m}-15T12:00:00Z`).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayOf = (d) => new Date(d).toLocaleDateString('en-US', { timeZone: 'America/Phoenix', month: 'short', day: 'numeric' });
const shift = (m, by) => { const d = new Date(`${m}-15T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + by); return d.toISOString().slice(0, 7); };

// What each person earned: their paid orders for the month, their share, and what has been paid out.
// The owner sees everyone and manages the people. A person with their own sign-in sees only theirs.
export default async function Payouts({ searchParams }) {
  const me = await requireAuth();
  const owner = me.role === 'owner';
  const sp = await searchParams;
  const month = /^\d{4}-\d{2}$/.test(sp?.m || '') ? sp.m : today().slice(0, 7);
  await peopleTables();
  await creditPaidOrders();
  const everyone = await listPeople();
  const people = owner ? everyone : everyone.filter((p) => p.key === nameKey(me.name));
  const rows = await sql`
    select p.*, o.data->>'business' as business, o.data->>'package' as package, o.data->>'source' as source
    from payouts p left join orders o on o.id = p.order_id
    where to_char(p.paid_at at time zone 'America/Phoenix', 'YYYY-MM') = ${month}
      ${owner ? sql`` : sql`and p.person = ${nameKey(me.name)}`}
    order by p.paid_at`;
  const [house = { n: 0, cents: 0 }] = owner ? await sql`
    select count(*)::int as n, coalesce(sum(round((o.data->>'price')::numeric * 100)), 0)::int as cents
    from orders o left join payouts p on p.order_id = o.id
    where o.status = 'paid' and p.order_id is null and o.data->>'paidAt' is not null
      and (o.data->>'business') not ilike 'TEST ORDER%'
      and to_char((o.data->>'paidAt')::timestamptz at time zone 'America/Phoenix', 'YYYY-MM') = ${month}`.catch(() => []) : [];

  return (
    <>
      <Nav current="payouts" />
      <main>
        <h1>Payouts</h1>
        <p className="muted">
          {owner
            ? `Each person's share of the flyers they sold. A sale is theirs when it comes from a lead they called or texted (and they were in touch in the ${WINDOW_DAYS} days before it was paid), or when the customer used their own promo code.`
            : `Your share of the flyers you sold. A sale is yours when it comes from a lead you called or texted (and you were in touch in the ${WINDOW_DAYS} days before it was paid), or when the customer used your promo code.`}
        </p>
        <div className="month-pick">
          <a href={`/payouts?m=${shift(month, -1)}`}>← {monthName(shift(month, -1))}</a>
          <b>{monthName(month)}</b>
          {month < today().slice(0, 7) ? <a href={`/payouts?m=${shift(month, 1)}`}>{monthName(shift(month, 1))} →</a> : <span />}
        </div>

        {people.length === 0 && (
          <div className="card"><p>{owner ? 'Nobody is set up to earn a share yet. Add a person below.' : 'Your name is not set up to earn a share. Ask the owner.'}</p></div>
        )}

        {people.map((p) => {
          const mine = rows.filter((r) => r.person === p.key);
          const live = mine.filter((r) => !r.removed_at);
          const sold = live.reduce((a, r) => a + r.amount_cents, 0);
          const earned = live.reduce((a, r) => a + r.cents, 0);
          const owed = live.filter((r) => !r.paid_out_at).reduce((a, r) => a + r.cents, 0);
          return (
            <section className="card payout" key={p.key}>
              <div className="payout-head">
                <h2>{p.name}{!p.active && <span className="chip quiet">sign-in off</span>}</h2>
                <span className="muted">{p.rate}% of each sale{p.code ? ` · code ${p.code}` : ''}</span>
              </div>
              <div className="tiles">
                <div><b>{live.length}</b><span>{live.length === 1 ? 'flyer order' : 'flyer orders'}</span></div>
                <div><b>{dollars(sold)}</b><span>customers paid</span></div>
                <div><b>{dollars(earned)}</b><span>{owner ? `${p.name}'s share` : 'your share'}</span></div>
                <div className={owed ? 'hot' : ''}><b>{dollars(owed)}</b><span>still to pay out</span></div>
              </div>
              {mine.length > 0 && (
                <div className="payout-scroll"><table className="payout-rows">
                  <thead><tr><th>Date</th><th>Business</th><th>Order</th><th>Why it counts</th><th className="num">Paid</th><th className="num">Share</th><th>Status</th>{owner && <th />}</tr></thead>
                  <tbody>
                    {mine.map((r) => (
                      <tr key={r.order_id} className={r.removed_at ? 'gone' : ''}>
                        <td className="day">{dayOf(r.paid_at)}</td>
                        <td>{r.business || 'Order ' + r.order_id.slice(0, 13)}</td>
                        <td>{PACKAGES[r.package] || r.package || ''}{r.source === 'text' ? ' · by text' : ''}</td>
                        <td>{r.basis === 'code' ? `Code ${p.code || ''}`.trim() : 'Lead worked'}</td>
                        <td className="num">{dollars(r.amount_cents)}</td>
                        <td className="num">{dollars(r.cents)}</td>
                        <td>{r.removed_at ? `Removed: ${r.removed_why}` : r.paid_out_at ? `Paid out ${dayOf(r.paid_out_at)}` : 'Owed'}</td>
                        {owner && (
                          <td>
                            {!r.paid_out_at && (
                              <form action={removeCredit} className="inline">
                                <input type="hidden" name="order_id" value={r.order_id} />
                                {r.removed_at
                                  ? <button className="link" name="do" value="back">Put back</button>
                                  : <><input name="why" placeholder="refunded" maxLength={200} className="tiny" /><button className="link" name="do" value="remove">Remove</button></>}
                              </form>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table></div>
              )}
              {mine.length === 0 && <p className="muted">No sales in {monthName(month)}.</p>}
              {owner && owed > 0 && (
                <form action={markPaidOut} className="row">
                  <input type="hidden" name="person" value={p.key} />
                  <input type="hidden" name="month" value={month} />
                  <button className="btn primary">I paid {p.name} {dollars(owed)} for {monthName(month)}</button>
                  <span className="muted">This only records it. No money is sent from here.</span>
                </form>
              )}
              {owner && <PersonTools person={{ key: p.key, name: p.name, rate: p.rate, active: p.active, hasPassword: p.has_password, linkOpen: p.link_open }} />}
            </section>
          );
        })}

        {owner && (
          <>
            <p className="muted">
              {house.n ? `${house.n} other paid ${house.n === 1 ? 'order' : 'orders'} in ${monthName(month)} (${dollars(house.cents)}) ${house.n === 1 ? 'is' : 'are'} not credited to anyone, so ${house.n === 1 ? 'it is' : 'they are'} all yours.` : `Every paid order in ${monthName(month)} that is not listed above is all yours.`}
              {' '}Refunds are not seen automatically: use Remove on an order you refunded.
            </p>
            <section className="card">
              <h2>Add a person</h2>
              <p className="muted">They get a link to choose their own password. From then on every lead they call or text is marked theirs. Do not give them the app&apos;s own password: with it, anyone can sign in under any name.</p>
              <AddPerson />
            </section>
          </>
        )}
      </main>
    </>
  );
}
