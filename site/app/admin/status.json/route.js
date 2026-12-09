import { isAdmin } from '@/lib/adminAuth';
import { fullStatus, localStatus } from '@/lib/status';
import { bearerOk } from '@/lib/statusCore';

export const dynamic = 'force-dynamic';

// The status page as JSON: for a signed-in admin, or read-only with
// "Authorization: Bearer <ADMIN_STATUS_TOKEN>". ?scope=local gives only this site's own checks
// (what the calling app asks for, so the two pages never ask each other in a loop).
/** @param {Request} req */
export async function GET(req) {
  if (!bearerOk(req) && !(await isAdmin())) return Response.json({ error: 'Sign in at /admin, or send the status token.' }, { status: 401 });
  const local = new URL(req.url).searchParams.get('scope') === 'local';
  const body = local ? await localStatus() : (await fullStatus()).status;
  return Response.json(body, { headers: { 'cache-control': 'no-store' } });
}
