import { notFound } from 'next/navigation';
import { findPackage, money } from '@/lib/site';
import { listOrders } from '@/lib/store';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Orders · Wright AI Solutions', robots: { index: false } };

// Local-only order inbox. Hidden in production until it has a login.
export default async function Orders() {
  if (process.env.NODE_ENV === 'production' && !process.env.SHOW_ORDERS) notFound();
  const orders = await listOrders();
  return (
    <main className="wrap page">
      <div className="kicker">Orders</div>
      <h2>{orders.length} order{orders.length === 1 ? '' : 's'}</h2>
      {!orders.length ? <p className="muted">No orders yet. Place a test one at <a href="/order">/order</a>.</p> : (
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead><tr><th>When</th><th>Business</th><th>Package</th><th>Contact</th><th>Details</th><th>Ad</th><th>Status</th></tr></thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <td>{new Date(o.createdAt).toLocaleString('en-US', { timeZone: 'America/Phoenix', dateStyle: 'short', timeStyle: 'short' })}</td>
                  <td><strong>{o.business}</strong><br /><span className="muted">{o.area}</span>{o.page && <><br /><a href={o.page} target="_blank" rel="noreferrer">FB page</a></>}</td>
                  <td>{findPackage(o.package)?.name}<br /><span className="muted">{money(o.price)}{o.promo ? ` · ${o.promo}` : ''}</span></td>
                  <td>{o.name}<br /><a href={`tel:${o.phone}`}>{o.phone}</a><br /><a href={`mailto:${o.email}`}>{o.email}</a></td>
                  <td style={{ maxWidth: 280 }}>{o.service}{o.priceInfo && <><br /><span className="muted">Price: {o.priceInfo}</span></>}{o.deal && <><br /><span className="muted">Deal: {o.deal}</span></>}{o.notes && <><br /><span className="muted">{o.notes}</span></>}</td>
                  <td><div className="thumbs">
                    {(o.adFiles || []).map((f) => <a key={f} href={`/orders/file/${o.id}/${f}`} target="_blank"><img src={`/orders/file/${o.id}/${f}`} alt="" /></a>)}
                    {(o.photoFiles || []).map((f) => <a key={'p' + f} href={`/orders/file/${o.id}/photos-${f}`} target="_blank"><img src={`/orders/file/${o.id}/photos-${f}`} alt="" /></a>)}
                  </div></td>
                  <td><span className={`status ${o.status}`}>{o.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
