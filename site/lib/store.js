// Orders and their uploads. With DATABASE_URL set they live in the Neon database (needed online,
// where files don't stick around); without it they are JSON files under site/data for local use.
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { dbOn, sql, tables } from './db';
import { sniffType } from './orderCheck';

const DATA_DIR = process.env.ORDERS_DIR || path.join(process.cwd(), 'data');
const ORDERS = path.join(DATA_DIR, 'orders');
const UPLOADS = path.join(DATA_DIR, 'uploads');
const FLYERS = path.join(DATA_DIR, 'flyers');
const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp', 'image/heic': '.heic', 'image/avif': '.avif' };
const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.heic': 'image/heic', '.avif': 'image/avif' };
const okId = (id) => /^[0-9a-f-]+$/i.test(id || '');
const dirFor = (id, kind) => (kind === 'photo' ? path.join(UPLOADS, id, 'photos') : path.join(UPLOADS, id));

export function newId() {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  // Long and random on purpose: the id in a thank-you or pay link is the only key to that order.
  return `${d}-${crypto.randomBytes(16).toString('hex')}`;
}

/** Save an order's uploads. kind is 'ad' or 'photo'. Call after saveOrder. Returns the file names. */
export async function saveFiles(id, kind, files) {
  // Only real pictures are ever stored, and the stored type comes from the bytes, never from the browser.
  const checked = [];
  for (const f of files) {
    const data = Buffer.from(await f.arrayBuffer());
    const type = sniffType(data.subarray(0, 16));
    if (!type) throw new Error(`"${f.name}" is not a picture`);
    checked.push({ type, data });
  }
  const names = [];
  if (!dbOn()) await mkdir(dirFor(id, kind), { recursive: true });
  for (const [i, { type, data }] of checked.entries()) {
    const ext = EXT[type];
    const name = `${i + 1}${ext}`;
    if (dbOn()) {
      await sql`insert into order_files (order_id, kind, name, media_type, data)
                values (${id}, ${kind}, ${name}, ${type}, ${data})
                on conflict (order_id, kind, name) do update set data = excluded.data, media_type = excluded.media_type`;
    } else {
      await writeFile(path.join(/* turbopackIgnore: true */ dirFor(id, kind), name), data);
    }
    names.push(name);
  }
  return names;
}

/** Remove an order's uploads of one kind ('ad' or 'photo'), before saving new ones in their place. */
export async function clearFiles(id, kind) {
  if (!okId(id) || !['ad', 'photo'].includes(kind)) return;
  if (dbOn()) await sql`delete from order_files where order_id = ${id} and kind = ${kind}`;
  else if (kind === 'photo') await rm(dirFor(id, kind), { recursive: true, force: true });
}

/**
 * Delete website orders that were never paid, with their pictures, after 7 days. Orders made on a call
 * or by text (they carry a "source") are kept: their pay link may be used later.
 */
export async function purgeStaleUnpaid(days = 7) {
  if (!dbOn()) return 0;
  await tables();
  const gone = await sql`delete from orders where status = 'unpaid' and coalesce(data->>'source', '') = ''
                         and created_at < now() - make_interval(days => ${days}) returning id`;
  return gone.length;
}

/** Bytes of pictures held for orders that are not paid yet. Capped so nobody can fill the database with them. */
export const UNPAID_BYTES_MAX = 50 * 1024 * 1024;
export async function unpaidBytes() {
  if (!dbOn()) return 0;
  await tables();
  const [r] = await sql`select coalesce(sum(length(f.data)), 0)::bigint as bytes from order_files f
                        join orders o on o.id = f.order_id where o.status = 'unpaid'`;
  return Number(r.bytes);
}

/**
 * Forget a flyer that was not finished ("needs a photo" or "failed"), or a finished one the fact
 * check held and nobody sent, so the flyer maker takes the order again on its next run. A finished
 * flyer that passed, or was sent, is never touched.
 */
export async function resetFlyer(id) {
  if (!okId(id)) return;
  if (dbOn())
    await sql`update orders set flyer_status = null, flyer_notes = null, flyer_claimed_at = null, flyer_attempts = 0 where id = ${id}
    and (flyer_status is distinct from 'done' or (coalesce(flyer_check, '') <> '' and sent_at is null))`;
  else await rm(path.join(FLYERS, id), { recursive: true, force: true });
}

export async function getFile(id, kind, name) {
  if (!okId(id) || !/^\d+\.[a-z0-9]+$/.test(name || '') || !['ad', 'photo'].includes(kind)) return null;
  if (dbOn()) {
    await tables();
    const [f] = await sql`select media_type, data from order_files where order_id = ${id} and kind = ${kind} and name = ${name}`;
    return f ? { type: f.media_type, body: f.data } : null;
  }
  try {
    return { type: TYPES[path.extname(name)] || 'application/octet-stream', body: await readFile(path.join(dirFor(id, kind), name)) };
  } catch {
    return null;
  }
}

