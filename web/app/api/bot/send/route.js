import { sql } from '@/lib/db';
import { botMode, botTables, sendQueued } from '@/lib/bot';
import { sendQueuedEmails } from '@/lib/emails';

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
  const texts = await sendQueued();
  // The bot's email answers go out too, only while it is On (lib/emails.js checks the Pause switch).
  const emails = (await botMode()) === 'on' ? await sendQueuedEmails() : { sent: 0 };
  return Response.json({ ...texts, emails });
}
