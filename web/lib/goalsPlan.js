// The flyer outreach goals (Thomas, 2026-12-11), as he gave them: three stretches with a target of
// leads TEXTED a week each (a lead counts when its first text goes out, not when it is found), and
// two goals for January 1. Plain data and number rules; lib/goalsNow.js reads what really happened.
export const PLAN = {
  /** The day the goals are due, as year, month (1 to 12) and day. */
  due: [2027, 1, 1],
  dueWords: 'January 1',
  leads: 2000,
  clients: 100,
  startWords: 'January 8, 2027',
  weeks: [
    { from: '2026-12-11', to: '2026-12-17', when: 'Dec 11 to 17', leads: 700, note: '100 texted a day over 7 days.' },
    { from: '2026-12-18', to: '2026-12-24', when: 'Dec 18 to 24', leads: 1400, note: '200 texted a day over 7 days. Double the first week.' },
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

/** Whole days from one YYYY-MM-DD to another. @param {string} a @param {string} b */
const daysFrom = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/**
 * Where each week stands against its target, from the real counts.
 * A finished week was hit or missed. The week the day is in is "on" (on track) when the leads
 * texted so far are at least what the days already finished should have brought, and "behind"
 * otherwise; `perDay` is what the days left, today included, each need to bring.
 * @param {{ day: string, texted: number[], clients: number, total: number, cap: number }} real
 */
export function progress({ day, texted, clients, total, cap }) {
  const weeks = PLAN.weeks.map((w, i) => {
    const [done, target, len] = [texted[i] || 0, w.leads, daysFrom(w.from, w.to) + 1];
    if (day > w.to) return { done, target, state: done >= target ? 'hit' : 'missed', perDay: 0, daysLeft: 0, expected: target, rate: Math.ceil(target / len) };
    if (day < w.from) return { done, target, state: 'next', perDay: Math.ceil(target / len), daysLeft: len, expected: 0, rate: Math.ceil(target / len) };
    const gone = daysFrom(w.from, day);
    const [expected, daysLeft] = [Math.round((target * gone) / len), len - gone];
    const state = done >= target ? 'hit' : done >= expected ? 'on' : 'behind';
    return { done, target, state, perDay: Math.ceil(Math.max(0, target - done) / daysLeft), daysLeft, expected, rate: Math.ceil(target / len) };
  });
  const at = weeks.findIndex((w, i) => day >= PLAN.weeks[i].from && day <= PLAN.weeks[i].to);
  const n = (/** @type {number} */ x) => x.toLocaleString('en-US');
  const days = (/** @type {number} */ x) => (x === 1 ? 'today' : `each of the ${x} days left, today included`);
  let head;
  if (at >= 0) {
    const w = weeks[at];
    const so = `${n(w.done)} of ${n(w.target)} leads texted this week.`;
    head =
      w.state === 'hit'
        ? { tone: 'good', title: "This week's target is hit", line: so }
        : w.state === 'on'
          ? { tone: 'good', title: 'On track this week', line: `${so} Keep to ${n(w.perDay)} ${days(w.daysLeft)}.` }
          : { tone: 'bad', title: 'Behind this week', line: `${so} By this morning it should have been ${n(w.expected)}. To catch up, text ${n(w.perDay)} ${days(w.daysLeft)}.` };
  } else if (day < PLAN.weeks[0].from) head = { tone: 'wait', title: 'Not started yet', line: `The first week starts ${PLAN.weeks[0].when.split(' to ')[0]}.` };
  else if (day > PLAN.weeks[PLAN.weeks.length - 1].to) {
    const hit = weeks.filter((w) => w.state === 'hit').length;
    head = {
      tone: hit === weeks.length ? 'good' : 'bad',
      title: `${hit} of ${weeks.length} weeks hit`,
      line: `${n(total)} leads texted and ${n(clients)} new flyer clients in all.`,
    };
  } else head = { tone: 'wait', title: 'Between weeks', line: 'No target today. The next week starts tomorrow.' };
  // The daily ceiling on first texts (Settings > Text scripts) can make a week impossible.
  const tight = weeks.findIndex((w, i) => day <= PLAN.weeks[i].to && Math.max(w.rate, i === at ? w.perDay : 0) > cap);
  const capNote =
    tight < 0
      ? ''
      : `The daily limit on first texts is ${n(cap)} (Settings, Text scripts). ${PLAN.weeks[tight].when} needs ${n(Math.max(weeks[tight].rate, tight === at ? weeks[tight].perDay : 0))} a day, so that week cannot be reached until the limit is raised.`;
  return { weeks, at, head, capNote, total: { done: total, target: PLAN.leads }, clients: { done: clients, target: PLAN.clients } };
}
