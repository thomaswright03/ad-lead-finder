// What a salesperson may do (Thomas, 2026-12-11). A salesperson's job is to call leads and to answer
// the texts and emails the bot hands to a person ("Needs you") on their OWN leads. Everything else,
// such as importing leads, editing a lead, the bot's drafts and tags, anything behind the owner's PIN,
// and "Run bot now", belongs to the owner (and, where the partner rules allow it, a partner).
// No database here, so these rules are tested on their own (test/accessRules.test.mjs). lib/access.js
// reads who is signed in and the lead, then asks these.

export const NOT_FOR_SALES = 'Only the owner or a partner can do this.';
export const MAX_FOLLOW_DAYS = 30;

const key = (/** @type {unknown} */ s) =>
  String(s || '')
    .trim()
    .toLowerCase();

/**
 * Why a salesperson may not work this lead now ('' when they may): someone else's lead, or one
 * another caller has open in Call today. The owner and partners are never refused here.
 * @param {{ level: string, me: string, lead: { owner?: string | null, held_by?: string | null, held_until?: string | Date | null } | null | undefined, now?: Date }} a
 */
export function leadRefusal({ level, me, lead, now = new Date() }) {
  if (level !== 'sales' || !lead) return '';
  if (lead.owner && key(lead.owner) !== key(me)) return `This is ${lead.owner}'s lead, so you can't change it.`;
  if (lead.held_by && key(lead.held_by) !== key(me) && lead.held_until && new Date(lead.held_until) > now) {
    return `${lead.held_by} has this lead open right now.`;
  }
  return '';
}

/**
 * May this person open a lead's picture or flyer? The owner and partners always. A salesperson may
 * for a lead that is theirs, one they have called or texted, or one nobody owns yet (the shared
 * pool they call from), never for a lead that is someone else's (security check round 4, issue 16).
 * @param {{ level: string, me: string, lead: { owner?: string | null } | null | undefined, touched?: boolean }} a
 */
export function maySeeLead({ level, me, lead, touched = false }) {
  if (level !== 'sales') return true;
  if (!lead) return false;
  return !lead.owner || key(lead.owner) === key(me) || touched;
}

/**
 * Why a salesperson may not text or email this lead by hand ('' when they may): only their own
 * lead, and only once the bot has handed it to a person (tag ai-needs-human, "Needs you").
 * @param {{ level: string, me: string, lead: { owner?: string | null } | null | undefined, tags?: string[] }} a
 * @param {'text' | 'email'} what
 */
export function needsYouRefusal({ level, me, lead, tags = [] }, what = 'text') {
  if (level !== 'sales') return '';
  if (!lead) return 'This lead could not be found. Reload the page.';
  if (!lead.owner || key(lead.owner) !== key(me)) return `You can only ${what} your own leads.`;
  if (!tags.includes('ai-needs-human')) return `You can ${what} a lead only when the bot hands it to a person (it shows under Needs you).`;
  return '';
}

/**
 * Why a salesperson may not add or take off this tag ('' when they may). The bot's own tags (ai-...)
 * are the owner's and partners', except that anyone may block texts to a number (adding ai-opted-out).
 * @param {string} level @param {string} tag @param {boolean} adding
 */
export function tagRefusal(level, tag, adding) {
  if (level !== 'sales' || !String(tag).startsWith('ai-')) return '';
  if (adding && tag === 'ai-opted-out') return '';
  return "Only the owner or a partner changes the bot's tags.";
}

/** Adds days to a YYYY-MM-DD day. */
const plus = (/** @type {string} */ day, /** @type {number} */ n) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Why a typed follow-up day is refused ('' when it is fine, or when none was typed): it must be from
 * today to MAX_FOLLOW_DAYS ahead, for everyone. A day in the past would send someone's lead back to
 * the shared pool at once (lib/ownership.js), and one far ahead would keep it from ever going back.
 * @param {string} picked YYYY-MM-DD or '' @param {string} today YYYY-MM-DD in the app's time zone
 */
export function followUpRefusal(picked, today) {
  if (!picked) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(picked)) return 'That follow-up day is not a date.';
  if (picked < today) return 'The follow-up day cannot be in the past.';
  if (picked > plus(today, MAX_FOLLOW_DAYS)) return `Pick a follow-up day within ${MAX_FOLLOW_DAYS} days.`;
  return '';
}

/** The last day a follow-up may be set to, for the date box. */
export const lastFollowDay = (/** @type {string} */ today) => plus(today, MAX_FOLLOW_DAYS);
