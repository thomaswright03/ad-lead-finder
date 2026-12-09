import { sql } from '@/lib/db';
import { botTables, sendQueued } from '@/lib/bot';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// The bot run calls this when it has queued texts. It proves itself with a one-time token it
// wrote into the database a moment ago, so there is no extra password to set up or leak.
/** @param {Request} req */
export async function POST(req) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (token.length < 20) return new Response('No', { status: 401 });
  await botTables();
  const used = await sql`delete from bot_tokens
    where token = ${token} and created_at > now() - interval '10 minutes' returning token`;
  if (!used.length) return new Response('No', { status: 401 });
  return Response.json(await sendQueued());
}
