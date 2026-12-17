import { kickOn } from '@/lib/kick';
import { styleNames } from '@/lib/styles';
import { requireAuth } from '@/lib/auth';
import { draftMessage, emailOn } from '@/lib/email';
import { factProblems } from '@/lib/flyerDone';
import { weeklyQuality } from '@/lib/quality';
import { orderedPackage, fmtWhen, money, orderNo, PAY_WORDS } from '@/lib/site';
import { listOrders } from '@/lib/store';
import { showPhone } from '@/lib/orderCheck';
import MarkPaid from './MarkPaid';
import OwnVideoForm from './OwnVideoForm';
import RetryForm from './RetryForm';
import SendForm from './SendForm';
import TypeSearch from './TypeSearch';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Orders · Wright AI Solutions', robots: { index: false } };

const when = fmtWhen;
const dots = (...parts) => parts.filter(Boolean).join(' · ');
// The search box matches the order number (with or without "WAS-"), the business, the email or the phone.
const matches = (o, q) => {
  if (!q) return true;
  const n = q.replace(/^was-?/i, '');
  const digits = q.replace(/\D/g, '');
  return (
    (/^\d+$/.test(n) && String(o.number || '') === n) ||
    [o.business, o.email, o.name, o.id].some((v) =>
      String(v || '')
        .toLowerCase()
        .includes(q.toLowerCase()),
    ) ||
    (digits.length >= 4 &&
      String(o.phone || '')
        .replace(/\D/g, '')
        .includes(digits))
  );
};
// A finished flyer the fact check stopped from being emailed, and that nobody has sent yet.
const held = (o) => o.flyer?.status === 'done' && !o.sentAt && factProblems(o).length > 0;
const FLYER = { needs_photo: 'No flyer yet: it needs a photo. Add one below, or try again without.', failed: 'The flyer could not be made. Try again below.' };

