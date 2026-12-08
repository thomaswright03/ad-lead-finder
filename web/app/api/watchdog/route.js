import { sql } from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { watch } from '@/lib/watchdog';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// POST: every scheduled run calls this at its end (leadfinder/runs.py), with the same one-time
// token as /api/bot/send. GET: Vercel's daily cron (vercel.json), with CRON_SECRET when it is set.
// Either way it only emails the owner about failed, short or missed runs (lib/watchdog.js).
export async function POST(req) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (token.length < 20) return new Response('No', { status: 401 });
  await ensureSchema();
  const used = await sql`delete from bot_tokens where token = ${token} and created_at > now() - interval '10 minutes' returning token`;
  if (!used.length) return new Response('No', { status: 401 });
  return Response.json(await watch());
}

export async function GET(req) {
  const secret = process.env.CRON_SECRET;
  const ok = secret ? req.headers.get('authorization') === `Bearer ${secret}` : /vercel-cron/i.test(req.headers.get('user-agent') || '');
  if (!ok) return new Response('No', { status: 401 });
  return Response.json(await watch());
}
