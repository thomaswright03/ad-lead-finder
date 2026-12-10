import { promises as dns } from 'node:dns';

// Can this address's domain receive email at all? Every domain that takes email lists its mail
// server in public DNS (an MX record). A typo like "gmial.com" or a made-up domain has none, so the
// caller hears about it while still on the phone. It cannot tell whether the mailbox itself exists:
// bounces (lib/emailEvents.js) catch that after sending.
//
// Answers { ok: true } when the domain takes email, or when DNS could not be asked in time (a slow
// lookup never stops a save), and { ok: false, domain } when the domain does not exist or takes no email.

/** @typedef {{ resolveMx: (d: string) => Promise<{ exchange: string, priority: number }[]>, resolve4: (d: string) => Promise<string[]> }} Resolver */

const NO_DOMAIN = new Set(['ENOTFOUND', 'ENODATA', 'NXDOMAIN']);

/** @param {string} address @param {Resolver} [resolver] @param {number} [ms] */
export async function domainTakesMail(address, resolver = dns, ms = 3000) {
  const domain = String(address || '')
    .split('@')
    .pop()
    ?.trim()
    .toLowerCase();
  if (!domain) return { ok: false, domain: '' };
  // Names set aside for examples and tests never take email anywhere (RFC 2606, RFC 6761).
  if (/(^|\.)(invalid|test|example|localhost)$/.test(domain)) return { ok: false, domain };
  // The browser tests run without the internet (e2e/playwright.config.mjs).
  if (process.env.EMAIL_DNS_CHECK === 'off') return { ok: true, domain };
  /** @type {(p: Promise<any>) => Promise<any>} */
  const timed = (p) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })), ms))]);
  try {
    const mx = await timed(resolver.resolveMx(domain));
    // A "null MX" (one record pointing at ".") says outright that the domain takes no email.
    const real = mx.filter((/** @type {{ exchange: string }} */ r) => r.exchange && r.exchange !== '.');
    return real.length ? { ok: true, domain } : { ok: false, domain };
  } catch (e) {
    const code = /** @type {any} */ (e)?.code;
    if (!NO_DOMAIN.has(code)) return { ok: true, domain }; // DNS trouble: do not block
    if (code === 'ENOTFOUND' || code === 'NXDOMAIN') return { ok: false, domain };
    // No MX at all: mail servers then try the domain's own address, so that still counts.
    try {
      const a = await timed(resolver.resolve4(domain));
      return { ok: a.length > 0, domain };
    } catch (e2) {
      return NO_DOMAIN.has(/** @type {any} */ (e2)?.code) ? { ok: false, domain } : { ok: true, domain };
    }
  }
}

/** The words the caller sees when the domain takes no email. @param {string} domain */
export const noMailWords = (domain) => `${domain || 'That address'} can't receive email (the domain doesn't exist or has no mail server). Check the spelling with them.`;
