import { sql } from '@/lib/db';
import { rangeResponse } from '@/lib/videoResponse';

export const dynamic = 'force-dynamic';

// A sample flyer made for a business in Facebook Campaign 3.0 (leadfinder/samples.py), for Twilio to
// attach to the text that carries it (lib/samples.js). Twilio has no sign-in, so this address is open
// without one (lib/publicPaths.js), but only by the flyer's long random token and only for a lead in that
// campaign. Each flyer is stamped SAMPLE and made for that one business, from its own ad.
// The conversation in the app plays it too: iPhone Safari only plays a video sent in byte ranges
// (Locks & Keys, 2026-12-15), so each request reads just the bytes it asks for (lib/videoResponse.js).
/** @param {Request} req @param {{ params: Promise<Record<string, string>> }} ctx */
export async function GET(req, { params }) {
  const token = String((await params).token || '');
  if (!/^[0-9a-f]{32}$/.test(token)) return new Response('Not found', { status: 404 });
  const [f] = await sql`select f.media_type, octet_length(f.data) as size from sample_flyers f join leads l on l.id = f.lead_id
                        where f.token = ${token} and l.campaign in ('fbad3', 'fbad5', 'fbad6') limit 1`;
  if (!f) return new Response('Not found', { status: 404 });
  /** @param {number} start @param {number} length */
  const read = async (start, length) => {
    const [part] = await sql`select substring(data from ${start + 1} for ${length}) as bytes from sample_flyers where token = ${token}`;
    return part?.bytes || new Uint8Array();
  };
  return rangeResponse(req, Number(f.size), read, f.media_type, { 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
}
