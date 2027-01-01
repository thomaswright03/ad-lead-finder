'use server';
import { revalidatePath } from 'next/cache';
import { leadGuard } from './access';
import { requireAuth, who } from './auth';
import { deliver } from './bot';
import { CALL_PACKAGES, orderNo, promoLinkText } from './callOrder';
import { sql } from './db';
import { codeOf } from './people';
import { promoOnOrder } from './promoOrder';
import { PAUSED_WORDS, paused } from './settings';
import { personSteppedIn } from './stepIn';
import { addNote, addTag } from './tags';
import { CODE } from './templates';

// "Text them the promo price" on the Messages page (Thomas, 2026-12-31: sell at the website price "and if
// they need the promo code we can send them a different pay link in the app"). The order they have not paid
// goes down to the promo price, and the pay link is texted to them again with the new total. It stays
// one order, so nobody can pay twice; the site opens a new card page when the price changed
// (samePrice in site/lib/stripe.js). What they signed at the old price is signed again.
/** @param {unknown} _prev @param {FormData} form */
export async function sendPromoLink(_prev, form) {
  await requireAuth();
  const leadId = Number(form.get('lead_id'));
  const orderId = String(form.get('order_id') || '');
  const guard = leadId ? await leadGuard(leadId, { call: true }) : 'This lead could not be found. Reload the page.';
  if (guard) return { error: guard };
  if (await paused().catch(() => true)) return { error: PAUSED_WORDS };
  const [o] = await sql`select id, number, data, status from orders where id = ${orderId} and data->>'leadId' = ${String(leadId)}`;
  if (!o) return { error: 'That order is no longer here. Reload the page.' };
  if (o.status !== 'unpaid') return { error: 'They already paid this one.' };
  const by = await who();
  let data = o.data;
  if (!data.promo) {
    const pkg = CALL_PACKAGES.find((p) => p.id === data.package);
    if (!pkg) return { error: 'This flyer is no longer sold, so it has no promo price.' };
    const code = (await codeOf(by)) || CODE;
    data = await promoOnOrder(o.id, pkg.id, code);
    if (!data) return { error: 'This order just changed. Reload the page and look again.' };
    await addNote(leadId, `Order ${orderNo(o.number, o.id)} changed from $${pkg.price} to the promo price, $${pkg.promo} (code ${data.promo}).`, { by });
  }
  const res = /** @type {any} */ (await deliver(leadId, promoLinkText(data), { by, payLink: true }));
  if (res.ok) {
    await addTag(leadId, 'ai-order-link-sent', { by });
    await personSteppedIn(leadId, by, 'texted');
  }
  revalidatePath('/texts');
  return res.ok
    ? { ok: true }
    : { error: `The order is at the promo price now, but the text did not go out: ${res.error || 'no reason given.'} Copy the link and send it yourself.` };
}
