import { signedIn } from '@/lib/auth';
import { getFlyerPng } from '@/lib/store';

// The finished flyer as a picture, for the orders inbox only.
export async function GET(_req, { params }) {
  if (!(await signedIn())) return new Response('Not found', { status: 404 });
  const png = await getFlyerPng((await params).id);
  if (!png) return new Response('Not found', { status: 404 });
  return new Response(png, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=60' } });
}
