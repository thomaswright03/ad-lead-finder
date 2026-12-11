import Nav from '@/components/Nav';
import { AddPerson, PersonTools } from '@/components/PeopleForms';
import { isPartner, payoutsUnlocked, requireAuth, UNLOCK_MINUTES } from '@/lib/auth';
import PayoutsLock from '@/components/PayoutsLock';
import { giveOrderAction, lockPayoutsAction, markPaidOut, removeCredit } from '@/lib/actions';
import { sql, today } from '@/lib/db';
import { creditPaidOrders, listPeople, peopleTables } from '@/lib/people';
import { dollars, nameKey, PACKAGES } from '@/lib/payoutRules';
import { logged } from '@/lib/log';
import CopyButton from '@/components/CopyButton';
import { PAY_METHODS, payWords, showPhone } from '@/lib/profileRules';
import RoleTag from '@/components/RoleTag';
import { TITLES } from '@/lib/leaderRules';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Payouts' };

const monthName = (m) => new Date(`${m}-15T12:00:00Z`).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayOf = (d) => new Date(d).toLocaleDateString('en-US', { timeZone: 'America/Phoenix', month: 'short', day: 'numeric' });
const shift = (m, by) => {
  const d = new Date(`${m}-15T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + by);
  return d.toISOString().slice(0, 7);
};

// What each person earned: their paid orders for the month, their share, and what has been paid out.
// The owner sees everyone and manages the people. A partner sees everyone too, read only (no buttons,
// no payout handles). A salesperson with their own sign-in sees only theirs.
export default async function Payouts({ searchParams }) {
  const me = await requireAuth();
  const owner = me.role === 'owner';
  const partner = !owner && (await isPartner());
  const all = owner || partner;
  const sp = await searchParams;
  const month = /^\d{4}-\d{2}$/.test(sp?.m || '') ? sp.m : today().slice(0, 7);
  if (!(await payoutsUnlocked()))
    return (
      <>
        <Nav current="payouts" />
        <main id="main" tabIndex={-1}>
          <h1>Payouts</h1>
          <PayoutsLock owner={owner || Boolean(me.viewing)} month={sp?.m || ''} minutes={UNLOCK_MINUTES} />
        </main>
      </>
    );
  await peopleTables();
  await creditPaidOrders();
  const everyone = await listPeople();
  const people = all ? everyone : everyone.filter((p) => p.key === nameKey(me.name));
  const rows = await sql`
    select p.*, o.data->>'business' as business, o.data->>'package' as package, o.data->>'source' as source
    from payouts p left join orders o on o.id = p.order_id
    where to_char(p.paid_at at time zone 'America/Phoenix', 'YYYY-MM') = ${month}
      ${all ? sql`` : sql`and p.person = ${nameKey(me.name)}`}
    order by p.paid_at`;
  // Paid orders of the month that nobody earned a share on. The owner can credit one by hand.
  const house = owner
    ? await sql`
    select o.id, o.data->>'business' as business, o.data->>'package' as package, o.data->>'paidAt' as paid_at,
           round((o.data->>'price')::numeric * 100)::int as cents
    from orders o left join payouts p on p.order_id = o.id
    where o.status = 'paid' and p.order_id is null and o.data->>'paidAt' is not null
      and (o.data->>'business') not ilike 'TEST ORDER%'
      and to_char((o.data->>'paidAt')::timestamptz at time zone 'America/Phoenix', 'YYYY-MM') = ${month}
    order by o.data->>'paidAt'`.catch(logged('payouts page: database read', []))
    : [];
  const houseCents = house.reduce((a, r) => a + (r.cents || 0), 0);
  const earners = everyone.filter((p) => p.active);
  // Orders removed (refunded) after they were already paid out: taken off the next payout.
  const back = await sql`
    select person, count(*)::int as n, coalesce(sum(cents), 0)::int as cents from payouts
    where removed_at is not null and paid_out_at is not null and taken_back_at is null
      ${all ? sql`` : sql`and person = ${nameKey(me.name)}`}
    group by person`;

  // Each person's numbers for the month, worked out once: the cards below and the totals on top use them.
  /** @type {{ p: any, mine: any[], live: any[], sold: number, earned: number, unpaid: number, takeBack: { n: number, cents: number }, covers: boolean, owed: number }[]} */
  const cards = people.map((p) => {
    const mine = rows.filter((r) => r.person === p.key);
    const live = mine.filter((r) => !r.removed_at);
    const sold = live.reduce((a, r) => a + r.amount_cents, 0);
    const earned = live.reduce((a, r) => a + r.cents, 0);
    const unpaid = live.filter((r) => !r.paid_out_at).reduce((a, r) => a + r.cents, 0);
    const takeBack = back.find((b) => b.person === p.key) || { n: 0, cents: 0 };
    // A refund on an order already paid out comes off what is owed now. If it is more than
    // this month's share, it waits for a month that covers it.
    const covers = takeBack.cents > 0 && unpaid >= takeBack.cents;
    const owed = covers ? unpaid - takeBack.cents : unpaid;
    return { p, mine, live, sold, earned, unpaid, takeBack, covers, owed };
  });
  const sum = (/** @type {'sold' | 'earned' | 'owed'} */ k) => cards.reduce((a, c) => a + c[k], 0);
  const orders = cards.reduce((a, c) => a + c.live.length, 0);

  return (
    <>
      <Nav current="payouts" />
      <main id="main" tabIndex={-1} className="wide">
        <div className="pagehead">
          <h1>Payouts</h1>
          <form action={lockPayoutsAction}>
            <button className="btn">Lock Payouts</button>
          </form>
        </div>
        <p className="muted">
          {partner && (
            <>
              <span className="pill partner-pill">Partner view</span> You see everyone&apos;s payouts here, read only. Only the owner can change a share, credit an order or record
              a payout.{' '}
            </>
          )}
          {all
            ? "Each person's share of the flyers they sold. A sale is theirs when they imported the lead, logged a call on it or texted it before the moment it was paid, however long before. Only the first order from a business counts. What they do after the payment does not count, and notes or edits alone do not either. A sale also counts when the customer used their own promo code."
            : 'Your share of the flyers you sold. A sale is yours when you imported the lead, logged a call on it or texted it before the moment it was paid, however long before. Only the first order from a business counts. What you do after the payment does not count, and notes or edits alone do not either. A sale also counts when the customer used your promo code.'}
        </p>
        <div className="pay-month">
          <a href={`/payouts?m=${shift(month, -1)}`} aria-label={`Go to ${monthName(shift(month, -1))}`}>
            ← {monthName(shift(month, -1))}
          </a>
          <b>{monthName(month)}</b>
          {month < today().slice(0, 7) ? (
            <a href={`/payouts?m=${shift(month, 1)}`} aria-label={`Go to ${monthName(shift(month, 1))}`}>
              {monthName(shift(month, 1))} →
            </a>
          ) : (
            <span />
          )}
        </div>

        {people.length > 0 && (
          <div className="rs-hero pay-hero">
            <div className={`rs-money${sum('owed') ? '' : ' settled'}`}>
              <span>{all ? 'Still to pay out' : 'Still coming to you'}</span>
              <b>{dollars(sum('owed'))}</b>
              <small>{sum('owed') ? `for ${monthName(month)}` : `all settled for ${monthName(month)}`}</small>
            </div>
            <div className="rs-kpi">
              <span>Flyer orders</span>
              <b>{orders}</b>
              <small>{owner ? 'sold by your people' : partner ? 'sold by everyone' : 'sold by you'}</small>
            </div>
            <div className="rs-kpi">
              <span>Customers paid</span>
              <b>{dollars(sum('sold'))}</b>
              <small>on those orders</small>
            </div>
            <div className="rs-kpi">
              <span>{all ? 'Shares earned' : 'Your share'}</span>
              <b>{dollars(sum('earned'))}</b>
              <small>{sum('earned') ? `${dollars(sum('earned') - cards.reduce((a, c) => a + c.unpaid, 0))} paid out so far` : 'nothing yet'}</small>
            </div>
          </div>
        )}

        {people.length === 0 && (
          <div className="card">
            <p>{owner ? 'Nobody is set up to earn a share yet. Add a person below.' : 'Your name is not set up to earn a share. Ask the owner.'}</p>
          </div>
        )}

        {cards.map(({ p, mine, live, sold, earned, unpaid, takeBack, covers, owed }) => {
          const paidShare = earned ? (earned - unpaid) / earned : 0;
          return (
            <section className="card payout" key={p.key}>
              <div className="payout-head">
                <span className="profile-avatar" aria-hidden="true">
                  {p.name.charAt(0).toUpperCase()}
                </span>
                <h2>
                  {p.name}
                  <RoleTag title={p.access === 'partner' ? TITLES.partner : TITLES.sales} />
                  {!p.active && <span className="chip quiet">sign-in off</span>}
                </h2>
                <span className="pay-terms">
                  <span className="pill">{p.rate}% of each sale</span>
                  {p.closer_rate != null && <span className="pill">{p.closer_rate}% on leads taken from Interested, never bought</span>}
                  {p.code && p.access === 'partner' ? <span className="pill code">code {p.code}</span> : null}
                </span>
              </div>
              {owner && (
                <div className="pay-to">
                  {p.pay_method ? (
                    <>
                      <span className="pay-badge">{PAY_METHODS[p.pay_method]?.name || p.pay_method}</span>
                      <b className="pay-handle">{p.pay_handle}</b>
                      {p.pay_handle && <CopyButton text={p.pay_handle} label="Copy" />}
                    </>
                  ) : (
                    <span className="muted">No payout method chosen yet. They pick one on their profile.</span>
                  )}
                  <span className="muted pay-contact">{[p.email, p.phone && showPhone(p.phone)].filter(Boolean).join(' · ') || 'No email or phone on their profile'}</span>
                </div>
              )}
              {!owner && p.key === nameKey(me.name) && (
                <p className="muted">
                  {p.pay_method ? `Paid by ${payWords(p.pay_method, p.pay_handle)}. ` : 'No payout method chosen yet. '}
                  <a href="/profile">{p.pay_method ? 'Change it on your profile' : 'Pick one on your profile'}</a>
                </p>
              )}
              <div className="tiles">
                <div>
                  <b>{live.length}</b>
                  <span>{live.length === 1 ? 'flyer order' : 'flyer orders'}</span>
                </div>
                <div>
                  <b>{dollars(sold)}</b>
                  <span>customers paid</span>
                </div>
                <div>
                  <b>{dollars(earned)}</b>
                  <span>{p.key !== nameKey(me.name) ? `${p.name}'s share` : 'your share'}</span>
                </div>
                <div className={owed ? 'hot' : ''}>
                  <b>{dollars(owed)}</b>
                  <span>still to pay out</span>
                </div>
              </div>
              {earned > 0 && (
                <div className="pay-progress" title={`${dollars(earned - unpaid)} of ${dollars(earned)} paid out`}>
                  <div className="goal-bar" aria-hidden="true">
                    <i style={{ width: `${paidShare * 100}%` }} />
                  </div>
                  <small>
                    {dollars(earned - unpaid)} of {dollars(earned)} paid out
                  </small>
                </div>
              )}
              {mine.length > 0 && (
                <div className="payout-scroll">
                  <table className="payout-rows stack">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Business</th>
                        <th>Order</th>
                        <th>Why it counts</th>
                        <th className="num">Paid</th>
                        <th className="num">Share</th>
                        <th>Status</th>
                        {owner && <th />}
                      </tr>
                    </thead>
                    <tbody>
                      {mine.map((r) => (
                        <tr key={r.order_id} className={r.removed_at ? 'gone' : ''}>
                          <td className="day" data-label="Date">
                            {dayOf(r.paid_at)}
                          </td>
                          <td data-label="Business" className="cell-name">
                            {r.business || 'Order ' + r.order_id.slice(0, 13)}
                          </td>
                          <td data-label="Order">
                            {PACKAGES[r.package] || r.package || ''}
                            {r.source === 'text' ? ' · by text' : r.source === 'email' ? ' · by email' : ''}
                          </td>
                          <td data-label="Why it counts">{r.why || (r.basis === 'code' ? 'Used their promo code' : 'Their name was on the lead')}</td>
                          <td className="num" data-label="Paid">
                            {dollars(r.amount_cents)}
                          </td>
                          <td className="num" data-label="Share">
                            {dollars(r.cents)}
                          </td>
                          <td data-label="Status">
                            <span className={`pill pay-st ${r.removed_at ? 'gone' : r.paid_out_at ? 'done' : 'owed'}`}>
                              {r.removed_at
                                ? `Removed: ${r.removed_why}${r.paid_out_at ? (r.taken_back_at ? ' (taken back)' : ' (already paid out, to take back)') : ''}`
                                : r.paid_out_at
                                  ? `Paid out ${dayOf(r.paid_out_at)}`
                                  : 'Owed'}
                            </span>
                          </td>
                          {owner && (
                            <td>
                              {!(r.removed_at && r.paid_out_at) && (
                                <form action={removeCredit} className="inline">
                                  <input type="hidden" name="order_id" value={r.order_id} />
                                  {r.removed_at ? (
                                    <button className="link" name="do" value="back">
                                      Put back
                                    </button>
                                  ) : (
                                    <>
                                      <input name="why" placeholder="refunded" maxLength={200} className="tiny" />
                                      <button className="link" name="do" value="remove">
                                        Remove
                                      </button>
                                    </>
                                  )}
                                </form>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {mine.length === 0 && <p className="muted">No sales in {monthName(month)}.</p>}
              {takeBack.cents > 0 && (
                <p className="notice">
                  {dollars(takeBack.cents)} to take back for {takeBack.n === 1 ? 'a refunded order' : `${takeBack.n} refunded orders`} that had already been paid out.
                  {covers ? ' It is taken off what is owed now.' : ' It is more than what is owed this month, so it waits for a month that covers it.'}
                </p>
              )}
              {owner && (owed > 0 || covers) && unpaid > 0 && (
                <form action={markPaidOut} className="row pay-now">
                  <input type="hidden" name="person" value={p.key} />
                  <input type="hidden" name="month" value={month} />
                  {covers && <input type="hidden" name="take_back" value="yes" />}
                  <button className="btn primary paid-btn">
                    I paid {p.name} {dollars(owed)} for {monthName(month)}
                    {p.pay_method ? ` by ${PAY_METHODS[p.pay_method]?.name || p.pay_method}` : ''}
                  </button>
                  <span className="muted">This only records it. No money is sent from here.</span>
                </form>
              )}
              {owner && (
                <PersonTools
                  person={{
                    key: p.key,
                    name: p.name,
                    rate: p.rate,
                    closerRate: p.closer_rate,
                    active: p.active,
                    access: p.access,
                    hasPassword: p.has_password,
                    linkOpen: p.link_open,
                  }}
                  others={everyone.filter((/** @type {any} */ o) => o.key !== p.key && o.active).map((/** @type {any} */ o) => o.name)}
                />
              )}
            </section>
          );
        })}

        {owner && (
          <>
            <section className="card pay-house">
              <p className="goal-kicker">All yours</p>
              <h2>Not credited to anyone</h2>
              <p className="muted">
                {house.length
                  ? `${house.length} paid ${house.length === 1 ? 'order' : 'orders'} in ${monthName(month)} (${dollars(houseCents)}) ${house.length === 1 ? 'has' : 'have'} no person's call, text or import before the payment, or ${house.length === 1 ? 'is a repeat order' : 'are repeat orders'}, so ${house.length === 1 ? 'it is' : 'they are'} all yours.`
                  : `No other paid orders in ${monthName(month)}.`}{' '}
                Refunds are not seen automatically: use Remove on an order you refunded.
              </p>
              {house.length > 0 && earners.length > 0 && (
                <details className="edit">
                  <summary>Credit one of these to a person by hand</summary>
                  <div className="payout-scroll">
                    <table className="payout-rows">
                      <tbody>
                        {house.map((r) => (
                          <tr key={r.id}>
                            <td className="day">{dayOf(r.paid_at)}</td>
                            <td>{r.business || 'Order ' + r.id.slice(0, 13)}</td>
                            <td>{PACKAGES[r.package] || r.package || ''}</td>
                            <td className="num">{dollars(r.cents || 0)}</td>
                            <td>
                              <form action={giveOrderAction} className="inline">
                                <input type="hidden" name="order_id" value={r.id} />
                                <select name="person">
                                  {earners.map((e) => (
                                    <option key={e.key} value={e.key}>
                                      {e.name}
                                    </option>
                                  ))}
                                </select>
                                <button className="link">Credit</button>
                              </form>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
            </section>
            <section className="card pay-add">
              <p className="goal-kicker">Grow the team</p>
              <h2>Add a person</h2>
              <p className="muted">
                They get a link to choose their own password. From then on everything they do on a lead is kept under their name with the time. Do not give them the app&apos;s own
                password: with it, anyone can sign in under any name.
              </p>
              <AddPerson />
            </section>
          </>
        )}
      </main>
    </>
  );
}
