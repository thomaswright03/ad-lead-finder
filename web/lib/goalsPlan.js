// The flyer outreach goals (Thomas, 2026-12-11), exactly as he gave them: three stretches with a
// leads-a-week target each, and two goals for January 1. Plain data for app/goals/page.js; nothing
// here reads the database.
export const PLAN = {
  /** The day the goals are due, as year, month (1 to 12) and day. */
  due: [2027, 1, 1],
  dueWords: 'January 1',
  leads: 2000,
  clients: 100,
  startWords: 'January 8, 2027',
  weeks: [
    { from: '2026-12-11', to: '2026-12-17', when: 'Dec 11 to 17', leads: 700, note: '100 a day over 7 days.' },
    { from: '2026-12-18', to: '2026-12-24', when: 'Dec 18 to 24', leads: 1400, note: '200 a day over 7 days. Double the first week.' },
    { from: '2026-12-26', to: '2026-12-31', when: 'Dec 26 to 31', leads: 2000, note: 'The top pace, held over the last 6 days.' },
  ],
};

/**
 * Which week a day falls in, and which one to show first: the week the day is in, the next one on
 * a day between weeks, the first before they start and the last once they are over.
 * @param {string} day A date as YYYY-MM-DD.
 * @returns {{ now: number, show: number }} `now` is -1 when the day is in no week.
 */
export function weekAt(day) {
  const { weeks } = PLAN;
  const now = weeks.findIndex((w) => day >= w.from && day <= w.to);
  if (now >= 0) return { now, show: now };
  const next = weeks.findIndex((w) => day < w.from);
  return { now: -1, show: next >= 0 ? next : weeks.length - 1 };
}

/** How many leads make one client, from the two goals. */
export const leadsPerClient = () => Math.round(PLAN.leads / PLAN.clients);

/**
 * The time left until a moment, split for a clock. Never below zero.
 * @param {number} ms Milliseconds left.
 * @returns {{ days: number, hours: number, min: number, sec: number }}
 */
export function clockParts(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return { days: Math.floor(s / 86400), hours: Math.floor((s % 86400) / 3600), min: Math.floor((s % 3600) / 60), sec: s % 60 };
}
