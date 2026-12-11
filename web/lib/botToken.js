import { createHash, timingSafeEqual } from 'node:crypto';
import { sql } from './db';

// The scheduled jobs prove a request is theirs with a one-time token they wrote into the database
// a moment ago (leadfinder/textbot.py tell_app). The database keeps only the token's SHA-256, so
// reading the table gives nobody a token that works (security check round 4, issue 14). A token
// stored whole by a job still running the older code is accepted too, until that run ends.
/** @param {string} token */
export const tokenHash = (token) => createHash('sha256').update(`bot-token:${token}`).digest('hex');

/**
 * Uses up the token in the request's Authorization header. True when it was a fresh, unused one.
 * @param {Request} req
 */
export async function spendBotToken(req) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (token.length < 20 || token.length > 200) return false;
  // What the table holds (64 hex characters) is never itself accepted as a token.
  const whole = /^[0-9a-f]{64}$/.test(token) ? tokenHash(token) : token;
  const used = await sql`delete from bot_tokens
    where token in (${tokenHash(token)}, ${whole}) and created_at > now() - interval '10 minutes' returning token`;
  return used.length > 0;
}

/** Compares two secrets without the time taken giving away how much of a guess was right. @param {unknown} a @param {unknown} b */
export function sameSecret(a, b) {
  const x = createHash('sha256')
    .update(String(a ?? ''))
    .digest();
  const y = createHash('sha256')
    .update(String(b ?? ''))
    .digest();
  return timingSafeEqual(x, y);
}
