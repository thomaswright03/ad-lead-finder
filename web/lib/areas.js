// The area codes we call and text (area-codes.json at the top of the repository; the copy is
// lib/areaCodes.js). Since 2026-12-08 (Thomas) a number in any other area code is called and texted
// like any other lead, with the note "Outside area codes". Our Do Not Call subscription covers only
// these codes, so such a number has no registry check. No database here, so it can be tested and used
// anywhere. The CALL_AREA_CODES environment variable ("480,520,602,623,928,801") overrides the list.
import { CALL_AREA_CODES } from './areaCodes.js';

/** The label shown wherever such a lead appears. */
export const OUTSIDE_LABEL = 'Outside area codes';

/** The area codes we call, from CALL_AREA_CODES when it is set, else area-codes.json. */
export function callAreaCodes(env = process.env) {
  const typed = String(env.CALL_AREA_CODES || '')
    .split(/[\s,;]+/)
    .filter((a) => /^\d{3}$/.test(a));
  return typed.length ? [...new Set(typed)].sort() : [...CALL_AREA_CODES];
}

/** The last ten digits of a phone number, or '' when it has fewer than ten. */
const ten = (phone) => {
  const d = String(phone || '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : '';
};

/**
 * True when this number is a full ten-digit number whose area code we do not call. A missing or
 * short number is not "outside": it simply has no number to call.
 */
export function outsideArea(phone, codes = callAreaCodes()) {
  const d = ten(phone);
  return Boolean(d) && !codes.includes(d.slice(0, 3));
}

/** "480, 520, 602, 623 and 928" */
export function listAreas(codes = callAreaCodes()) {
  return codes.length > 1 ? `${codes.slice(0, -1).join(', ')} and ${codes.at(-1)}` : codes.join('');
}

/** The note on such a lead, in the words the caller sees. */
export const outsideWhy = (codes = callAreaCodes()) =>
  `Outside area codes: this number is not in ${listAreas(codes)}, so it is not checked against the Do Not Call list, and its local time may differ from Arizona's.`;
