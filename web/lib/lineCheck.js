import { sql } from './db';
import { textFailed } from './textFail';
import { logged } from './log.js';
import { failWhy } from './textStatus';
import { lookupTelnyx, telnyxKey } from './telnyx';

// "Can this number get texts?" asked before the first text, not learned from a failed one
// (Thomas, 2026-12-11). Twilio Lookup's Line Type Intelligence says whether a number is a cell
// phone, a landline, an internet (VoIP) line and so on. It costs $0.008 a number, so:
//   - a number is checked once, ever: the answer is kept in line_checks;
//   - only right before the first text to it, after every other check has passed, so nothing is
//     paid for a number we would not have texted anyway;
//   - never for a number that has already had a text from us or sent us one (it is proven).
// It is a gate (Thomas, 2026-12-11, after a wave of "I know them" first texts bounced with 30006,
// "landline or cannot get texts", although the check had run): a first text goes ONLY to a number
// Twilio says is a cell phone (TEXTABLE below).
// Every other answer (landline, office internet phone line, toll-free, unknown, not a real number)
// goes the same way as a text that bounced (lib/textFail.js): it is put on text_bad_numbers, nothing
// is sent, and a call lead moves from Call today to the Can't text tab (cantTextSql below). A number that later
// texts us comes off that list by itself. If the check itself fails (Twilio down, no answer), the
// text is held, not sent, and nothing is kept, so the next try asks again.
// Uses the same Twilio settings as texting (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN); no new ones.

/** The only line types a first text goes to. */
// Cell phones only (Thomas, 2026-12-11 6:15 PM): "mobile internet" numbers (nonFixedVoip) were let
// through by PR 159, and Arizona Cabinets bounced with 30006 the same evening. Business numbers on
// internet carriers (Grasshopper, Ooma, RingCentral, Bandwidth) are often typed nonFixedVoip and
// many cannot get texts. A number that texts us first is never blocked (it skips this check).
export const TEXTABLE = ['mobile'];

/** The code text_bad_numbers keeps for a line type that is not TEXTABLE (words in lib/textStatus.js). */
export const NOT_TEXTABLE = { landline: 'lookup_landline', invalid: 'lookup_invalid', fixedVoip: 'lookup_voip' };
/** @param {string} type */
/** SQL, ten digits of the lead `l`'s number (the same as lib/dnc.js DIGITS). */
const LEAD_DIGITS = () => sql`right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10)`;

/**
 * SQL: true when texts cannot reach the lead `l`'s number, so it stays out of the Call today queue
 * and its counts and is listed on the Can't text tab instead (Thomas, 2026-12-12: "Numbers that
 * can't be texted should not be in the call/text queue"). Either a text to it failed for good or
 * the line check put it on text_bad_numbers, or the refill's line check (lib/refill.js) already
 * found it is not a cell phone and nothing was ever texted to or from it (a number that texted us is
 * proven, as in checkLineBeforeText). Both are primary-key lookups; nothing extra is read.
 */
export const cantTextSql = () => sql`(exists (select 1 from text_bad_numbers b where b.phone = ${LEAD_DIGITS()})
  or (exists (select 1 from line_checks k where k.phone = ${LEAD_DIGITS()} and not k.line_type = any(${TEXTABLE}))
      and not exists (select 1 from texts t where t.phone = ${LEAD_DIGITS()})))`;

/**
 * SQL: true only when texts are CONFIRMED to reach the lead `l`'s number (Thomas, 2026-12-14: "No
 * numbers should go from the find leads page to the call page if the phone number cannot be
 * texted"). Call today and its counts take only these: Twilio's line check said cell phone, or the
 * number has proven it (it texted us, or a text to it was delivered), and it is not on
 * text_bad_numbers. A number not looked up yet waits outside the queue until the line check runs
 * (lib/refill.js, called by the lead search when it finishes and by the hourly bot run).
 */
