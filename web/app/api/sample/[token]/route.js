import { sql } from '@/lib/db';

export const dynamic = 'force-dynamic';

// A sample flyer made for a business in Facebook Campaign 3.0 (leadfinder/samples.py), for Twilio to
// attach to the text that carries it (lib/samples.js). Twilio has no sign-in, so this address is open
// without one (lib/publicPaths.js), but only by the flyer's long random token and only for a lead in that
// campaign. Each flyer is stamped SAMPLE and made for that one business, from its own ad.
/** @param {Request} _req @param {{ params: Promise<Record<string, string>> }} ctx */
export async function GET(_req, { params }) {
  const token = String((await params).token || '');
  if (!/^[0-9a-f]{32}$/.test(token)) return new Response('Not found', { status: 404 });
  const [f] = await sql`select f.media_type, f.data from sample_flyers f join leads l on l.id = f.lead_id
                        where f.token = ${token} and l.campaign = 'fbad3' limit 1`;
  if (!f) return new Response('Not found', { status: 404 });
  return new Response(f.data, { headers: { 'content-type': f.media_type, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' } });
}
