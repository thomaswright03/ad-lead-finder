import { NextResponse } from 'next/server';
import { pagePolicy } from './lib/csp';
import { gate } from './lib/publicPaths';

// Runs before every request (Next's proxy, formerly "middleware"). Anything that is not on the
// short public list in lib/publicPaths.js and carries no sign-in cookie is turned away here, before
// any page or action code runs. See that file for why.
/** @param {import('next/server').NextRequest} req */
export function proxy(req) {
  const what = gate(req.nextUrl.pathname, req.cookies.get('crm_auth')?.value, req.cookies.get('crm_owner')?.value);
  if (what === 'pass') {
    // Pages get the content policy with a fresh nonce (lib/csp.js). An /api answer is data, not a page,
    // and the framed flyer (/api/flyer) sets its own policy.
    if (req.nextUrl.pathname.startsWith('/api/')) return NextResponse.next();
    const nonce = btoa(crypto.randomUUID());
    const policy = pagePolicy(nonce, process.env.NODE_ENV !== 'production');
    const headers = new Headers(req.headers);
    headers.set('x-nonce', nonce);
    headers.set('content-security-policy', policy); // Next reads the nonce for its own scripts from here
    const res = NextResponse.next({ request: { headers } });
    res.headers.set('content-security-policy', policy);
    return res;
  }
  if (what === 'refuse') return new NextResponse('Sign in first.', { status: 401, headers: { 'cache-control': 'no-store' } });
  const url = req.nextUrl.clone();
  url.pathname = '/login';
  url.search = '';
  return NextResponse.redirect(url);
}

// The app's own built scripts, styles and optimised images never need the check (and skipping them
// keeps the number of proxy runs, which Vercel counts, low).
export const config = { matcher: ['/((?!_next/static|_next/image).*)'] };
