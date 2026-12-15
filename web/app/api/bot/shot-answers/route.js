import { spendBotToken } from '@/lib/botToken';
import { ensureSchema } from '@/lib/schema';
import { sendShotAnswers } from '@/lib/adShots';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// The screenshot reader (leadfinder/shots.py) calls this after each batch: it texts each screenshot's
// NEW / DUPLICATE answer to the phone it came from (lib/adShots.js). Proves itself with the scheduled
// jobs' one-time token, like /api/bot/send.
/** @param {Request} req */
export async function POST(req) {
  await ensureSchema();
  if (!(await spendBotToken(req))) return new Response('No', { status: 401 });
  return Response.json(await sendShotAnswers());
}
