// A lead's timeline (Thomas, 2026-12-11): every significant thing that happened to one lead, with
// the day, the time and who did it, oldest first. It is read only: it is built each time from the
// records the app already keeps (activities, texts, emails, tags, lead_touches, orders), so nothing
// in it can be edited or removed from the timeline itself. This file has no database in it and is
// tested (test/timelineRules.test.mjs); lib/timeline.js reads the rows.
import { OUTCOMES } from './outcomes.js';
import { CALLS } from './callStats.js';

/** Who brought a lead in, and how: Automation for the lead finder, the owner for screenshots, the importer for lists. */
/**
 * @param {{ page_id?: string | null, source?: string | null }} lead
 * @param {{ importer?: string | null, owner?: string | null }} names
 * @returns {{ who: string, what: string }}
 */
export function broughtIn(lead, { importer = null, owner = null } = {}) {
  const source = String(lead?.source || '');
  const page = String(lead?.page_id || '');
  if (source === 'screenshot') return { who: owner || 'Owner', what: 'Brought in from a screenshot of their ad' };
  if (source === 'import' || page.startsWith('import:')) return { who: importer || 'Someone (not recorded)', what: 'Imported from a list' };
  return { who: 'Automation', what: 'Found in the Meta ad library by the lead finder' };
}

const MISSED = ['no_answer', 'voicemail', 'disconnected'];
/** Outcomes the app logs by itself that the timeline shows another way (the texts themselves). */
const SKIP = ['text_sent', 'text_reply'];

/** The timeline's words for one tag being put on the lead. Tags not listed are left out. */
const TAG_EVENTS = {
  'ai-outreach-eligible': { what: 'Said yes to texts', tone: 'good' },
  'ai-needs-human': { what: 'Bot asked for a person (Needs you)', tone: 'warn' },
  'ai-order-link-sent': { what: 'Pay link sent', tone: 'good' },
  'ai-order-placed': { what: 'Order placed', tone: 'good' },
  'ai-opted-out': { what: 'Texts stopped (asked to stop)', tone: 'bad' },
  'ai-liability-flag': { what: 'Bot flagged the conversation for the owner', tone: 'warn' },
  'contract-app': { what: 'Sent to the contract app', tone: 'good' },
  'contract-signed': { what: 'Contract signed', tone: 'good' },
  'contract-bounced': { what: 'Contract email bounced', tone: 'bad' },
  'email-requested': { what: 'Asked to be emailed', tone: 'plain' },
};

const TOUCH_EVENTS = {
  given: (/** @type {string} */ p) => ({ who: 'Owner', what: `Lead given to ${p}`, tone: 'plain' }),
  released: () => ({ who: 'App', what: 'Went back to the shared pool', tone: 'plain' }),
  takeover: (/** @type {string} */ p) => ({ who: p, what: 'Handed the conversation back to the bot', tone: 'plain' }),
};