// What marks an order paid. A write from a copy of the order read before it was paid must never
// undo these (the Stripe webhook can mark it paid while the pay link is still working on its copy).
const PAID_KEYS = ['status', 'paidAt', 'paidBy', 'paidSession'];

/**
 * Save an order. A paid order is never turned back into unpaid: when the stored order is already
 * paid, its status and payment details are kept whatever the saved copy says.
 * @param {Record<string, any>} order
 */
export async function saveOrder({ flyer, number, ...order }) {
  // the number lives in its own column
  if (dbOn()) {
    await tables();
    // Update first, insert only when the order is new: an insert that ends as an update still draws
    // the next customer number, so every second save used to skip one (WAS-1001, WAS-1003...).
    const update = () => sql`update orders set
                status = case when orders.status = 'paid' then 'paid' else ${order.status} end,
                data = case when orders.status = 'paid'
                  then ${sql.json(order)}::jsonb || jsonb_strip_nulls(jsonb_build_object('status', 'paid', 'paidAt', orders.data->'paidAt', 'paidBy', orders.data->'paidBy', 'paidSession', orders.data->'paidSession'))
                  else ${sql.json(order)}::jsonb end
              where id = ${order.id} returning id`;
    if ((await update()).length) return;
    const added = await sql`insert into orders (id, created_at, status, data)
              values (${order.id}, ${order.createdAt}, ${order.status}, ${sql.json(order)})
              on conflict (id) do nothing returning id`;
    if (!added.length) await update(); // saved by another request in the same moment
    return;
  }
  await mkdir(ORDERS, { recursive: true });
  const file = path.join(ORDERS, `${order.id}.json`);
  const before = await readFile(file, 'utf8').then(JSON.parse, () => null);
  const kept = before?.status === 'paid' ? Object.fromEntries(PAID_KEYS.filter((k) => before[k] != null).map((k) => [k, before[k]])) : {};
  await writeFile(file, JSON.stringify({ ...order, ...kept }, null, 2));
}

const fromRow = (r) => ({
  ...r.data,
  status: r.status,
  number: r.number != null ? Number(r.number) : undefined,
  flyer: r.flyer_status
    ? {
        status: r.flyer_status,
        caption: r.flyer_caption || '',
        notes: r.flyer_notes || '',
        madeAt: r.flyer_made_at,
        hasVideo: Boolean(r.has_video),
        // What the fact check found ('' = matches the order, null = not checked). Problems hold the flyer.
        check: r.flyer_check ?? null,
        // Versions 2 and 3 of a 3-pack: [{ n, caption, hasVideo }]. Empty for a single flyer.
        more: r.flyer_status === 'done' ? r.more || [] : [],
      }
    : null,
  sentAt: r.sent_at,
});

async function fileFlyer(id) {
  try {
    const dir = path.join(FLYERS, id);
    const s = JSON.parse(await readFile(path.join(dir, 'status.json'), 'utf8'));
    const read = (n) => readFile(path.join(dir, n), 'utf8').catch(() => '');
    const hasVideo = await readFile(path.join(dir, 'flyer.mp4')).then(
      () => true,
      () => false,
    );
    const more = [];
    for (const n of [2, 3]) {
      if (
        s.status !== 'done' ||
        !(await readFile(path.join(dir, `flyer-${n}.png`)).then(
          () => true,
          () => false,
        ))
      )
        break;
      more.push({
        n,
        caption: await read(`caption-${n}.txt`),
        hasVideo: await readFile(path.join(dir, `flyer-${n}.mp4`)).then(
          () => true,
          () => false,
        ),
      });
    }
    return { status: s.status, madeAt: s.madeAt, caption: await read('caption.txt'), notes: await read('notes.md'), hasVideo, more, check: s.check ?? null };
  } catch {
    return null;
  }
}

export async function getOrder(id) {
  if (!okId(id)) return null;
  if (dbOn()) {
    await tables();
    const [r] = await sql`select id, number, status, data, flyer_status, flyer_caption, flyer_notes, flyer_check, flyer_made_at, sent_at, flyer_video is not null as has_video,
                           (select coalesce(json_agg(json_build_object('n', f.n, 'caption', f.caption, 'hasVideo', f.video is not null) order by f.n), '[]'::json) from order_flyers f where f.order_id = orders.id) as more
                    from orders where id = ${id}`;
    return r ? fromRow(r) : null;
  }
  try {
    const o = JSON.parse(await readFile(path.join(ORDERS, `${id}.json`), 'utf8'));
    return { ...o, flyer: await fileFlyer(id) };
  } catch {
    return null;
  }
}

