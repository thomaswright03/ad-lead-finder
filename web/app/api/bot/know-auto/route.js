import { spendBotToken } from '@/lib/botToken';
import { ensureSchema } from '@/lib/schema';
import { autoKnowStep } from '@/lib/autoKnow';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Auto "I know them" (Thomas, 2026-12-12): one step of the bot's own "I know them" texts, called by the
// scheduled job in the public repo thomaswright03/ad-lead-search (leadfinder/autoknow.py) every five
// minutes and in the last three minutes of each hour. Proves itself with the scheduled jobs' one-time
// token. Answers in counts only, never a business name or number (that job's log is public).
/** @param {Request} req */
export async function POST(req) {
  await ensureSchema();
  if (!(await spendBotToken(req))) return new Response('No', { status: 401 });
  return Response.json(await autoKnowStep());
}
