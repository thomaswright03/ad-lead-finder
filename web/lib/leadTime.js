// The lead's own clock (Thomas, 2026-12-11): what time it is where the business is, judged by the
// area code of its phone number, and whether that is outside calling hours (8 AM to 8 PM there).
// A lead outside those hours is marked "After hours" everywhere it is shown. Salespeople get no
// Call button for it; the owner and partners still do (marked). Worked out from the phone number
// alone: no database, nothing stored, so it costs nothing on the free plans.
import { AREA_ZONES } from './zoneData.js';

export const CALL_FROM = 8; // 8 AM
export const CALL_UNTIL = 20; // 8 PM
export const AFTER_HOURS_LABEL = 'After hours';
/** Used when the area code is not a North American one we know (or the number is short). */
export const FALLBACK_ZONE = 'America/Phoenix';

/** @param {unknown} phone */
const areaOf = (phone) => {
  const d = String(phone || '').replace(/\D/g, '');
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d.length === 10 ? d : '';
  return ten ? ten.slice(0, 3) : '';
};

/** @param {string} zone @param {Date} now */
const hourIn = (zone, now) => Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(now));

/** True when the hour in this zone is outside 8 AM to 8 PM. @param {string} zone */
export const outsideHours = (zone, now = new Date()) => {
  const h = hourIn(zone, now);
  return h < CALL_FROM || h >= CALL_UNTIL;
};

/** Texts typed by a person go out only from 8 AM until 9 PM where the business is (Thomas, 2026-12-11). */
export const TEXT_UNTIL = 21; // 9 PM

/**
 * Why a text typed by a person may not go to this number now ('' when it may): outside 8 AM to 9 PM
 * in any of its area code's time zones (the quiet hours the texting law sets). The bot keeps its
 * own, stricter hours (lib/hours.js).
 * @param {string | null | undefined} phone
 */
export function quietHoursRefusal(phone, now = new Date()) {
  const { zones } = zonesFor(phone);
  const late = zones.find((z) => {
    const h = hourIn(z, now);
    return h < CALL_FROM || h >= TEXT_UNTIL;
  });
  if (!late) return '';
  return `It's ${clockIn(late, now).time} where this business is. Texts can go out from 8 AM to 9 PM their time, so send it in the morning.`;
}

/**
 * The time zones of a phone number's area code, the main one first. `known` is false when the
 * area code is not one we have a zone for: then it is Phoenix time, like the rest of the app.
 * @param {string | null | undefined} phone
 * @returns {{ area: string, zones: string[], known: boolean }}
 */
export function zonesFor(phone) {
  const area = areaOf(phone);
  const listed = area ? AREA_ZONES[/** @type {keyof typeof AREA_ZONES} */ (Number(area))] : undefined;
  return listed ? { area, zones: listed.split('|'), known: true } : { area, zones: [FALLBACK_ZONE], known: false };
}

/** "9:41 PM" and "EST" in a zone. @param {string} zone */
export function clockIn(zone, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).formatToParts(now);
  const abbr = parts.find((p) => p.type === 'timeZoneName')?.value || '';
  const time = parts
    .filter((p) => p.type !== 'timeZoneName')
    .map((p) => p.value)
    .join('')
    .replace(/[\u202f\u00a0]/g, ' ')
    .trim();
  return { time, abbr };
}

/**
 * Everything the pages show about a lead's clock. A number with no phone gets null. A lead whose
 * area code spans two zones is after hours when it is after hours in either of them, so nobody is
 * ever called before 8 AM or after 8 PM their time.
 * @param {string | null | undefined} phone
 * @returns {null | { area: string, zones: string[], zone: string, known: boolean, time: string, abbr: string, afterHours: boolean, label: string, why: string }}
 */
export function leadClock(phone, now = new Date()) {
  if (!areaOf(phone)) return null;
  const { area, zones, known } = zonesFor(phone);
  const zone = zones[0];
  const { time, abbr } = clockIn(zone, now);
  const afterHours = zones.some((z) => outsideHours(z, now));
  const why = !known
    ? `Area code ${area} is not one we know, so this is Arizona time.`
    : zones.length > 1
      ? `Area code ${area} covers more than one time zone; this is the main one. It counts as after hours when it is in any of them.`
      : `By area code ${area}.`;
  return { area, zones, zone, known, time, abbr, afterHours, label: `Lead's time ${time} ${abbr}`.trim(), why };
}

/** True when this lead may not be called by a salesperson right now. */
/** @param {string | null | undefined} phone */
export const afterHoursFor = (phone, now = new Date()) => Boolean(leadClock(phone, now)?.afterHours);

/**
 * Puts after-hours leads after the ones that can be called now, keeping each group's order. Used on
 * Call today for salespeople, so the lead held for them at the top is one they can call.
 * @template {{ phone?: string | null }} T
 * @param {T[]} leads
 * @returns {T[]}
 */
export function callableFirst(leads, now = new Date()) {
  const late = (/** @type {T} */ l) => afterHoursFor(l.phone, now);
  return [...leads.filter((l) => !late(l)), ...leads.filter(late)];
}
