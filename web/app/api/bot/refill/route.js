import { spendBotToken } from '@/lib/botToken';
import { ensureSchema } from '@/lib/schema';
import { refillCheck } from '@/lib/refill';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// The lead search's refill check (leadfinder/refill.py, every 20 minutes from the public repo
// thomaswright03/ad-lead-search): looks up the line type of new leads, then says how many untouched,
// textable leads are ready (lib/refill.js). Proves itself with the scheduled jobs' one-time token.
/** @param {Request} req */
export async function POST(req) {
  await ensureSchema();
  if (!(await spendBotToken(req))) return new Response('No', { status: 401 });
  return Response.json(await refillCheck());
}