export const textableSql = () => sql`(not exists (select 1 from text_bad_numbers b where b.phone = ${LEAD_DIGITS()})
  and (exists (select 1 from line_checks k where k.phone = ${LEAD_DIGITS()} and k.line_type = any(${TEXTABLE}))
    or exists (select 1 from texts t where t.phone = ${LEAD_DIGITS()} and (t.direction = 'in' or t.status in ('delivered', 'read')))))`;

/**
 * SQL: the lead `l`'s number has not been line-checked yet and is not proven or known bad either:
 * it waits for the line check before it can enter Call today.
 */
export const uncheckedSql = () => sql`(not exists (select 1 from line_checks k where k.phone = ${LEAD_DIGITS()})
  and not exists (select 1 from text_bad_numbers b where b.phone = ${LEAD_DIGITS()})
  and not exists (select 1 from texts t where t.phone = ${LEAD_DIGITS()} and (t.direction = 'in' or t.status in ('delivered', 'read'))))`;

export const notTextableCode = (type) => (TEXTABLE.includes(type) ? null : /** @type {Record<string, string>} */ (NOT_TEXTABLE)[type] || 'lookup_other');

/** What deliver() says for each code. */
const WHY = {
  lookup_landline: 'it is a landline',
  lookup_invalid: 'it is not a real phone number',
  lookup_voip: 'it is an office internet phone line, which usually cannot get texts',
  lookup_other: 'the line check could not confirm it is a cell phone',
};

/**
 * What Twilio's line check said, in plain words, for the Can't text notice and the call card:
 * "Internet phone, Bandwidth". '' when the number was never checked.
 * @param {string | null | undefined} type @param {string | null | undefined} carrier
 */
export const lineSaid = (type, carrier) => (type ? `${lineLabel(type)}${carrier ? `, ${carrier}` : ''}` : '');

/** Said when the check could not be done: the text waits. */
export const LINE_CHECK_HELD =
  'Not sent yet: the check of whether this number can get texts did not answer. Nothing goes to a number until it is confirmed a cell phone; try again in a few minutes.';

/** What a line type is called on screen. @param {string | null | undefined} type */
export function lineLabel(type) {
  if (!type) return '';
  return (
    /** @type {Record<string, string>} */ ({
      mobile: 'Cell phone',
      landline: 'Landline',
      fixedVoip: 'Internet phone',
      nonFixedVoip: 'Internet phone',
      tollFree: 'Toll-free',
      voicemail: 'Voicemail line',
      pager: 'Pager',
      invalid: 'Not a real number',
      unknown: 'Line type unknown',
    })[type] || 'Other line'
  );
}

const LOOKUP_TIMEOUT_MS = 6_000;

/** Toll-free area codes: never a cell phone, so no paid lookup is needed to know it. */
const TOLL_FREE = ['800', '833', '844', '855', '866', '877', '888'];

/**
 * What can be told about a ten-digit number for free, without asking Twilio (Thomas, 2026-12-16:
 * shrink Twilio usage): a toll-free number is not a cell phone, and a number that breaks the North
 * American rules (area code or exchange starting with 0 or 1) is not a real number. Null otherwise.
 * @param {string} phone
 */
export function freeLineAnswer(phone) {
  if (TOLL_FREE.includes(phone.slice(0, 3))) return { type: 'tollFree', carrier: null };
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(phone)) return { type: 'invalid', carrier: null };
  return null;
}

/**
 * Asks Twilio Lookup about one ten-digit number. Returns { type, carrier } or null when Twilio
 * could not be asked or did not answer (nothing is kept then, so the next first text asks again).
 * @param {string} phone
 * @param {typeof fetch} [get]
 */
