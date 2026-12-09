import { signedIn } from '@/lib/auth';
import { getFile } from '@/lib/store';

// A customer's upload, for the orders inbox only. "photos-1.jpg" is their own photo, "1.jpg" their ad.
/** @param {Request} _req @param {{ params: Promise<Record<string, string>> }} ctx */
export async function GET(_req, { params }) {
  if (!(await signedIn())) return new Response('Not found', { status: 404 });
  const { id, name } = await params;
  const photo = name.startsWith('photos-');
  const f = await getFile(id, photo ? 'photo' : 'ad', photo ? name.slice(7) : name);
  if (!f) return new Response('Not found', { status: 404 });
  return new Response(f.body, { headers: { 'Content-Type': f.type, 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff' } });
}
