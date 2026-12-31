import { redirect } from 'next/navigation';
import { isOwner, isPartner, requireAuth } from './auth';
import { sql } from './db';
import { afterHoursFor } from './leadTime';
import { leadRefusal, maySeeLead, NOT_FOR_SALES, needsYouRefusal } from './accessRules';
import { isLocked, phoneLocked } from './closer';
import { LOCKED_WORDS } from './closerRules.js';

// Who is acting, for the salesperson rules in lib/accessRules.js (Thomas, 2026-12-11).

/**
 * The level of whoever is really acting: 'owner' (also while the owner views as someone: what is
 * saved then is the owner's own), 'partner' or 'sales'.
 * @returns {Promise<{ s: { role: string, name: string, viewing?: boolean, admin?: string }, level: 'owner' | 'partner' | 'sales' }>}
 */
export async function acting() {
  const s = await requireAuth();
  if (s.role === 'owner' || s.viewing) return { s, level: 'owner' };
  return { s, level: (await isPartner()) ? 'partner' : 'sales' };
}

/** The level the pages are shown for: while the owner views as a salesperson, 'sales'. */
export async function seenLevel() {
  if (await isOwner()) return 'owner';
  return (await isPartner()) ? 'partner' : 'sales';
}

/** NOT_FOR_SALES when a salesperson is acting, else ''. For actions only the owner or a partner use. */
export async function salesRefused() {
  return (await acting()).level === 'sales' ? NOT_FOR_SALES : '';
}

/** The lead as the rules need it: owner, hold, phone, status and tags. */
async function leadFor(/** @type {number} */ id) {
  const [lead] = await sql`select id, owner, held_by, held_until, phone, status,
      coalesce((select array_agg(g.tag) from lead_tags g where g.lead_id = leads.id), '{}') as tags
    from leads where id = ${id}`;
  return lead || null;
}

/**
 * Why the person acting may not work this lead ('' when they may). With call: true, a salesperson
 * is also refused while it is after hours where the business is (lib/leadTime.js): no call may be
 * logged then (Thomas, 2026-12-11).
 * @param {number} id @param {{ call?: boolean }} [opts]
 */
export async function leadGuard(id, { call = false } = {}) {
  const { s, level } = await acting();
  if (level !== 'owner' && (await isLocked(id))) return LOCKED_WORDS;
  if (level !== 'sales') return '';
  const lead = await leadFor(id);
  const why = leadRefusal({ level, me: s.name, lead });
  if (why) return why;
  if (call && lead && afterHoursFor(lead.phone)) return "It's after hours where this business is, so no call can be logged now. Try again from 8 AM their time.";
  return '';
}

/** Why the person acting may not text or email this lead by hand ('' when they may). @param {number} id @param {'text' | 'email'} what */
export async function needsYouGuard(id, what) {
  const { s, level } = await acting();
  if (level !== 'owner' && (await isLocked(id))) return LOCKED_WORDS;
  if (level !== 'sales') return '';
  const lead = await leadFor(id);
  return needsYouRefusal({ level, me: s.name, lead, tags: lead?.tags || [] }, what);
}

/**
 * The owner's own "I know them" leads (lib/closer.js): LOCKED_WORDS when someone else acts on one,
 * else ''. Pass a lead id, or a ten-digit phone for the actions that name a conversation.
 * @param {{ id?: number, phone?: string }} what
 */
export async function lockGuard({ id, phone }) {
  if ((await acting()).level === 'owner') return '';
  if (id ? await isLocked(id) : phone ? await phoneLocked(phone) : false) return LOCKED_WORDS;
  return '';
}

/** For pages a salesperson does not see (lib/steps.js SALES_HIDDEN_TABS): sends them to `to`. */
export async function salesAway(/** @type {string} */ to = '/') {
  if ((await seenLevel()) === 'sales') redirect(to);
}

/** For pages a partner does not need (lib/steps.js PARTNER_HIDDEN_TABS): sends them to My work. */
export async function partnerAway() {
  if ((await seenLevel()) === 'partner') redirect('/work');
}

/**
 * For the routes that hand out a lead's picture or flyer by its long random address: true when the
 * signed-in person may open things of this lead (maySeeLead in lib/accessRules.js). The level is
 * the one the pages are shown for, so the owner viewing as a salesperson sees what they would.
 * @param {number | string | null | undefined} leadId
 */
export async function maySeeLeadId(leadId) {
  const s = await requireAuth();
  const level = await seenLevel();
  // A partner may see the pictures of the owner's locked conversations, which they read only (Thomas, 2026-12-11).
  if (level === 'sales' && leadId && (await isLocked(Number(leadId)))) return false;
  if (level !== 'sales') return true;
  if (!leadId) return false;
  const me = s.name.trim().toLowerCase();
  const [lead] = await sql`select owner, exists (select 1 from lead_touches t where t.lead_id = leads.id and lower(t.person) = ${me}) as touched
                           from leads where id = ${leadId}`;
  return maySeeLead({ level, me, lead, touched: Boolean(lead?.touched) });
}
