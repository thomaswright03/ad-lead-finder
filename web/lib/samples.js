import { sql } from './db';
import { startWorkflow } from './dispatch';
import { SAMPLE_PATH } from './consentWords.js';
import { appUrl, LIVE } from './urls';

// Facebook Campaign 3.0 (Thomas, 2026-12-14): their yes asks for three sample flyers of their own business
// (leadfinder/samples.py makes them in a GitHub run, about ten minutes). One job per lead, asked once: a
// second yes, or a draft sent twice, never makes a second set.

/** Adds the lead's job and starts the sample run now. True when a new job was added. @param {number} leadId */
export async function askSamples(leadId) {
  const added = await sql`insert into sample_jobs (lead_id) values (${leadId}) on conflict (lead_id) do nothing returning lead_id`;
  if (!added.length) return false;
  // If GitHub can't be reached now, the hourly bot run starts it (.github/workflows/text-bot.yml).
  await startWorkflow('sample-flyers.yml', null, 'sample flyer run', { agent: 'lead-calls' });
  return true;
}

/** Where Twilio fetches a sample flyer (app/api/sample/[token]). @param {string} token */
export function sampleUrl(token) {
  const own = appUrl({ self: true });
  const app = own.startsWith('https://') ? own : LIVE.app;
  return `${app}${SAMPLE_PATH}${token}`;
}

/** The lead's three sample flyers, in order, as addresses Twilio can fetch. @param {number} leadId */
export async function samplePictures(leadId) {
  const rows = await sql`select token from sample_flyers where lead_id = ${leadId} order by n`;
  return rows.map((/** @type {any} */ r) => sampleUrl(String(r.token)));
}
