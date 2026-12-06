// Orders are saved as JSON files with their uploads under site/data/ (git-ignored).
// Good for running on localhost; swap for a database before going live on Vercel.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export const DATA_DIR = process.env.ORDERS_DIR || path.join(process.cwd(), 'data');
const ORDERS = path.join(DATA_DIR, 'orders');
export const UPLOADS = path.join(DATA_DIR, 'uploads');

export function newId() {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `${d}-${crypto.randomBytes(3).toString('hex')}`;
}

export async function saveFiles(id, files) {
  const dir = path.join(UPLOADS, id);
  await mkdir(dir, { recursive: true });
  const names = [];
  for (const [i, f] of files.entries()) {
    const ext = (path.extname(f.name || '') || '.png').toLowerCase().replace(/[^.a-z0-9]/g, '');
    const name = `${i + 1}${ext}`;
    await writeFile(path.join(dir, name), Buffer.from(await f.arrayBuffer()));
    names.push(name);
  }
  return names;
}

export async function saveOrder(order) {
  await mkdir(ORDERS, { recursive: true });
  await writeFile(path.join(ORDERS, `${order.id}.json`), JSON.stringify(order, null, 2));
}

export async function getOrder(id) {
  if (!/^[0-9a-f-]+$/i.test(id || '')) return null;
  try {
    return JSON.parse(await readFile(path.join(ORDERS, `${id}.json`), 'utf8'));
  } catch {
    return null;
  }
}

export async function listOrders() {
  let files = [];
  try { files = await readdir(ORDERS); } catch { return []; }
  const all = await Promise.all(files.filter((f) => f.endsWith('.json')).map((f) => getOrder(f.slice(0, -5))));
  return all.filter(Boolean).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
