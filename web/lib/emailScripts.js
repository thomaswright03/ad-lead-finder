import { sql } from './db';
import { ensureSchema } from './schema';
import { mergeNudges, mergeTemplates } from './emailWords.js';

// The email scripts as the owner last saved them (Settings > Email scripts), kept in the shared
// key/value table under 'email_templates' as JSON: { after_call: { subject, text }, check_in: {...} }.
// Only the owner can change them; everyone else sends them as they are.
const KEY = 'email_templates';

export async function emailTemplates() {
  await ensureSchema();
  const [row] = await sql`select value from bot_settings where key = ${KEY}`;
  return mergeTemplates(row?.value ?? null);
}

/** The bot's two email nudges as the owner last saved them (same key, ids nudge_1 and nudge_2). */
export async function emailNudges() {
  await ensureSchema();
  const [row] = await sql`select value from bot_settings where key = ${KEY}`;
  return mergeNudges(row?.value ?? null);
}

/** @param {Record<string, { subject?: string, text: string }>} byId */
export async function saveEmailTemplates(byId) {
  await ensureSchema();
  const value = JSON.stringify(byId);
  await sql`insert into bot_settings (key, value) values (${KEY}, ${value}) on conflict (key) do update set value = excluded.value`;
}
