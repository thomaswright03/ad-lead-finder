import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { UPLOADS } from '@/lib/store';

const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.heic': 'image/heic' };

export async function GET(_req, { params }) {
  if (process.env.NODE_ENV === 'production' && !process.env.SHOW_ORDERS) return new Response('Not found', { status: 404 });
  const { id, name } = await params;
  if (!/^[0-9a-f-]+$/i.test(id) || !/^(photos-)?\d+\.[a-z0-9]+$/.test(name)) return new Response('Not found', { status: 404 });
  const file = name.startsWith('photos-') ? path.join(UPLOADS, id, 'photos', name.slice(7)) : path.join(UPLOADS, id, name);
  try {
    const body = await readFile(file);
    return new Response(body, { headers: { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' } });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}
