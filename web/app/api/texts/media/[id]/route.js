import { requireAuth } from '@/lib/auth';
import { sql } from '@/lib/db';
import { textTables } from '@/lib/texts';

export const dynamic = 'force-dynamic';

// A picture a lead texted, for the inbox. Only shown to someone signed in.
/** @param {Request} _req @param {{ params: Promise<Record<string, string>> }} ctx */
export async function GET(_req, { params }) {
  await requireAuth();
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 1) return new Response('Not found', { status: 404 });
  await textTables();
  const [pic] = await sql`select media_type, data from text_media where id = ${id}`;
  if (!pic) return new Response('Not found', { status: 404 });
  return new Response(pic.data, { headers: { 'content-type': pic.media_type, 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' } });
}
