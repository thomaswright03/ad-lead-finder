import { requireAuth } from '@/lib/auth';
import { leaderPhoto } from '@/lib/leaders';

export const dynamic = 'force-dynamic';

// A Leadership page photo, for signed-in people only. The token is new each time a photo changes,
// so the browser may keep it for a year: each photo leaves the database about once per browser.
/** @param {Request} _req @param {{ params: Promise<Record<string, string>> }} ctx */
export async function GET(_req, { params }) {
  await requireAuth({ setup: true });
  const pic = await leaderPhoto(String((await params).token || ''));
  if (!pic) return new Response('Not found', { status: 404 });
  return new Response(pic.bytes, {
    headers: { 'content-type': pic.type, 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' },
  });
}
