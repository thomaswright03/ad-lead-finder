'use server';
import { randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { requireOwner, who } from './auth';
import { sweepQuietly } from './contracts';
import { sql } from './db';
import { paidAmount, saleOrder } from './paidOutside';

/**
 * The owner records a sale that was paid outside the app (a payment link made by hand, cash, Zelle)
 * on a lead: a paid order is written at the amount typed, its flyer counts as delivered by hand (no
 * flyer run, no email, no text), and the lead becomes Sold. The same amount is not recorded twice
 * for one lead within a day.
 * @param {unknown} _prev
 * @param {FormData} form
 */
export async function recordSale(_prev, form) {
  await requireOwner();
  const leadId = Number(form.get('lead_id'));
  if (!Number.isInteger(leadId) || leadId < 1) return { error: 'No lead picked.' };
  const amount = paidAmount(form.get('amount'));
  if (!amount) return { error: 'Type the amount they paid, like 40.25.' };
  const how = String(form.get('how') || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  if (!how) return { error: 'Say how they paid, like "Stripe payment link".' };
  const [lead] = await sql`select id, business, phone, email, trade, city from leads where id = ${leadId}`;
  if (!lead) return { error: 'That lead was deleted.' };
  const [twice] = await sql`select id from orders where status = 'paid' and data->>'leadId' = ${String(leadId)} and data->'paidOutside'->>'amount' = ${amount}
                            and created_at > now() - interval '1 day'`;
  if (twice) return { error: `A sale of $${amount} was already recorded for this lead today.` };
  const at = new Date();
  const id = `${at.toISOString().slice(0, 10).replace(/-/g, '')}-${randomBytes(16).toString('hex')}`;
  const data = saleOrder(lead, { amount, how, pack: String(form.get('package') || ''), by: await who(), at: at.toISOString() });
  await sql.begin(async (/** @type {any} */ tx) => {
    await tx`insert into orders (id, status, data, flyer_status, flyer_made_at, sent_at, flyer_notes)
             values (${id}, 'paid', ${tx.json(data)}, 'done', now(), now(),
                     ${`Paid outside the app (${how}). The flyer was delivered by hand, so none was made here.`})`;
    await tx`update leads set status = 'sold', next_follow_up = null, updated_at = now() where id = ${leadId} and status <> 'do_not_call'`;
    await tx`insert into activities (lead_id, outcome, notes, by) values (${leadId}, 'note', ${`Sale recorded: $${amount}, paid outside the app (${how}).`}, ${data.paidOutside.by})`;
  });
  console.log(`Sale recorded outside the app by ${data.paidOutside.by}: ${lead.business || leadId}, $${amount}`);
  after(sweepQuietly); // every buyer goes to the contract app (lib/contracts.js)
  revalidatePath('/', 'layout');
  return { ok: `Recorded: $${amount}. It now counts as a sale.` };
}
