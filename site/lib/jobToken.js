import { createHash } from 'node:crypto';
import { dbOn, sql, tables } from './db';

// The flyer job proves a request is its own with a one-time token it wrote into the database a
// moment ago (leadfinder/orders.py job_token). The database keeps only the token's SHA-256, so
// reading the table gives nobody a token that works. The calling app has the same rule
// (web/lib/botToken.js); both apps share the bot_tokens table.
/** @param {string} token */
export const tokenHash = (token) => createHash('sha256').update(`bot-token:${token}`).digest('hex');

/**
 * Uses up the token in the request's Authorization header. True when it was a fresh, unused one.
 * @param {Request} req
 */
export async function spendJobToken(req) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!dbOn() || token.length < 20 || token.length > 200) return false;
  await tables();
  const used = await sql`delete from bot_tokens where token = ${tokenHash(token)} and created_at > now() - interval '10 minutes' returning token`;
  return used.length > 0;
}
