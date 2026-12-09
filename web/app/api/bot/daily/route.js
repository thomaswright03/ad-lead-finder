import { sql } from '@/lib/db';
import { botTables } from '@/lib/bot';
import { runDaily } from '@/lib/daily';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// The bot's morning run calls this to build yesterday's report. Same one-time token as /api/bot/send.
/** @param {Request} req */
export async function POST(req) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (token.length < 20) return new Response('No', { status: 401 });
  await botTables();
  const used = await sql`delete from bot_tokens
    where token = ${token} and created_at > now() - interval '10 minutes' returning token`;
  if (!used.length) return new Response('No', { status: 401 });
  return Response.json(await runDaily());
}
