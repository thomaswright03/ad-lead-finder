import { NextResponse } from 'next/server';
import { session } from '@/lib/auth';
import { twilioUsage } from '@/lib/twilioUsage';

export const dynamic = 'force-dynamic';

// Settings > Usage > Twilio (owner only): asked once when the card is opened, never on a timer.
// ?fresh=1 skips the 5-minute memory (the card's Refresh button).
/** @param {Request} req */
export async function GET(req) {
  const s = await session();
  if (s?.role !== 'owner') return NextResponse.json({ error: 'Only the owner can see this.' }, { status: 403, headers: { 'Cache-Control': 'private, no-store' } });
  const fresh = new URL(req.url).searchParams.get('fresh') === '1';
  return NextResponse.json(await twilioUsage({ fresh }), { headers: { 'Cache-Control': 'private, no-store' } });
}
