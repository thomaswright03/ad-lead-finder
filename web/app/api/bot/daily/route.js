import { spendBotToken } from '@/lib/botToken';
import { botTables } from '@/lib/bot';
import { runDaily } from '@/lib/daily';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// The bot's morning run calls this to build yesterday's report. Same one-time token as /api/bot/send.
/** @param {Request} req */
export async function POST(req) {
  await botTables();
  if (!(await spendBotToken(req))) return new Response('No', { status: 401 });
  return Response.json(await runDaily());
}
