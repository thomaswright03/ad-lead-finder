import { NextResponse } from 'next/server';
import { session } from '@/lib/auth';
import { progress, send } from '@/lib/aiChat';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
/** @param {string} error @param {number} status @param {Record<string, unknown>} [more] */
const no = (error, status, more = {}) => NextResponse.json({ error, ...more }, { status, headers: { 'Cache-Control': 'private, no-store' } });

// The flyer chat (owner only). POST { message, chat } saves the message and starts the reply; returns
// { chat, ref }. GET ?ref= returns { status, content, files } for that reply: one small row.
/** @param {Request} req */
export async function POST(req) {
  const s = await session();
  if (s?.role !== 'owner') return no('Only the owner can use the flyer chat.', 403);
  const body = await req.json().catch(() => null);
  try {
    const r = await send(s.name, body?.message, Number(body?.chat) || 0);
    if (r.error) return no(r.error, r.status, r.chat ? { chat: r.chat } : {});
    return NextResponse.json({ chat: r.chat, ref: r.ref }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (e) {
    console.error('Flyer chat could not start:', e.message);
    return no('The message could not be saved. Try again in a moment.', 500);
  }
}

/** @param {Request} req */
export async function GET(req) {
  const s = await session();
  if (s?.role !== 'owner') return no('Only the owner can use the flyer chat.', 403);
  const ref = new URL(req.url).searchParams.get('ref');
  if (!ref) return no('No reply asked for.', 400);
  return NextResponse.json(await progress(ref), { headers: { 'Cache-Control': 'private, no-store' } });
}
