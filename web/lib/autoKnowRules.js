// Auto "I know them" (Thomas, 2026-12-12): the rules on their own, with no database, so a test can
// check every minute of the day. lib/autoKnow.js does the sending.
//
// Since 2026-12-19 (Thomas, after the second Neon shutoff): once a day, 100 first texts starting at
// 3 PM Phoenix time, 10 every 5 minutes (3:00, 3:05 ... 3:45), so the database wakes for about an hour a
// day instead of all day. 3 PM got the most real conversations of any hour in the 12-11..12-17 texts
// (35% kept talking past the second text). Each 5-minute step is claimed once, and a step that starts
// late still sends: any step in 3:00-3:59 sends what is missing, at most 10 at a time.
// Only the bot's own sends count: an "I know them" tapped by a person is not one of the 10.

export const AUTO_KEY = 'auto_know';
export const AUTO_PER_WINDOW = 100; // a day, all in the 3 PM hour
export const AUTO_PER_STEP = 10;
export const AUTO_EVERY_MIN = 5;
export const SEND_HOUR = 15; // 3 PM Phoenix
/** Who the bot's sends are from, on the text and the lead's history. Starts with "Bot", so the lead gets no owner. */
export const AUTO_BY = 'Bot (auto I know them)';
/** The text campaign the bot's own sends use (Thomas, 2026-12-31: Facebook Campaign 6.0, 5.0 with his voice message in front of the sample flyers; 2026-12-16: 5.0, the same as 3.0 with its own funnel; 12-14 5:45 PM: 3.0, three sample
 *  flyers on their yes; before that 2.0,
 *  Craigslist leads included): text 1 is a picture of the lead's own ad, "Hey, is this your facebook ad?"
 *  or, for a Craigslist lead, "Hey, is this your Craigslist ad?" (lib/knowThem.js). Was 'fbad' from 2026-12-13. */
export const AUTO_CAMPAIGN = 'fbad6';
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

/**
 * What the bot should do at this moment.
 *   { kind: 'none', why }             outside 3:00-3:59 PM Phoenix time
 *   { kind: 'batch', slot, start }    a 5-minute step: up to 10 of the day's 100
 * `slot` names the step, so two callers in the same step never both send (lib/autoKnow.js).
 * Slots sort in time order as text. `start` is 3:00 PM that day (a Date), for counting the day's sends.
 * @param {Date} now
 */
export function autoStep(now) {
  const { day, hour, minute } = phoenixClock(now);
  if (hour !== SEND_HOUR) return { kind: 'none', why: 'Auto Send runs once a day, 3 PM to 4 PM Phoenix time.' };
  const hh = String(hour).padStart(2, '0');
  // Phoenix has no daylight saving time: always UTC-7.
  const start = new Date(`${day}T${hh}:00:00-07:00`);
  const step = Math.floor(minute / AUTO_EVERY_MIN);
  return { kind: 'batch', slot: `${day}T${hh}:s${String(step).padStart(2, '0')}`, start };
}

/** How many to send now, given the step and how many the bot already sent today. @param {{ kind: string }} step @param {number} sent */
export function howMany(step, sent) {
  return step.kind === 'batch' ? Math.min(AUTO_PER_STEP, Math.max(0, AUTO_PER_WINDOW - sent)) : 0;
}

/** The step times of a day, as "H:MM" in Phoenix time, for the test. */
export function stepTimes() {
  /** @type {string[]} */
  const out = [];
  for (let m = 0; m < 60; m += AUTO_EVERY_MIN) out.push(`${SEND_HOUR}:${String(m).padStart(2, '0')}`);
  return out;
}
