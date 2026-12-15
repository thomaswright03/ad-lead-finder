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
  "\\y(not interested|no thanks?|no thank you|(we'?re|i'?m) (all )?(good|set)(?! (at|with|to|if|on|up)\\y)|don'?t need (it|this|any)|" +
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

// "Almost bought" (Thomas, 2026-12-12, after Got Screens? AZ): the bot closed the conversation
// politely after they had really engaged with the offer. Drew CALLS them ALMOST_DAYS after the close.
// Never a text and never a bot nudge: the bot already said goodbye, and its ai-closed and
// ai-followups-stopped tags keep every nudge off. closer_almost() in db/schema.sql is the same rule
// in SQL; the list reads that.

/** Days after the bot's polite goodbye before Drew calls. */
export const ALMOST_DAYS = 3;
/** Texts from them after the examples went out that count as really looking at the offer. */
export const ALMOST_REPLIES = 2;
/** Or this many texts from them in all before the close, examples or not: a real back-and-forth
 *  (Thomas, 2026-12-12, SolTerra Roofing: "it's not a bad idea to give a guy like this a call"). */
export const ALMOST_TALK = 3;
// A hard no anywhere in their texts keeps them off for good (the same words as closer_almost()).
export const HARD_NO_PG =
  "\\y(stop|unsubscribe|remove me|take me off|leave me alone|wrong number|go away|scam|spam|(don'?t|do not|never) (text|call|contact|message|bother)|f+u+c+k\\w*|stfu)\\y";
const HARD_NO = new RegExp(HARD_NO_PG.replaceAll('\\y', '\\b'), 'i');
export const hardNo = (/** @type {unknown} */ text) => HARD_NO.test(String(text || ''));

/**
 * Did they almost buy? The bot closed it (ai-closed), they sent ALMOST_REPLIES+ texts after the
 * examples, ALMOST_TALK+ texts in all, or got the pay link, no hard no in any text, never paid or asked to stop, and nobody
 * has called them since the close.
 * @param {{ tags: string[], status: string, repliesAfterExamples: number, replies?: number, theirTexts: string[], paid?: boolean, optedOut?: boolean, calledSince?: boolean }} a
 */
export function almostBought(a) {
  if (!a.tags.includes('ai-closed') || a.status !== 'not_interested') return false;
  if (a.paid || a.optedOut || a.calledSince || a.tags.some((t) => NEVER_TAGS.includes(t))) return false;
  if (a.theirTexts.some(hardNo)) return false;
  return a.repliesAfterExamples >= ALMOST_REPLIES || (a.replies ?? 0) >= ALMOST_TALK || a.tags.includes('ai-order-link-sent');
}

/** When Drew should call: ALMOST_DAYS after the close. @param {string | Date} closedAt */
export const callDay = (closedAt) => new Date(new Date(closedAt).getTime() + ALMOST_DAYS * DAY);
/** Is the call due now? @param {string | Date} closedAt @param {Date} [now] */
export const almostDue = (closedAt, now = new Date()) => callDay(closedAt).getTime() <= now.getTime();

export const LOCKED_WORDS = 'This lead got the owner\'s "I know them" text and is his own. It opens to the team once they show interest and then go quiet.';

/**
 * May this person open or work this lead? The owner always. Anyone else is refused a lead that got
 * the owner's "I know them" text, unless it is on the list or was taken from it.
 * @param {{ level: string, intro: boolean, listed: boolean, taken: boolean }} a
 */
export const introLocked = ({ level, intro, listed, taken }) => level !== 'owner' && intro && !listed && !taken;
