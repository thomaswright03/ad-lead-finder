// Auto "I know them" (Thomas, 2026-12-12): the rules on their own, with no database, so a test can
// check every minute of the day. lib/autoKnow.js does the sending.
//
// Twelve one-hour windows in Phoenix time: 8:00 to 8:59 AM, then 9:01 to 9:59, 10:01 to 10:59 and so
// on, the last 7:01 to 7:59 PM. In each window the bot sends one "I know them" first text every five
// minutes (8:00, 8:05, ... or 9:01, 9:06, ...) until it has sent 10 in that window. In the last three
// minutes (:57 to :59) it checks, and sends at once however many are still missing to make 10.
// Only the bot's own sends count: an "I know them" tapped by a person is not one of the 10.

export const AUTO_KEY = 'auto_know';
export const AUTO_PER_WINDOW = 10;
export const AUTO_EVERY_MIN = 5;
export const AUTO_TOPUP_FROM = 57; // the last three minutes: :57, :58, :59
export const FIRST_HOUR = 8; // 8 AM
export const LAST_HOUR = 19; // the 7:01 to 7:59 PM window
/** Who the bot's sends are from, on the text and the lead's history. Starts with "Bot", so the lead gets no owner. */
export const AUTO_BY = 'Bot (auto I know them)';
/** The text campaign the bot's own sends use (Thomas, 2026-12-16: Facebook Campaign 5.0, the same as 3.0 with its own funnel; 12-14 5:45 PM: 3.0, three sample
 *  flyers on their yes; before that 2.0,
 *  Craigslist leads included): text 1 is a picture of the lead's own ad, "Hey, is this your facebook ad?"
 *  or, for a Craigslist lead, "Hey, is this your Craigslist ad?" (lib/knowThem.js). Was 'fbad' from 2026-12-13. */
export const AUTO_CAMPAIGN = 'fbad5';
const TZ = 'America/Phoenix';

/** Only a plain 'on' means on: no row (as shipped), or anything else, is paused. @param {unknown} value */
export const autoOnValue = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase() === 'on';

/** Phoenix date, hour and minute of a moment. @param {Date} now */
export function phoenixClock(now) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), minute: Number(parts.minute) };
}

/** The first minute of the window of this hour: 8:00 for 8 AM, :01 for every later one. @param {number} hour */
export const windowStartMinute = (hour) => (hour === FIRST_HOUR ? 0 : 1);

/**
 * What the bot should do at this moment.
 *   { kind: 'none', why }                        outside every window (before 8, after 7:59 PM, or 9:00, 10:00 ...)
 *   { kind: 'pace', slot, start }                a five-minute step: one send if fewer than 10 went this window
 *   { kind: 'topup', slot, start }               the last three minutes: send what is missing to make 10
 * `slot` names the step, so two callers at the same moment never both send for it (lib/autoKnow.js).
 * Slots sort in time order as text. `start` is when the window began (a Date), for counting its sends.
 * @param {Date} now
 */
export function autoStep(now) {
  const { day, hour, minute } = phoenixClock(now);
  if (hour < FIRST_HOUR || hour > LAST_HOUR) return { kind: 'none', why: 'Outside 8 AM to 8 PM Phoenix time.' };
  const first = windowStartMinute(hour);
  if (minute < first) return { kind: 'none', why: 'Between two windows.' };
  const hh = String(hour).padStart(2, '0');
  // Phoenix has no daylight saving time: always UTC-7.
  const start = new Date(`${day}T${hh}:${String(first).padStart(2, '0')}:00-07:00`);
  if (minute >= AUTO_TOPUP_FROM) return { kind: 'topup', slot: `${day}T${hh}:t`, start };
  const step = Math.floor((minute - first) / AUTO_EVERY_MIN);
  return { kind: 'pace', slot: `${day}T${hh}:p${String(step).padStart(2, '0')}`, start };
}

/** How many to send now, given the step and how many the bot already sent this window. @param {{ kind: string }} step @param {number} sent */
export function howMany(step, sent) {
  const missing = Math.max(0, AUTO_PER_WINDOW - sent);
  if (step.kind === 'topup') return missing;
  if (step.kind === 'pace') return Math.min(1, missing);
  return 0;
}

/** The step times of a day, as "H:MM" in Phoenix time, for the Settings page and the test. */
export function stepTimes() {
  /** @type {string[]} */
  const out = [];
  for (let h = FIRST_HOUR; h <= LAST_HOUR; h++) {
    for (let m = windowStartMinute(h); m < AUTO_TOPUP_FROM; m += AUTO_EVERY_MIN) out.push(`${h}:${String(m).padStart(2, '0')}`);
    out.push(`${h}:${AUTO_TOPUP_FROM}`);
  }
  return out;
}
