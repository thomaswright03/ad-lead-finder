// "Interested, never bought" (Thomas, 2026-12-11): the list Drew works. A lead is on it when, at
// some point, they texted back and showed interest, and then went quiet without buying. Drew (and
// any partner) calls or texts them to close the sale. The owner's own "I know them" leads that only
// got his opener (no interested reply yet) are his alone: nobody else may open or work them, and
// the server refuses it (lib/closer.js, lib/access.js). No database here, so these rules are tested
// alone (test/closer.test.mjs). lib/closer.js holds the same rules as SQL.

/** Days with no text either way before a lead that showed interest counts as gone quiet. */
export const QUIET_DAYS = 3;
/** Without any sign the drip or the bot is done with them, a lead counts as quiet after this long. */
export const LONG_QUIET_DAYS = 7;
/** A text from them counts as interest from the second one on: the first only answers text 1. */
export const MIN_REPLIES = 2;
/** Put on a lead when someone takes it from the list ("Take it"); added_by says who. */
export const TAKEN_TAG = 'closer-taken';

/** Tags that say the drip or the bot is done with the lead, so a QUIET_DAYS silence is final. */
export const DONE_TAGS = ['ai-followup-2-sent', 'ai-followups-stopped', 'ai-needs-human', 'ai-follow-up-promised', 'ai-liability-flag', 'ai-order-link-sent'];
/** Tags that keep a lead off the list for good: they asked to stop, or they paid. */
export const NEVER_TAGS = ['ai-opted-out', 'ai-order-placed'];
/** Lead statuses that keep it off the list: sold, or ended. */
export const NEVER_STATUSES = ['sold', 'do_not_call', 'not_interested', 'bad_number'];

// Their last text says no (the bot's SAYS_NO in leadfinder/textbot.py, plus stop words). Written
// for Postgres (\y is its word edge) and turned into a JS RegExp below, so both read alike.
export const SAYS_NO_PG =
  "\\y(not interested|no thanks?|no thank you|we'?re (all )?(good|set)|i'?m (all )?(good|set)|don'?t need (it|this|any)|" +
  'no need to (follow up|reach out|check in)|already have (someone|somebody|a guy|one)|wrong number|unsubscribe|remove me|leave me alone)\\y';
const SAYS_NO = new RegExp(SAYS_NO_PG.replaceAll('\\y', '\\b'), 'i');
export const saysNo = (/** @type {unknown} */ text) => SAYS_NO.test(String(text || ''));

const DAY = 86_400_000;

/**
 * Did they show interest by text? Two or more texts from them (more than the answer to text 1), or
 * an order taken by text that they never paid. Never when their last text says no.
 * @param {{ replies: number, tags: string[], lastIn?: string | null }} a
 */
export function showedInterest({ replies, tags, lastIn }) {
  if (saysNo(lastIn)) return false;
  return replies >= MIN_REPLIES || tags.includes('ai-order-link-sent');
}

/**
 * Has the conversation gone quiet for good? No text either way for QUIET_DAYS, nothing from the bot
 * waiting to go out, and the drip or the bot done with them (or LONG_QUIET_DAYS of silence).
 * @param {{ lastAt: string | Date, tags: string[], botWaiting?: boolean, now?: Date }} a
 */
export function goneQuiet({ lastAt, tags, botWaiting = false, now = new Date() }) {
  const quiet = now.getTime() - new Date(lastAt).getTime();
  if (botWaiting || quiet < QUIET_DAYS * DAY) return false;
  return quiet >= LONG_QUIET_DAYS * DAY || tags.some((t) => DONE_TAGS.includes(t));
}

/**
 * Is this lead on the list?
 * @param {{ replies: number, tags: string[], lastIn?: string | null, lastAt: string | Date, status: string, botWaiting?: boolean, paid?: boolean, optedOut?: boolean, now?: Date }} a
 */
export function onList(a) {
  if (a.paid || a.optedOut || NEVER_STATUSES.includes(a.status) || a.tags.some((t) => NEVER_TAGS.includes(t))) return false;
  return showedInterest(a) && goneQuiet(a);
}

/** Why the lead is on the list, in a few words for its row. @param {{ tags: string[], lastAt: string | Date }} a @param {Date} [now] */
export function whyListed({ tags, lastAt }, now = new Date()) {
  const days = Math.floor((now.getTime() - new Date(lastAt).getTime()) / DAY);
  const quiet = `quiet ${days} day${days === 1 ? '' : 's'}`;
  if (tags.includes('ai-order-link-sent')) return `Got the pay link, never paid, ${quiet}`;
  if (tags.some((t) => ['ai-needs-human', 'ai-follow-up-promised', 'ai-liability-flag'].includes(t))) return `Was under Needs you, ${quiet}`;
  if (tags.includes('ai-followup-2-sent') || tags.includes('ai-followups-stopped')) return `Drip finished, ${quiet}`;
  return `Went quiet, ${quiet}`;
}

export const LOCKED_WORDS = 'This lead got the owner\'s "I know them" text and is his own. It opens to the team once they show interest and then go quiet.';

/**
 * May this person open or work this lead? The owner always. Anyone else is refused a lead that got
 * the owner's "I know them" text, unless it is on the list or was taken from it.
 * @param {{ level: string, intro: boolean, listed: boolean, taken: boolean }} a
 */
export const introLocked = ({ level, intro, listed, taken }) => level !== 'owner' && intro && !listed && !taken;
