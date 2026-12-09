'use server';
import { revalidatePath } from 'next/cache';
import { requireAuth } from '@/lib/auth';
import { kickOn, startWorkflow } from '@/lib/bot';
import { sql } from '@/lib/db';
import { photoProblem, refused } from '@/lib/flyerPhoto';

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
      : kickOn() ? 'Saved, but the flyer run could not be started. It is made on the next daily run.' : 'Saved. The flyer is made on the next daily run.',
  };
}
