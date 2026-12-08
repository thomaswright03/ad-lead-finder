// Orders and their uploads. With DATABASE_URL set they live in the Neon database (needed online,
// where files don't stick around); without it they are JSON files under site/data for local use.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { dbOn, sql, tables } from './db';

export const DATA_DIR = process.env.ORDERS_DIR || path.join(process.cwd(), 'data');
const ORDERS = path.join(DATA_DIR, 'orders');
const UPLOADS = path.join(DATA_DIR, 'uploads');
const FLYERS = path.join(DATA_DIR, 'flyers');
const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
const okId = (id) => /^[0-9a-f-]+$/i.test(id || '');
const dirFor = (id, kind) => (kind === 'photo' ? path.join(UPLOADS, id, 'photos') : path.join(UPLOADS, id));

export function newId() {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  // Long and random on purpose: the id in a thank-you or pay link is the only key to that order.
  return `${d}-${crypto.randomBytes(16).toString('hex')}`;
}

/** Save an order's uploads. kind is 'ad' or 'photo'. Call after saveOrder. Returns the file names. */
export async function saveFiles(id, kind, files) {
  const names = [];
  if (!dbOn()) await mkdir(dirFor(id, kind), { recursive: true });
  for (const [i, f] of files.entries()) {
    const ext = (path.extname(f.name || '') || '.jpg').toLowerCase().replace(/[^.a-z0-9]/g, '');
    const name = `${i + 1}${ext}`;
    const data = Buffer.from(await f.arrayBuffer());
    if (dbOn()) {
      await sql`insert into order_files (order_id, kind, name, media_type, data)
                values (${id}, ${kind}, ${name}, ${f.type || TYPES[ext] || 'image/jpeg'}, ${data})
                on conflict (order_id, kind, name) do update set data = excluded.data, media_type = excluded.media_type`;
    } else {
      await writeFile(path.join(dirFor(id, kind), name), data);
    }
    names.push(name);
  }
  return names;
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

export async function saveOrder({ flyer, ...order }) {
  if (dbOn()) {
    await tables();
    await sql`insert into orders (id, created_at, status, data)
              values (${order.id}, ${order.createdAt}, ${order.status}, ${sql.json(order)})
              on conflict (id) do update set status = excluded.status, data = excluded.data`;
    return;
  }
  await mkdir(ORDERS, { recursive: true });
  await writeFile(path.join(ORDERS, `${order.id}.json`), JSON.stringify(order, null, 2));
}

const fromRow = (r) => ({
  ...r.data, status: r.status,
  flyer: r.flyer_status ? { status: r.flyer_status, caption: r.flyer_caption || '', notes: r.flyer_notes || '', madeAt: r.flyer_made_at, hasVideo: Boolean(r.has_video) } : null,
  sentAt: r.sent_at,
});

async function fileFlyer(id) {
  try {
    const dir = path.join(FLYERS, id);
    const s = JSON.parse(await readFile(path.join(dir, 'status.json'), 'utf8'));
    const read = (n) => readFile(path.join(dir, n), 'utf8').catch(() => '');
    const hasVideo = await readFile(path.join(dir, 'flyer.mp4')).then(() => true, () => false);
    return { status: s.status, madeAt: s.madeAt, caption: await read('caption.txt'), notes: await read('notes.md'), hasVideo };
  } catch {
    return null;
  }
}

export async function getOrder(id) {
  if (!okId(id)) return null;
  if (dbOn()) {
    await tables();
    const [r] = await sql`select id, status, data, flyer_status, flyer_caption, flyer_notes, flyer_made_at, sent_at, flyer_video is not null as has_video from orders where id = ${id}`;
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
    const rows = await sql`select id, status, data, flyer_status, flyer_caption, flyer_notes, flyer_made_at, sent_at, flyer_video is not null as has_video
                           from orders order by created_at desc limit 200`;
    return rows.map(fromRow);
  }
  let files = [];
  try { files = await readdir(ORDERS); } catch { return []; }
  const all = await Promise.all(files.filter((f) => f.endsWith('.json')).map((f) => getOrder(f.slice(0, -5))));
  return all.filter(Boolean).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The finished flyer as a picture, or null. */
export async function getFlyerPng(id) {
  if (!okId(id)) return null;
  if (dbOn()) {
    await tables();
    const [r] = await sql`select flyer_png from orders where id = ${id} and flyer_status = 'done'`;
    return r?.flyer_png || null;
  }
  return readFile(path.join(FLYERS, id, 'flyer.png')).catch(() => null);
}

/** The animated version (MP4), or null. */
export async function getFlyerVideo(id) {
  if (!okId(id)) return null;
  if (dbOn()) {
    await tables();
    const [r] = await sql`select flyer_video from orders where id = ${id} and flyer_status = 'done'`;
    return r?.flyer_video || null;
  }
  return readFile(path.join(FLYERS, id, 'flyer.mp4')).catch(() => null);
}

export async function markSent(id) {
  if (dbOn()) await sql`update orders set sent_at = now() where id = ${id}`;
  else {
    const o = JSON.parse(await readFile(path.join(ORDERS, `${id}.json`), 'utf8'));
    o.sentAt = new Date().toISOString();
    await writeFile(path.join(ORDERS, `${id}.json`), JSON.stringify(o, null, 2));
  }
}
