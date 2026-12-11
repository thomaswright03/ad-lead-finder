// The number rules of "Where text conversations stop" on Results (Thomas, 2026-12-11), kept apart
// from the database (lib/textSteps.js). A conversation's texts are numbered in the order we sent
// them, nudges left out: text 1 is the first thing a lead got from us, text 2 the next, and so on.
export const LAST_STEP = 7;
const NUDGES = [
  ['followup1', 'First nudge', 'Sent after 23 hours with no answer'],
  ['followup2', 'Last nudge', 'Sent 3 days after the first nudge'],
];

/** @param {number} a @param {number} b */
export const share = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '–');

/**
 * The rows the page shows, from the counted rows.
 * @param {{ texted: number, links: number, paid: number,
 *   steps: { step: number, reached: number, answered: number, stopped: number, sample: string | null }[],
 *   nudges: { kind: string, sent: number, answered: number, sample: string | null }[] }} counted
 */
export function shapeSteps({ texted, links, paid, steps, nudges }) {
  const rows = [];
  for (let n = 1; n <= LAST_STEP; n += 1) {
    const s = steps.find((x) => x.step === n);
    if (!s && n > 1) continue; // nobody got that far: no empty rows after the last real one
    rows.push({
      key: `t${n}`,
      label: n === LAST_STEP ? `Text ${n} or later` : `Text ${n}`,
      sample: s?.sample || '',
      reached: s?.reached || 0,
      answered: s?.answered || 0,
      stopped: s?.stopped || 0,
    });
  }
  const most = rows.reduce((a, r) => (r.stopped > a.stopped ? r : a), rows[0]);
  return {
    texted,
    rows,
    /** The text where the most conversations ended, when any did. */
    worst: most && most.stopped > 0 ? most.key : '',
    pay: { links, paid, waiting: Math.max(0, links - paid) },
    nudges: NUDGES.map(([kind, label, when]) => {
      const n = nudges.find((x) => x.kind === kind);
      return { kind, label, when, sent: n?.sent || 0, answered: n?.answered || 0, sample: n?.sample || '' };
    }),
  };
}