// Order inbox: what came in, the flyer once it is made, and the button that emails it.
export default async function Orders({ searchParams }) {
  await requireAuth();
  const q = String((await searchParams)?.q || '')
    .trim()
    .slice(0, 80);
  const all = await listOrders();
  const orders = all.filter((o) => matches(o, q));
  const emailReady = emailOn();
  const week = weeklyQuality(all);
  return (
    <main id="main" tabIndex={-1} className="wrap page">
      <div className="kicker">Orders</div>
      <h1 className="page-title">{q ? `${orders.length} of ${all.length} orders` : `${orders.length} order${orders.length === 1 ? '' : 's'}`}</h1>
      <form className="order-search" role="search">
        <input type="search" name="q" defaultValue={q} placeholder="Order number (WAS-1001), business, email or phone" aria-label="Search orders" />
        <TypeSearch />
        <button className="btn small ghost">Search</button>
        {q && <a href="/orders">Show all</a>}
      </form>
      {week.total > 0 && !q && (
        <details className="quality">
          <summary>
            This week&apos;s flyers: {week.total} made{week.rate != null ? `, ${week.passed} of ${week.checked} passed the fact check (${week.rate}%)` : ''}
          </summary>
          <p className="muted">The newest paid flyers, each with what the customer ordered, so you can check that the flyer says exactly that.</p>
          <ul className="quality-list">
            {week.sample.map(({ order: o, verdict, problems }) => (
              <li key={o.id}>
                <a href={`/orders/flyer/${o.id}`} target="_blank" rel="noreferrer">
                  <img src={`/orders/flyer/${o.id}`} alt={`Flyer for ${o.business}`} />
                </a>
                <div>
                  <strong>
                    <a href={`#o-${o.id}`}>{o.business}</a>
                  </strong>{' '}
                  <span className={`status ${verdict === 'passed' ? 'paid' : 'unpaid'}`}>{verdict}</span>
                  <br />
                  <small className="muted">
                    {dots(
                      o.area,
                      o.priceInfo && `Price: ${o.priceInfo}`,
                      o.deal && `Deal: ${o.deal}`,
                      o.website,
                      o.flyerPhone === '' ? 'no phone' : o.flyerPhone || o.phone,
                      styleNames(o.styles) && `Animations: ${styleNames(o.styles)}`,
                    )}
                  </small>
                  {problems.length > 0 && (
                    <ul>
                      {problems.map((p) => (
                        <li key={p}>
                          <small>{p}</small>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
      {!all.length && (
        <p className="muted">
          No orders yet. Place a test one at <a href="/order">/order</a>.
        </p>
      )}
      {all.length > 0 && !orders.length && <p className="muted">No order matches &ldquo;{q}&rdquo;.</p>}
      {orders.map((o) => (
        <section key={o.id} id={`o-${o.id}`} className="order">
          <header>
            <div>
              <strong>{o.business}</strong> <span className="muted">· {dots(o.area, when(o.createdAt))}</span>
              <br />
              <span className="muted">
                {dots(`Order ${orderNo(o)}`, orderedPackage(o.package)?.name, money(o.price), o.promo, o.signed ? `signed by ${o.signed.name}` : 'not signed')}
              </span>
              {o.status === 'paid' && o.paidBy && (
                <>
                  <br />
                  <small className="muted">
                    Paid {when(o.paidAt)} · {o.paidBy === 'stripe' ? 'by card (Stripe)' : o.paidBy}
                  </small>
                </>
              )}
            </div>
            <div className="order-pay">
              <span className={`status ${o.status}`}>{PAY_WORDS[o.status] || o.status}</span>
              {o.status !== 'paid' && (
                <MarkPaid
                  id={o.id}
                  business={o.business}
                  what={orderedPackage(o.package)?.name || o.package}
                  amount={money(o.price)}
                  email={o.email}
                  auto={kickOn()}
                  mail={emailReady}
                />
              )}
            </div>
          </header>
          <div className="cols">
            <div>
              <p>
                {o.name ? `${o.name} · ` : ''}
                {o.source === 'text' && <span className="muted">Ordered by text · </span>}
                {o.source === 'email' && <span className="muted">Ordered by email · </span>}
                <a href={`tel:${o.phone}`}>{showPhone(o.phone)}</a> · <a href={`mailto:${o.email}`}>{o.email}</a>
                {o.page && (
                  <>
                    {' '}
                    ·{' '}
                    <a href={o.page} target="_blank" rel="noreferrer">
                      FB page
                    </a>
                  </>
                )}
              </p>
              <p>
                {o.service}
                {o.priceInfo && (
                  <>
                    <br />
                    <span className="muted">Price: {o.priceInfo}</span>
                  </>
                )}
                {o.deal && (
                  <>
                    <br />
                    <span className="muted">Deal: {o.deal}</span>
                  </>
                )}
                {o.website && (
                  <>
                    <br />
                    <span className="muted">Website: {o.website}</span>
                  </>
                )}
                {o.notes && (
                  <>
                    <br />
                    <span className="muted">{o.notes}</span>
                  </>
                )}
              </p>
              <div className="thumbs">
                {(o.adFiles || []).map((f) => (
                  <a key={f} href={`/orders/file/${o.id}/${f}`} target="_blank" rel="noreferrer">
                    <img src={`/orders/file/${o.id}/${f}`} alt="Their ad" />
                  </a>
                ))}
                {(o.photoFiles || []).map((f) => (
                  <a key={'p' + f} href={`/orders/file/${o.id}/photos-${f}`} target="_blank" rel="noreferrer">
                    <img src={`/orders/file/${o.id}/photos-${f}`} alt="Their photo" />
                  </a>
                ))}
              </div>
            </div>
            <div>
              {!o.flyer && (
                <p className="muted">
                  {o.status === 'paid'
                    ? kickOn()
                      ? 'Flyer is being made. It usually shows up here within ten minutes.'
                      : 'Flyer not made yet. It is made on the next daily run.'
                    : 'No flyer is made until the order is paid.'}
                </p>
              )}
              {o.flyer && o.flyer.status !== 'done' && <p className="notice">{FLYER[o.flyer.status] || o.flyer.status}</p>}
              {held(o) && (
                <div className="notice">
                  <p>
                    <strong>Held: this flyer was not emailed because it doesn&apos;t match the order.</strong>
                  </p>
                  <ul>
                    {factProblems(o).map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                  <p>Send it as it is if it&apos;s right, or fix the details below and make it again.</p>
                </div>
              )}
              {o.flyer && (o.flyer.status !== 'done' || held(o)) && o.status === 'paid' && (
                <RetryForm order={{ id: o.id, business: o.business, area: o.area, priceInfo: o.priceInfo, deal: o.deal }} />
              )}
              {!o.sentAt && <OwnVideoForm id={o.id} has={Boolean(o.ownVideo)} />}
              {o.flyer?.status === 'done' && (
                <div className="made">
                  <div className="made-pics">
                    {o.flyer.hasVideo ? (
                      <video src={`/orders/flyer/${o.id}/video`} poster={`/orders/flyer/${o.id}`} controls loop muted playsInline />
                    ) : (
                      <a href={`/orders/flyer/${o.id}`} target="_blank" rel="noreferrer">
                        <img src={`/orders/flyer/${o.id}`} alt="Finished flyer" />
                      </a>
                    )}
                    {(o.flyer.more || []).map((f) =>
                      f.hasVideo ? (
                        <video key={f.n} src={`/orders/flyer/${o.id}/video?n=${f.n}`} poster={`/orders/flyer/${o.id}?n=${f.n}`} controls loop muted playsInline />
                      ) : (
                        <a key={f.n} href={`/orders/flyer/${o.id}?n=${f.n}`} target="_blank" rel="noreferrer">
                          <img src={`/orders/flyer/${o.id}?n=${f.n}`} alt={`Finished flyer ${f.n}`} />
                        </a>
                      ),
                    )}
                  </div>
                  <div>
                    <p className="muted">
                      Made {when(o.flyer.madeAt)}
                      {o.sentAt ? ` · sent ${when(o.sentAt)}` : ' · not sent yet'}.{' '}
                      {(o.flyer.more || []).length ? ` All ${o.flyer.more.length + 1} flyers of this 3-pack go in one email.` : ''}{' '}
                      {held(o) ? 'It is waiting for you.' : 'A finished flyer is emailed to the customer by itself; use this to send it again or with changes.'}
                      {o.flyer.hasVideo && (
                        <>
                          {' '}
                          The email carries the video and the{' '}
                          <a href={`/orders/flyer/${o.id}`} target="_blank" rel="noreferrer">
                            still picture
                          </a>
                          .
                        </>
                      )}
                    </p>
                    <SendForm id={o.id} draft={draftMessage(o)} sentAt={o.sentAt} emailReady={emailReady} />
                  </div>
                </div>
              )}
              {o.flyer?.notes && (
                <details>
                  <summary>Notes from the flyer maker</summary>
                  <p className="post">{o.flyer.notes}</p>
                </details>
              )}
            </div>
          </div>
        </section>
      ))}
    </main>
  );
}