export async function listOrders() {
  if (dbOn()) {
    await tables();
    const rows = await sql`select id, number, status, data, flyer_status, flyer_caption, flyer_notes, flyer_check, flyer_made_at, sent_at, flyer_video is not null as has_video,
                           (select coalesce(json_agg(json_build_object('n', f.n, 'caption', f.caption, 'hasVideo', f.video is not null) order by f.n), '[]'::json) from order_flyers f where f.order_id = orders.id) as more
                           from orders order by created_at desc limit 200`;
    return rows.map(fromRow);
  }
  let files = [];
  try {
    files = await readdir(ORDERS);
  } catch {
    return [];
  }
  const all = await Promise.all(files.filter((f) => f.endsWith('.json')).map((f) => getOrder(f.slice(0, -5))));
  return all.filter(Boolean).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The finished flyer as a picture, or null. */
export async function getFlyerPng(id, n = 1) {
  if (!okId(id) || ![1, 2, 3].includes(n)) return null;
  if (dbOn()) {
    await tables();
    if (n > 1) {
      const [x] = await sql`select f.png from order_flyers f join orders o on o.id = f.order_id where f.order_id = ${id} and f.n = ${n} and o.flyer_status = 'done'`;
      return x?.png || null;
    }
    const [r] = await sql`select flyer_png from orders where id = ${id} and flyer_status = 'done'`;
    return r?.flyer_png || null;
  }
  return readFile(path.join(FLYERS, id, n > 1 ? `flyer-${n}.png` : 'flyer.png')).catch(() => null);
}

/** The animated version (MP4), or null. */
export async function getFlyerVideo(id, n = 1) {
  if (!okId(id) || ![1, 2, 3].includes(n)) return null;
  if (dbOn()) {
    await tables();
    if (n > 1) {
      const [x] = await sql`select f.video from order_flyers f join orders o on o.id = f.order_id where f.order_id = ${id} and f.n = ${n} and o.flyer_status = 'done'`;
      return x?.video || null;
    }
    const [r] = await sql`select flyer_video from orders where id = ${id} and flyer_status = 'done'`;
    return r?.flyer_video || null;
  }
  return readFile(path.join(FLYERS, id, n > 1 ? `flyer-${n}.mp4` : 'flyer.mp4')).catch(() => null);
}

/**
 * Marks an order paid, once. With the database a single conditional update decides: when the
 * Stripe webhook and the customer's return to the thanks page arrive together, exactly one of them
 * gets the paid order back and goes on to start the flyer and send the emails; the other gets null.
 */
export async function claimPaid(order, paidBy, at = new Date().toISOString()) {
  const paid = { ...order, status: 'paid', paidAt: at, paidBy };
  delete paid.flyer;
  delete paid.sentAt;
  if (dbOn()) {
    await tables();
    const { number, ...stored } = paid; // the number lives in its own column
    const won = await sql`update orders set status = 'paid', data = ${sql.json(stored)}
                          where id = ${order.id} and status <> 'paid' returning id`;
    return won.length ? paid : null;
  }
  const now = await getOrder(order.id);
  if (!now || now.status === 'paid') return null;
  await saveOrder(paid);
  return paid;
}

/** Claims the one "your flyer will take a little longer" email an order may get. True once. */
export async function claimDelayMail(id) {
  if (!okId(id)) return false;
  if (dbOn()) {
    await tables();
    const won = await sql`update orders set data = data || ${sql.json({ delayMailedAt: new Date().toISOString() })}
                          where id = ${id} and data->>'delayMailedAt' is null returning id`;
    return won.length > 0;
  }
  const o = await getOrder(id);
  if (!o || o.delayMailedAt) return false;
  const { flyer, sentAt, ...rest } = o;
  await saveOrder({ ...rest, delayMailedAt: new Date().toISOString() });
  return true;
}

/**
 * Claims the email about one flyer result (`made` is when that flyer was made), once. Two calls
 * at the same moment: exactly one gets true.
 */
export async function claimFlyerAlert(id, made) {
  if (!okId(id) || !made) return false;
  if (dbOn()) {
    await tables();
    const won = await sql`update orders set data = data || ${sql.json({ flyerAlert: made })}
                          where id = ${id} and coalesce(data->>'flyerAlert', '') <> ${made} returning id`;
    return won.length > 0;
  }
  const o = await getOrder(id);
  if (!o || o.flyerAlert === made) return false;
  const { flyer, sentAt, ...rest } = o;
  await saveOrder({ ...rest, flyerAlert: made });
  return true;
}

export async function markSent(id) {
  if (dbOn()) await sql`update orders set sent_at = now() where id = ${id}`;
  else {
    const o = JSON.parse(await readFile(path.join(ORDERS, `${id}.json`), 'utf8'));
    o.sentAt = new Date().toISOString();
    await writeFile(path.join(ORDERS, `${id}.json`), JSON.stringify(o, null, 2));
  }
}
