import { gunzipSync } from 'node:zlib';
import { requireOwner } from '@/lib/auth';
import { sql } from '@/lib/db';

export const dynamic = 'force-dynamic';

// The sample flyer before its SAMPLE stamp, as the page it was made from, for the OWNER only (Murray
// Window Cleaning, 2026-12-15: they liked sample 2 and asked for wording changes, and the unstamped
// flyer is kept nowhere else). /api/sample/ is open without a sign-in for Twilio (lib/publicPaths.js),
// so this checks the owner's sign-in itself (requireOwner): anyone else, the lead included, is sent to
// the sign-in page and never gets the unstamped flyer. One read, only when the owner opens the address.
/** @param {Request} _req @param {{ params: Promise<Record<string, string>> }} ctx */
export async function GET(_req, { params }) {
  await requireOwner();
  const token = String((await params).token || '');
  if (!/^[0-9a-f]{32}$/.test(token)) return new Response('Not found', { status: 404 });
  const [f] = await sql`select n, clean, motion from sample_flyers where token = ${token} and clean is not null limit 1`;
  if (!f) return new Response('Not found', { status: 404 });
  const html = gunzipSync(Buffer.from(f.clean));
  const name = `sample-${Number(f.n)}-${String(f.motion || 'still').replace(/[^a-z0-9]/gi, '')}.html`;
  return new Response(html, {
    headers: {
      'content-type': 'application/octet-stream',
      'content-disposition': `attachment; filename="${name}"`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
