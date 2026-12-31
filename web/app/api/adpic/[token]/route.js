import { sql } from '@/lib/db';

export const dynamic = 'force-dynamic';

// The picture of a business's own Facebook ad, for Twilio to attach to text 1 of the Facebook ad
// campaign (lib/adPicture.js). Twilio has no sign-in, so this one address is open without one
// (lib/publicPaths.js), but only for a lead that is in that campaign, and only by the picture's long
// random token: nobody can count through the addresses or reach any other lead's pictures. It is
// the same ad the business already shows the public on Facebook (or Craigslist, in Facebook Campaign 2.0).
/** @param {Request} _req @param {{ params: Promise<Record<string, string>> }} ctx */
export async function GET(_req, { params }) {
  const token = String((await params).token || '');
  if (!/^[0-9a-f]{32}$/.test(token)) return new Response('Not found', { status: 404 });
  const [pic] = await sql`select p.media_type, p.data from lead_pictures p join leads l on l.id = p.lead_id
                          where p.token = ${token} and l.campaign in ('fbad', 'fbad2', 'fbad3', 'fbad5', 'fbad6') limit 1`;
  if (!pic) return new Response('Not found', { status: 404 });
  return new Response(pic.data, { headers: { 'content-type': pic.media_type, 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' } });
}
