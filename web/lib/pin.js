import { createHash, timingSafeEqual } from 'node:crypto';
import { sql } from './db';
import { ensureSchema } from './schema';

// The owner's PIN, for actions only the owner may take (clearing a conversation).
// Setting (a real environment variable, never in code): PIN, four to eight digits (six or more is
// better: a longer PIN takes far longer to guess). Five wrong tries in a row lock every PIN action
// for 15 minutes, and the owner is emailed when that happens (security check round 4, issue 15).
const MAX_WRONG = 5;
const LOCK_MINUTES = 15;

export const pinSet = () => /^\d{4,8}$/.test(String(process.env.PIN || '').trim());

const digest = (s) => createHash('sha256').update(`pin:${s}`).digest();

/** Returns { ok: true } or { error: 'why not' }. Counts wrong tries in the database. @param {unknown} typed */
export async function checkPin(typed) {
  const res = await tryPin(typed);
  if ('locked' in res && res.locked) {
    const { mailOwner } = await import('./mail');
    await mailOwner({
      subject: 'Calling app: the PIN was locked after 5 wrong tries',
      text:
        `Someone signed in to the calling app typed a wrong PIN ${MAX_WRONG} times, so every PIN action is locked for ${LOCK_MINUTES} minutes.\n\n` +
        `If that was you, nothing needs doing. If not, someone signed in is guessing it: press "Sign out everywhere" on Settings and change the PIN in Vercel.\n`,
    }).catch((/** @type {any} */ e) => console.error('PIN lock email not sent:', e?.message || e));
  }
  return 'ok' in res ? { ok: true } : { error: res.error };
}

/** @param {unknown} typed @returns {Promise<{ ok: true } | { error: string, locked?: boolean }>} */
async function tryPin(typed) {
  if (!pinSet()) return { error: 'No PIN is set yet. Add a PIN setting (4 to 8 digits) to this app in Vercel, then redeploy.' };
  await ensureSchema();
  // One PIN try at a time across every server: the lock below is held until the count is saved, so
  // guesses sent at the same instant are checked one after another and the fifth wrong one locks
  // (security check round 2, issue 3: 40 simultaneous guesses used to all be checked).
  return sql.begin(async (/** @type {any} */ tx) => {
    await tx`select pg_advisory_xact_lock(72024002)`;
    const [row] = await tx`select value from bot_settings where key = 'pin_wrong'`;
    const state = (() => {
      try {
        return JSON.parse(row?.value || '{}');
      } catch {
        return {};
      }
    })();
    const now = Date.now();
    if (state.until && now < state.until) {
      return { error: `Too many wrong PINs. Try again in ${Math.ceil((state.until - now) / 60000)} minutes.` };
    }
    const save = (v) => tx`insert into bot_settings (key, value) values ('pin_wrong', ${JSON.stringify(v)})
                           on conflict (key) do update set value = excluded.value`;
    if (timingSafeEqual(digest(String(typed || '').trim()), digest(String(process.env.PIN).trim()))) {
      if (row) await save({});
      return { ok: true };
    }
    const wrong = (state.until ? 0 : state.wrong || 0) + 1;
    if (wrong >= MAX_WRONG) {
      await save({ until: now + LOCK_MINUTES * 60000 });
      return { error: `Wrong PIN. That was ${MAX_WRONG} wrong tries, so this is locked for ${LOCK_MINUTES} minutes.`, locked: true };
    }
    await save({ wrong });
    return { error: `Wrong PIN. ${MAX_WRONG - wrong} ${MAX_WRONG - wrong === 1 ? 'try' : 'tries'} left.` };
  });
}
