import { signedIn } from '@/lib/auth';
import { getFlyerPng } from '@/lib/store';

// The finished flyer as a picture, for the orders inbox only.
/** @param {Request} req @param {{ params: Promise<Record<string, string>> }} ctx */
export async function GET(req, { params }) {
  if (!(await signedIn())) return new Response('Not found', { status: 404 });
  const png = await getFlyerPng((await params).id, Number(new URL(req.url).searchParams.get('n') || 1));
  if (!png) return new Response('Not found', { status: 404 });
  return new Response(png, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=60' } });
}
