// The area codes we call and text (area-codes.json at the top of the repository; the copy is
// lib/areaCodes.js). A number in any other area code is kept, labelled "Outside our area codes,
// saved for later", and is never called or texted. No database here, so it can be tested and used
// anywhere. The CALL_AREA_CODES environment variable ("480,520,602,623,928,801") overrides the list.
import { CALL_AREA_CODES } from './areaCodes.js';

/** The label shown wherever such a lead appears. */
export const OUTSIDE_LABEL = 'Outside our area codes — saved for later';

/** The area codes we call, from CALL_AREA_CODES when it is set, else area-codes.json. */
export function callAreaCodes(env = process.env) {
  const typed = String(env.CALL_AREA_CODES || '').split(/[\s,;]+/).filter((a) => /^\d{3}$/.test(a));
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

/** Why nothing goes to such a number, in the words the caller sees. */
export const outsideWhy = (codes = callAreaCodes()) =>
  `This number is outside the area codes we call (${listAreas(codes)}). It is saved for later, in case we add its area code, but it cannot be called or texted now.`;
