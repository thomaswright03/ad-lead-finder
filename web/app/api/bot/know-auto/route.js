import { spendBotToken } from '@/lib/botToken';
import { ensureSchema } from '@/lib/schema';
import { autoKnowStep } from '@/lib/autoKnow';

export const dynamic = 'force-dynamic';
export const maxDuration = 120; // up to 10 texts in one call

// Auto "I know them" (Thomas, 2026-12-12): one step of the bot's own "I know them" texts, called by the
// scheduled job in the public repo thomaswright03/ad-lead-search (leadfinder/autoknow.py) every 5 minutes
// from 3 PM to about 3:55 PM Phoenix time (since 2026-12-19). Proves itself with the scheduled jobs' one-time
// token. Answers in counts only, never a business name or number (that job's log is public).
/** @param {Request} req */
export async function POST(req) {
  await ensureSchema();
  if (!(await spendBotToken(req))) return new Response('No', { status: 401 });
  return Response.json(await autoKnowStep());
}
