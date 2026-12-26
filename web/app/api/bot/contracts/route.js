import { after } from 'next/server';
import { spendBotToken } from '@/lib/botToken';
import { sweepQuietly } from '@/lib/contracts';
import { ensureSchema } from '@/lib/schema';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// The order site calls this when an order is paid (site/lib/tellApp.js), with a one-time token it wrote
// into the database both apps share: the buyer goes to the contract app now. Answers at once, sends after.
/** @param {Request} req */
export async function POST(req) {
  await ensureSchema();
  if (!(await spendBotToken(req))) return new Response('No', { status: 401 });
  after(sweepQuietly);
  return new Response(null, { status: 202 });
}
