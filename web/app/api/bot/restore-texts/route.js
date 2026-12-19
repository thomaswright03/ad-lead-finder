import { spendBotToken } from '@/lib/botToken';
import { ensureSchema } from '@/lib/schema';
import { restoreTexts } from '@/lib/restoreTexts';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// Reads back from Twilio the texts the 2026-12-19 database move lost (lib/restoreTexts.js), from
// 3:30 AM Phoenix time that day, when the backup it was rebuilt from was taken. Called once by a
// scheduled job with the jobs' one-time token. Safe to call again: each text is saved once.
// Answers in counts only (the job's log is public).
const SINCE = new Date('2026-12-19T10:25:00Z');

/** @param {Request} req */
export async function POST(req) {
  await ensureSchema();
  if (!(await spendBotToken(req))) return new Response('No', { status: 401 });
  try {
    return Response.json(await restoreTexts(SINCE));
  } catch (e) {
    console.error('restore-texts:', /** @type {Error} */ (e).message);
    return Response.json({ error: 'could not restore' }, { status: 500 });
  }
}
