import { maySeeLeadId } from '@/lib/access';
import { requireAuth } from '@/lib/auth';
import { sql } from '@/lib/db';
import { textTables } from '@/lib/texts';

export const dynamic = 'force-dynamic';

// A picture for signed-in people only: a lead's screenshot (lead_pictures) or a picture someone
// texted (text_media). Asked for by its long random token, never by a row number, so nobody can
// count through the addresses.
/** @param {Request} _req @param {{ params: Promise<Record<string, string>> }} ctx */
export async function GET(_req, { params }) {
  await requireAuth();
  const token = String((await params).token || '');
  if (!/^[0-9a-f]{32}$/.test(token)) return new Response('Not found', { status: 404 });
  await textTables();
  const [pic] = await sql`select media_type, data, lead_id from lead_pictures where token = ${token}
                          union all select media_type, data, lead_id from text_media where token = ${token} limit 1`;
  // A salesperson gets pictures of their own leads and of leads nobody owns yet, not of someone else's.
  if (!pic || !(await maySeeLeadId(pic.lead_id))) return new Response('This picture is no longer saved.', { status: 404 });
  return new Response(pic.data, { headers: { 'content-type': pic.media_type, 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' } });
}
