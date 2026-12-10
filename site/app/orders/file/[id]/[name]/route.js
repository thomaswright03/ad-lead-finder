import { signedIn } from '@/lib/auth';
import { getFile } from '@/lib/store';

// Only real pictures are ever shown as pictures. Anything else already stored (an older upload that
// slipped through) is downloaded, never opened, and a sandbox header stops any script in it.
const SHOWN = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/avif']);

// A customer's upload, for the orders inbox only. "photos-1.jpg" is their own photo, "1.jpg" their ad.
/** @param {Request} _req @param {{ params: Promise<Record<string, string>> }} ctx */
export async function GET(_req, { params }) {
  if (!(await signedIn())) return new Response('Not found', { status: 404 });
  const { id, name } = await params;
  const photo = name.startsWith('photos-');
  const f = await getFile(id, photo ? 'photo' : 'ad', photo ? name.slice(7) : name);
  if (!f) return new Response('Not found', { status: 404 });
  const safe = SHOWN.has(f.type);
  return new Response(f.body, {
    headers: {
      'Content-Type': safe ? f.type : 'application/octet-stream',
      'Content-Disposition': safe ? 'inline' : 'attachment',
      'Content-Security-Policy': "sandbox; default-src 'none'",
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