const cut = (/** @type {unknown} */ s, n = 160) => {
  const t = String(s || '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const plural = (/** @type {number} */ n, /** @type {string} */ one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ms = (/** @type {any} */ d) => new Date(d).getTime();

/**
 * @typedef {{ at: string | Date, who: string, what: string, detail?: string, tone: string, kind: string }} Event
 * @param {{
 *   lead: { found_at?: any, created_at?: any, page_id?: string | null, source?: string | null },
 *   importer?: string | null, owner?: string | null,
 *   activities?: { outcome: string, notes?: string | null, by?: string | null, created_at: any }[],
 *   texts?: { day: string, at: any, direction: string, sender: string, n: number, pay: number }[],
 *   emails?: { day: string, at: any, direction: string, sender: string, n: number }[],
 *   tags?: { tag: string, added_by?: string | null, created_at: any }[],
 *   touches?: { person: string, kind: string, at: any }[],
 *   orders?: { number?: number | null, id: string, created_at: any, status: string, paid_at?: any, sent_at?: any, package?: string | null, price?: number | null, source?: string | null, taken_by?: string | null }[],
 * }} rows
 * @returns {Event[]} oldest first
 */
export function buildTimeline({ lead, importer = null, owner = null, activities = [], texts = [], emails = [], tags = [], touches = [], orders = [] }) {
  /** @type {Event[]} */
  const out = [];
  const start = broughtIn(lead, { importer, owner });
  out.push({ at: lead.found_at || lead.created_at, who: start.who, what: start.what, tone: 'plain', kind: 'start' });
  for (const a of activities) {
    if (SKIP.includes(a.outcome)) continue;
    const o = /** @type {Record<string, any>} */ (OUTCOMES)[a.outcome];
    const who = a.by || 'App';
    if (a.outcome === 'note') {
      out.push({ at: a.created_at, who, what: 'Note', detail: cut(a.notes, 240), tone: 'quiet', kind: 'note' });
    } else if (CALLS.includes(a.outcome)) {
      const missed = MISSED.includes(a.outcome);
      out.push({
        at: a.created_at,
        who,
        what: `${missed ? 'Missed call' : 'Call answered'}: ${o?.label || a.outcome}`,
        detail: cut(a.notes),
        tone: o?.tone || 'plain',
        kind: 'call',
      });
    } else {
      out.push({ at: a.created_at, who, what: o?.label || a.outcome, detail: cut(a.notes), tone: o?.tone || 'plain', kind: 'other' });
    }
  }
  for (const t of texts) {
    if (t.direction === 'in') out.push({ at: t.at, who: 'The business', what: `Texted back (${plural(t.n, 'text')})`, tone: 'good', kind: 'text' });
    else {
      out.push({ at: t.at, who: t.sender, what: `Sent ${plural(t.n, 'text')}`, tone: 'plain', kind: 'text' });
      if (t.pay) out.push({ at: t.at, who: t.sender, what: 'Pay link texted', tone: 'good', kind: 'pay' });
    }
  }
  for (const e of emails) {
    if (e.direction === 'in') out.push({ at: e.at, who: 'The business', what: `Emailed back (${plural(e.n, 'email')})`, tone: 'good', kind: 'email' });
    else out.push({ at: e.at, who: e.sender, what: `Sent ${plural(e.n, 'email')}`, tone: 'plain', kind: 'email' });
  }
  // A pay link that went out by text is already on the timeline; the tag would say it twice.
  const payTexted = texts.some((t) => t.direction === 'out' && t.pay > 0);
  for (const g of tags) {
    if (g.tag === 'ai-order-link-sent' && payTexted) continue;
    const ev = /** @type {Record<string, any>} */ (TAG_EVENTS)[g.tag];
    if (ev) out.push({ at: g.created_at, who: g.added_by || 'App', what: ev.what, tone: ev.tone, kind: 'tag' });
  }
  for (const t of touches) {
    const make = /** @type {Record<string, any>} */ (TOUCH_EVENTS)[t.kind];
    if (make) out.push({ at: t.at, ...make(t.person), kind: 'owner' });
  }
  for (const o of orders) {
    const name = o.number ? `WAS-${o.number}` : 'An order';
    const how = o.source === 'call' ? 'on a call' : o.source === 'text' ? 'by text' : o.source === 'email' ? 'by email' : 'on the website';
    const price = o.price ? ` for $${Number(o.price).toFixed(2)}` : '';
    out.push({
      at: o.created_at,
      who: o.source === 'call' && o.taken_by ? o.taken_by : 'The business',
      what: `${name} placed ${how}${price}`,
      detail: o.package ? `${o.package[0].toUpperCase()}${o.package.slice(1)} flyer` : '',
      tone: 'good',
      kind: 'order',
    });
    if (o.status === 'paid' && o.paid_at) out.push({ at: o.paid_at, who: 'The business', what: `${name} paid`, tone: 'good', kind: 'order' });
    if (o.sent_at) out.push({ at: o.sent_at, who: 'App', what: `Flyer for ${name} sent`, tone: 'good', kind: 'order' });
  }
  // Oldest first; the lead coming in always opens the timeline, whatever its clock says.
  return out.filter((e) => e.at && !Number.isNaN(ms(e.at))).sort((a, b) => (a.kind === 'start' ? -1 : b.kind === 'start' ? 1 : ms(a.at) - ms(b.at)));
}
