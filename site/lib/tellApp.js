// An order was just paid: asks the calling app to send the buyer to the contract app now
// (web/app/api/bot/contracts). Proves itself with a one-time token written into the database both apps
// share, as the scheduled jobs do. Never throws: the calling app also looks for unsent buyers after
// every scheduled job and once a day.
import { randomBytes } from 'node:crypto';
import { sql } from './db';
import { tokenHash } from './jobToken';
import { appUrl } from './urls';

/** @param {typeof fetch} [post] */
export async function tellContracts(post = fetch) {
  if (!sql) return false;
  try {
    const token = randomBytes(32).toString('base64url');
    await sql`insert into bot_tokens (token) values (${tokenHash(token)})`;
    const res = await post(`${appUrl()}/api/bot/contracts`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) });
    return res.ok;
  } catch (/** @type {any} */ e) {
    console.error('Calling app not told about the sale:', e.message);
    return false;
  }
}
