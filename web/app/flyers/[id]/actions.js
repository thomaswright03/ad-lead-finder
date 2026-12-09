'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireAuth, requireOwner, who } from '@/lib/auth';
import { kickOn, startWorkflow } from '@/lib/bot';
import { sql } from '@/lib/db';
import { photoProblem, refused } from '@/lib/flyerPhoto';
import { checkPin } from '@/lib/pin';

/**
 * The owner adds a photo he found to a paid order stuck on "needs a photo": it replaces the order's
 * photos, the unfinished flyer is forgotten, and the flyer maker is started now. It uses the photo
 * as the background, and the finished flyer is emailed to the customer by itself.
 */
export async function addPhoto(_prev, form) {
  await requireAuth();
  const id = String(form.get('id') || '');
  const [order] = /^[\w-]{6,64}$/.test(id) ? await sql`select id, status, flyer_status from orders where id = ${id}` : [];
  const why = refused(order);
  if (why) return { error: why };
  const files = form.getAll('photos').filter((f) => f && typeof f === 'object' && f.size > 0);
  const bad = photoProblem(files);
  if (bad) return { error: bad };
  const names = [];
  await sql.begin(async (tx) => {
    await tx`delete from order_files where order_id = ${id} and kind = 'photo'`;
    for (const [i, f] of files.entries()) {
      const ext = (String(f.name).match(/\.[a-z0-9]+$/i)?.[0] || '.jpg').toLowerCase();
      const name = `${i + 1}${ext}`;
      await tx`insert into order_files (order_id, kind, name, media_type, data)
               values (${id}, 'photo', ${name}, ${f.type || 'image/jpeg'}, ${Buffer.from(await f.arrayBuffer())})`;
      names.push(name);
    }
    await tx`update orders set data = jsonb_set(data, '{photoFiles}', ${tx.json(names)}), flyer_status = null, flyer_notes = null
             where id = ${id} and flyer_status is distinct from 'done'`;
  });
  const started = await startWorkflow('daily-leads.yml', { orders: 'yes' }, 'flyer run');
  revalidatePath('/flyers');
  revalidatePath(`/flyers/${id}`);
  return {
    ok: started
      ? 'Started. The flyer is usually made within 10 to 15 minutes and is emailed to the customer by itself.'
      : kickOn()
        ? 'Saved, but the flyer run could not be started. It is made on the next daily run.'
        : 'Saved. The flyer is made on the next daily run.',
  };
}

/**
 * The owner deletes one order for good (a test order, say), after the PIN: its pictures and flyers
 * go with it. A share already paid out to someone is never wiped: that order is refused instead.
 */
export async function deleteOrder(_prev, form) {
  await requireOwner();
  const id = String(form.get('id') || '');
  if (!/^[\w-]{6,64}$/.test(id)) return { error: 'No order picked.' };
  const pin = await checkPin(form.get('pin'));
  if (!pin.ok) return { error: pin.error };
  const [paidOut] = await sql`select person from payouts where order_id = ${id} and paid_out_at is not null`;
  if (paidOut) return { error: `${paidOut.person} was already paid a share of this order, so it is kept. Use Remove on the Payouts page instead.` };
  const [order] = await sql.begin(async (tx) => {
    await tx`delete from payouts where order_id = ${id}`;
    return tx`delete from orders where id = ${id} returning data->>'business' as business`;
  });
  if (!order) return { error: 'That order was already deleted.' };
  console.log(`Order deleted by ${await who()}: ${order.business || id}`);
  revalidatePath('/', 'layout');
  redirect('/flyers');
}