export async function lookupLine(phone, get = fetch) {
  const free = freeLineAnswer(phone);
  if (free) return free;
  // With a Telnyx key the check is Telnyx's (about $0.004 a cell number, half of Twilio's $0.008;
  // Thomas, 2026-12-19), whichever company the texts go through. LINE_CHECK=twilio keeps Twilio's.
  // If Telnyx can't answer (no balance, account not upgraded yet, down), Twilio's check is asked instead,
  // so first texts never wait on Telnyx (2026-12-19: the key was added before the account could pay).
  const useTelnyx =
    telnyxKey() &&
    String(process.env.LINE_CHECK || '')
      .trim()
      .toLowerCase() !== 'twilio';
  if (useTelnyx) {
    const found = await lookupTelnyx(phone, get);
    if (found) return found;
  }
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!sid || !token) return null;
  try {
    const res = await get(`https://lookups.twilio.com/v2/PhoneNumbers/%2B1${phone}?Fields=line_type_intelligence`, {
      headers: { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}` },
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error(`Twilio Lookup refused the line check (${res.status}): ${data.message || ''}`);
      return null;
    }
    if (data.valid === false) return { type: 'invalid', carrier: null };
    const lti = data.line_type_intelligence || {};
    return { type: String(lti.type || 'unknown'), carrier: lti.carrier_name ? String(lti.carrier_name).slice(0, 200) : null };
  } catch (e) {
    console.error(`Twilio Lookup: the line check failed: ${e.name === 'TimeoutError' ? `no answer in ${LOOKUP_TIMEOUT_MS / 1000} seconds` : e.message}`);
    return null;
  }
}

/** The kept line type of a number, or null when it has not been checked. @param {string | null | undefined} phone */
export async function lineTypeOf(phone) {
  if (!phone) return null;
  const [row] = await sql`select line_type from line_checks where phone = ${phone}`;
  return row?.line_type || null;
}

/**
 * Right before the first text to `phone`: checks its line once. Returns null when the text may go,
 * { cant } with why texts cannot reach it (it is on the Can't text path now), or { held } when the
 * check could not be done (nothing kept, nothing sent).
 * @param {string} phone ten digits
 * @param {{ leadId?: number | null, lookup?: typeof lookupLine }} [opts]
 */
export async function checkLineBeforeText(phone, { leadId = null, lookup = lookupLine } = {}) {
  // Already texted by us, or texted us: the number is proven, nothing to pay for.
  const [known] = await sql`select 1 from texts where phone = ${phone} limit 1`;
  if (known) return null;
  let type = await lineTypeOf(phone);
  if (!type) {
    const found = await lookup(phone);
    if (!found) return { held: LINE_CHECK_HELD };
    type = found.type;
    await sql`insert into line_checks (phone, line_type, carrier) values (${phone}, ${type}, ${found.carrier})
              on conflict (phone) do update set line_type = excluded.line_type, carrier = excluded.carrier, checked_at = now()`.catch(
      logged('checkLineBeforeText: keep the answer', null),
    );
  }
  const code = notTextableCode(type);
  if (!code) return null;
  await textFailed({ phone, leadId, code });
  return { cant: /** @type {Record<string, string>} */ (WHY)[code] };
}

/**
 * For the call card, in one small read: why texts cannot reach this number (as badNumber() in
 * lib/textFail.js says it), its checked line type and the carrier Twilio named.
 * @param {string | null | undefined} phone
 * @returns {Promise<{ cant: string | null, line: string | null, carrier: string | null }>}
 */
export async function numberFacts(phone) {
  if (!phone) return { cant: null, line: null, carrier: null };
  const [r] = await sql`select exists (select 1 from text_bad_numbers where phone = ${phone}) as bad,
    (select code from text_bad_numbers where phone = ${phone}) as code,
    (select line_type from line_checks where phone = ${phone}) as line,
    (select carrier from line_checks where phone = ${phone}) as carrier`;
  return { cant: r?.bad ? failWhy(r.code) || 'texts to it are not delivered' : null, line: r?.line || null, carrier: r?.carrier || null };
}
