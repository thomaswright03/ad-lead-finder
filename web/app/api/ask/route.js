import { NextResponse } from 'next/server';
import { session } from '@/lib/auth';
import { answerFor, ask, cleanTurns } from '@/lib/ask';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
/** @param {string} error @param {number} status */
const no = (error, status) => NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'private, no-store' } });

// Ask AI (owner only: it reads every conversation). POST { messages } starts a question and returns
// { ref }; GET ?ref= returns { status, answer } until the answer is in.
/** @param {Request} req */
export async function POST(req) {
  const s = await session();
  if (s?.role !== 'owner') return no('Only the owner can ask.', 403);
  const turns = cleanTurns((await req.json().catch(() => null))?.messages);
  if (!turns) return no('No question.', 400);
  try {
    const r = await ask(turns, s.name);
    if (r.error) return no(r.error, r.status);
    return NextResponse.json({ ref: r.ref }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (e) {
    console.error('Ask AI could not start:', e.message);
    return no('The question could not be saved. Try again in a moment.', 500);
  }
}

/** @param {Request} req */
export async function GET(req) {
  const s = await session();
  if (s?.role !== 'owner') return no('Only the owner can ask.', 403);
  const ref = new URL(req.url).searchParams.get('ref');
  if (!ref) return no('No question.', 400);
  return NextResponse.json(await answerFor(ref), { headers: { 'Cache-Control': 'private, no-store' } });
}
