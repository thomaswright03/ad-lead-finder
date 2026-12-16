import { session } from '@/lib/auth';
import { sql } from '@/lib/db';
import { rangeResponse } from '@/lib/videoResponse';

export const dynamic = 'force-dynamic';

// A flyer video from the flyer chat, for the owner only, by its long random token. Read in byte ranges
// (iPhone Safari needs them, and Neon's free plan counts every byte sent). ?download=1 saves it as a file.
/** @param {Request} req @param {{ params: Promise<Record<string, string>> }} ctx */
export async function GET(req, { params }) {
  if ((await session())?.role !== 'owner') return new Response('Only the owner can open this.', { status: 403 });
  const token = String((await params).token || '');
  if (!/^[0-9a-f]{32}$/.test(token)) return new Response('Not found', { status: 404 });
  const [f] = await sql`select media_type, kind, label, octet_length(data) as size from ai_files where token = ${token} and kind in ('clean', 'sample')`;
  if (!f) return new Response('This flyer is no longer saved.', { status: 404 });
  /** @param {number} start @param {number} length */
  const read = async (start, length) => {
    const [part] = await sql`select substring(data from ${start + 1} for ${length}) as bytes from ai_files where token = ${token}`;
    return part?.bytes || new Uint8Array();
  };
  const name = `${String(f.label).replace(/[^A-Za-z0-9]+/g, '-')}-${f.kind === 'sample' ? 'SAMPLE' : 'clean'}.mp4`;
  /** @type {Record<string, string>} */
  const save = new URL(req.url).searchParams.get('download') ? { 'Content-Disposition': `attachment; filename="${name}"` } : {};
  return rangeResponse(req, Number(f.size), read, f.media_type, { 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff', ...save });
}
