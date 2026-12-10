import { sql } from '@/lib/db';
import { mailOwner } from '@/lib/mail';
import { ensureSchema } from '@/lib/schema';
import { watch } from '@/lib/watchdog';
import { deleteOldScreenshots } from '@/lib/adShots';
import { logged } from '@/lib/log';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// POST: every scheduled run calls this at its end (leadfinder/runs.py), with the same one-time
// token as /api/bot/send. GET: Vercel's daily cron (vercel.json), with CRON_SECRET (required in production).
// Either way it only emails the owner about failed, short or missed runs (lib/watchdog.js).
/** @param {Request} req */
export async function POST(req) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (token.length < 20) return new Response('No', { status: 401 });
  await ensureSchema();
  const used = await sql`delete from bot_tokens where token = ${token} and created_at > now() - interval '10 minutes' returning token`;
  if (!used.length) return new Response('No', { status: 401 });
  return Response.json(await watch());
}

/** @param {Request} req */
export async function GET(req) {
  // The secret is required in production: Vercel's cron sends it as a Bearer token. Without it nothing can call this by GET
  // (a User-Agent header is not proof of anything). Outside production (tests, local) it stays open.
  const secret = process.env.CRON_SECRET;
  const ok = secret ? req.headers.get('authorization') === `Bearer ${secret}` : process.env.VERCEL_ENV !== 'production';
  if (!ok) return new Response('No', { status: 401 });
  try {
    // Once a day: screenshots of closed leads, and texted copies, older than 10 days (lib/adShots.js).
    const screenshots = await deleteOldScreenshots().catch(logged('watchdog: deleteOldScreenshots()', null));
    return Response.json({ ...(await watch()), screenshots });
  } catch (e) {
    // The watchdog needs the database. If that is what is down, say so: this email needs no database.
    await mailOwner({
      subject: 'Calling app: the database is not answering',
      text: `The daily check could not read the database, so it could not check the scheduled runs either.\n\nError: ${String(e?.message || e).slice(0, 300)}\n\nCheck Neon (is the database up, is DATABASE_URL right in Vercel?). The calling app and the order site cannot work until it answers.`,
    });
    return Response.json({ error: 'database not answering' }, { status: 503 });
  }
}
