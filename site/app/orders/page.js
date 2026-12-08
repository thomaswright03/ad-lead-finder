import { kickOn } from '@/lib/kick';
import { requireAuth } from '@/lib/auth';
import { draftMessage, emailOn } from '@/lib/email';
import { findPackage, money } from '@/lib/site';
import { listOrders } from '@/lib/store';
import { markPaid } from './actions';
import RetryForm from './RetryForm';
import SendForm from './SendForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Orders · Wright AI Solutions', robots: { index: false } };

const when = (d) => new Date(d).toLocaleString('en-US', { timeZone: 'America/Phoenix', dateStyle: 'short', timeStyle: 'short' });
const FLYER = { needs_photo: 'No flyer yet: it needs a photo. Add one below, or try again without.', failed: 'The flyer could not be made. Try again below.' };

// Order inbox: what came in, the flyer once it is made, and the button that emails it.
export default async function Orders() {
  await requireAuth();
  const orders = await listOrders();
  const emailReady = emailOn();
  return (
    <main className="wrap page">
      <div className="kicker">Orders</div>
      <h2>{orders.length} order{orders.length === 1 ? '' : 's'}</h2>
      {!orders.length && <p className="muted">No orders yet. Place a test one at <a href="/order">/order</a>.</p>}
      {orders.map((o) => (
        <section key={o.id} className="order">
          <header>
            <div>
              <strong>{o.business}</strong> <span className="muted">· {o.area} · {when(o.createdAt)}</span><br />
              <span className="muted">{findPackage(o.package)?.name} · {money(o.price)}{o.promo ? ` · ${o.promo}` : ''} · order {o.id}{o.signed ? ` · signed by ${o.signed.name}` : ' · not signed'}</span>
            </div>
            <div>
              <span className={`status ${o.status}`}>{o.status}</span>
              {o.status !== 'paid' && <form action={markPaid} style={{ display: 'inline' }}><input type="hidden" name="id" value={o.id} /> <button className="link">Mark paid</button></form>}
            </div>
          </header>
          <div className="cols">
            <div>
              <p>{o.name ? `${o.name} · ` : ''}{o.source === 'text' && <span className="muted">Ordered by text · </span>}<a href={`tel:${o.phone}`}>{o.phone}</a> · <a href={`mailto:${o.email}`}>{o.email}</a>{o.page && <> · <a href={o.page} target="_blank" rel="noreferrer">FB page</a></>}</p>
              <p>{o.service}{o.priceInfo && <><br /><span className="muted">Price: {o.priceInfo}</span></>}{o.deal && <><br /><span className="muted">Deal: {o.deal}</span></>}{o.notes && <><br /><span className="muted">{o.notes}</span></>}</p>
              <div className="thumbs">
                {(o.adFiles || []).map((f) => <a key={f} href={`/orders/file/${o.id}/${f}`} target="_blank"><img src={`/orders/file/${o.id}/${f}`} alt="Their ad" /></a>)}
                {(o.photoFiles || []).map((f) => <a key={'p' + f} href={`/orders/file/${o.id}/photos-${f}`} target="_blank"><img src={`/orders/file/${o.id}/photos-${f}`} alt="Their photo" /></a>)}
              </div>
            </div>
            <div>
              {!o.flyer && <p className="muted">{o.status === 'paid' ? (kickOn() ? 'Flyer is being made. It usually shows up here within ten minutes.' : 'Flyer not made yet. It is made on the next daily run.') : 'No flyer is made until the order is paid.'}</p>}
              {o.flyer && o.flyer.status !== 'done' && <p className="notice">{FLYER[o.flyer.status] || o.flyer.status}</p>}
              {o.flyer && o.flyer.status !== 'done' && o.status === 'paid' && (
                <RetryForm order={{ id: o.id, business: o.business, area: o.area, priceInfo: o.priceInfo, deal: o.deal }} />
              )}
              {o.flyer?.status === 'done' && (
                <div className="made">
                  <div className="made-pics">
                  {o.flyer.hasVideo
                    ? <video src={`/orders/flyer/${o.id}/video`} poster={`/orders/flyer/${o.id}`} controls loop muted playsInline />
                    : <a href={`/orders/flyer/${o.id}`} target="_blank"><img src={`/orders/flyer/${o.id}`} alt="Finished flyer" /></a>}
                  {(o.flyer.more || []).map((f) => (f.hasVideo
                    ? <video key={f.n} src={`/orders/flyer/${o.id}/video?n=${f.n}`} poster={`/orders/flyer/${o.id}?n=${f.n}`} controls loop muted playsInline />
                    : <a key={f.n} href={`/orders/flyer/${o.id}?n=${f.n}`} target="_blank"><img src={`/orders/flyer/${o.id}?n=${f.n}`} alt={`Finished flyer ${f.n}`} /></a>))}
                  </div>
                  <div>
                    <p className="muted">Made {when(o.flyer.madeAt)}{o.sentAt ? ` · sent ${when(o.sentAt)}` : ' · not sent yet'}. {(o.flyer.more || []).length ? ` All ${o.flyer.more.length + 1} flyers of this 3-pack go in one email.` : ''} A finished flyer is emailed to the customer by itself; use this to send it again or with changes.{o.flyer.hasVideo && <> The email carries the video and the <a href={`/orders/flyer/${o.id}`} target="_blank">still picture</a>.</>}</p>
                    <SendForm id={o.id} draft={draftMessage(o)} sentAt={o.sentAt} emailReady={emailReady} />
                  </div>
                </div>
              )}
              {o.flyer?.notes && <details><summary>Notes from the flyer maker</summary><p className="post">{o.flyer.notes}</p></details>}
            </div>
          </div>
        </section>
      ))}
    </main>
  );
}
