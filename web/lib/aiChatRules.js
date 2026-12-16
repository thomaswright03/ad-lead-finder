// The flyer chat at /ai (Thomas, 2026-12-16): the rules that need no database. leadfinder/aichat.py is the
// run that answers; its limits are kept in step with these (web/test/aiChat.test.mjs reads it).

export const MAX_MESSAGE = 3000;
export const MAX_TURNS = 24;
export const PER_HOUR = 30;
/** A reply with no answer after this long has failed: the run is not coming back. */
export const STUCK_MINUTES = 40;
/** The flyer samples one lead can hold (leadfinder/samples.py makes three). */
export const SAMPLE_SLOTS = [1, 2, 3];

/** The owner's message as it is saved: one tidy block, capped. @param {unknown} raw */
export function cleanMessage(raw) {
  return String(raw ?? '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_MESSAGE);
}

/** A short title for a new chat from its first message. @param {string} text */
export function titleOf(text) {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > 60 ? `${one.slice(0, 57).trimEnd()}...` : one || 'New chat';
}

/** The last ten digits of a typed phone number, or '' when there are fewer than ten. @param {unknown} raw */
export function tenDigits(raw) {
  const d = String(raw ?? '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : '';
}

/**
 * Which sample number a flyer goes in on a lead: the first of 1 to 3 that is free. 0 when all three are
 * taken (the owner deletes or changes one first; this never replaces a flyer by itself).
 * @param {number[]} taken
 */
export function freeSlot(taken) {
  return SAMPLE_SLOTS.find((n) => !taken.includes(n)) || 0;
}

/**
 * Whether a reply is still being written, as the page should believe it.
 * @param {{ status: string, created_at: string | Date }} m @param {Date} [now]
 */
export function isWorking(m, now = new Date()) {
  if (m.status !== 'queued' && m.status !== 'working') return false;
  return now.getTime() - new Date(m.created_at).getTime() < STUCK_MINUTES * 60_000;
}

export const STUCK_WORDS = 'No answer came back in 40 minutes. The flyer chat run may have failed (Actions tab on GitHub). Ask again.';
