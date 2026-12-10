import { createHash, timingSafeEqual } from 'node:crypto';
import { sql } from './db';
import { ensureSchema } from './schema';

// The owner's PIN, for actions only the owner may take (clearing a conversation).
// Setting (a real environment variable, never in code): PIN, four digits.
// Five wrong tries in a row lock every PIN action for 15 minutes, so it can't be guessed.
const MAX_WRONG = 5;
const LOCK_MINUTES = 15;

export const pinSet = () => /^\d{4}$/.test(String(process.env.PIN || '').trim());

const digest = (s) => createHash('sha256').update(`pin:${s}`).digest();

/** Returns { ok: true } or { error: 'why not' }. Counts wrong tries in the database. */
export async function checkPin(typed) {
  if (!pinSet()) return { error: 'No PIN is set yet. Add a 4-digit PIN setting to this app in Vercel, then redeploy.' };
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
      return { error: `Wrong PIN. That was ${MAX_WRONG} wrong tries, so this is locked for ${LOCK_MINUTES} minutes.` };
    }
    await save({ wrong });
    return { error: `Wrong PIN. ${MAX_WRONG - wrong} ${MAX_WRONG - wrong === 1 ? 'try' : 'tries'} left.` };
  });
}
