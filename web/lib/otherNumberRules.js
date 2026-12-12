import { shortName } from './consentWords.js';

// A business that answers our first text from ANOTHER number (Thomas, 2026-12-11: we texted
// Back2Basics Outdoor Adventures at (928) 223-5833 and Suzie answered "yes this is Back2Basics"
// from (928) 925-5965; Service King LLC's texting system answered from (480) 680-8139). The reply
// matched no lead, so it showed as "Not a lead" with none of our texts. Their reply names the
// business, so it is matched to the one lead we texted lately whose name it says. Pure rules here;
// the database half is lib/otherNumber.js.

/** How long after our text a reply from another number can still be theirs. */
export const OTHER_NUMBER_DAYS = 3;

// Words too common in business names to tell one lead from another on their own.
const GENERIC = new Set(
  'service services quality premier precision professional professionals superior advanced american arizona phoenix desert valley southwest plumbing roofing cleaning heating cooling electric electrical painting landscaping construction concrete complete ultimate reliable affordable express general national absolute pristine supreme platinum diamond golden central western eastern northern southern premium perfect excellent heritage liberty freedom patriot integrity solutions'.split(
    ' ',
  ),
);

/** Letters and digits only, lower case, accents dropped: "Back2Basics, Suzie" -> "back2basicssuzie". */
export const squash = (/** @type {unknown} */ s) =>
  String(s || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

/**
 * The ways a reply can name this business, squashed: the whole name without LLC/Inc, its first two
 * words, and its first word when that word is long and not a common one. Too short to be sure: none.
 * @param {string} business
 */
export function nameKeys(business) {
  const words = shortName(business, 200)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .split(/[^a-z0-9]+/)
    .filter((w) => w && w !== 'the');
  const keys = new Set();
  const full = words.join('');
  if (full.length >= 6) keys.add(full);
  if (words.length >= 2 && (words[0] + words[1]).length >= 8) keys.add(words[0] + words[1]);
  if (words[0] && words[0].length >= 7 && !GENERIC.has(words[0]) && !/^\d+$/.test(words[0])) keys.add(words[0]);
  return [...keys];
}

/** Does this text name the business? @param {string} body @param {string} business */
export const namesBusiness = (body, business) => {
  const said = squash(body);
  return Boolean(said) && nameKeys(business).some((k) => said.includes(k));
};

/**
 * The one lead the reply names, among the leads we texted lately; null when none or more than one
 * does (never a guess between two).
 * @template {{ id: number | string, business: string }} T
 * @param {string} body @param {T[]} candidates
 * @returns {T | null}
 */
export function pickLead(body, candidates) {
  const hits = candidates.filter((c) => namesBusiness(body, c.business));
  const ids = new Set(hits.map((c) => String(c.id)));
  return ids.size === 1 ? hits[0] : null;
}
