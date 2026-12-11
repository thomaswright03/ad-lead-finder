import { sql } from './db';
import { ensureSchema } from './schema';
import { DEFAULT_CAP, readCap } from './firstCapRules.js';

export { DEFAULT_CAP, MAX_CAP, readCap } from './firstCapRules.js';

// A ceiling on first texts a day (Thomas, 2026-12-11): every text that is a business's first from
// this number (the bot's "Is this ...?", the older "reply YES" and "I know them"), counted per Phoenix
// day. Many first texts from one number in a day is what phone companies filter. Answers and later
// texts never count. Your own test phones neither count nor wait. Settings > Text scripts changes it.
export const CAP_KEY = 'first_text_cap';
export async function firstTextCap() {
  await ensureSchema();
  const [row] = await sql`select value from bot_settings where key = ${CAP_KEY}`;
  return readCap(row?.value);
}

/** Empty, invalid or 100 goes back to 100. @param {unknown} value */
export async function saveFirstTextCap(value) {
  await ensureSchema();
  const n = readCap(value);
  if (n === DEFAULT_CAP) await sql`delete from bot_settings where key = ${CAP_KEY}`;
  else await sql`insert into bot_settings (key, value) values (${CAP_KEY}, ${String(n)}) on conflict (key) do update set value = excluded.value`;
}

/** First texts sent so far today (Phoenix day), test phones left out. @param {(string | null)[]} tests */
export async function firstTextsToday(tests = []) {
  const [row] = await sql`select count(*)::int as n from text_consents
    where asked_at >= (date_trunc('day', now() at time zone 'America/Phoenix') at time zone 'America/Phoenix')
      and not (phone = any(${tests.filter(Boolean)}))`;
  return row?.n || 0;
}

/** @param {number} cap */
export const capWords = (cap) => `Not sent yet: the limit of ${cap} first texts a day is reached (Settings > Text scripts). It can go tomorrow.`;
