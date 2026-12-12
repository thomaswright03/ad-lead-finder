// The number rules of "Where text conversations stop" on Results (Thomas, 2026-12-11), kept apart
// from the database (lib/textSteps.js). The funnel's points are the things that happen in every
// conversation, in the order the bot asks them (Thomas, 5:02 PM: not "Text 1, Text 2", where a stop
// confirmation showed up as its own point twice). A lead is at the furthest point any of our texts
// to it reached; which point a text belongs to is read from its words with the patterns below.
// Each pattern is used both by Postgres (~*) and by the tests, so keep them plain: no lookarounds.
export const POINTS = [
  { key: 'ask', label: 'Is this you?', what: 'The first text, asking if this is the business', next: 'answered', match: '' },
  {
    key: 'examples',
    label: 'Examples sent',
    what: 'The intro with the example flyers, asking which one they like',
    next: 'picked one or answered',
    match: 'which of these|do you like best|stands? out|which (one|style|example)|cu[aá]l de est[oa]s',
  },
  {
    key: 'work',
    label: 'Their work and promos',
    what: 'Asks what they want more calls for and whether they run any promos',
    next: 'answered',
    match: 'promos|specials|main thing|more calls for|promociones|ofertas|especiales',
  },
  {
    key: 'email',
    label: 'Email and flyer details',
    what: 'Asks for an email and checks the name, number and website for the flyer',
    next: 'answered',
    match: '(good|best|what.s|which) [a-z ]{0,20}e-?mail|e-?mail (address )?(for you|should|do you|can)|correo',
  },
  {
    key: 'pack',
    label: 'One flyer or three',
    what: 'The last question before the price',
    next: 'answered',
    match: '(3|three) different|3.pack|1 animated flyer|the 1 flyer|(3|tres) diferentes|paquete de (3|tres)',
  },
];
const NUDGES = [
  ['followup1', 'First nudge', 'Sent after 23 hours with no answer'],
  ['followup2', 'Last nudge', 'Sent 3 days after the first nudge'],
];

/** Which point (1 to 5) one of our texts belongs to. @param {string} body @param {boolean} [pictures] */
export function pointOf(body, pictures = false) {
  for (let i = POINTS.length - 1; i > 0; i -= 1) if (new RegExp(POINTS[i].match, 'i').test(body)) return i + 1;
  return pictures ? 2 : 1;
}

/** @param {number} a @param {number} b */
export const share = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '–');

/**
 * The rows the page shows, from the counted rows.
 * @param {{ texted: number, links: number, paid: number,
 *   steps: { step: number, reached: number, answered: number, stopped: number, optouts?: number, sample: string | null }[],
 *   nudges: { kind: string, sent: number, answered: number, sample: string | null }[] }} counted
 */
export function shapeSteps({ texted, links, paid, steps, nudges }) {
  const rows = POINTS.map((p, i) => {
    const s = steps.find((x) => x.step === i + 1);
    return {
      key: p.key,
      label: p.label,
      what: p.what,
      next: p.next,
      sample: s?.sample || '',
      reached: s?.reached || 0,
      answered: s?.answered || 0,
      stopped: s?.stopped || 0,
      optouts: s?.optouts || 0,
    };
  });
  const pay = { links, paid, waiting: Math.max(0, links - paid) };
  // The bottleneck is where the biggest share of the leads who got there dropped (Thomas, 2026-12-11:
  // 13 of 13 lost at the examples beats 15 of 28 lost at the first text). A tie goes to the bigger loss.
  const places = [...rows.map((r) => ({ key: r.key, lost: r.stopped, of: r.reached })), { key: 'link', lost: pay.waiting, of: links }];
  const most = places.reduce((a, r) => {
    const [x, y] = [r.of ? r.lost / r.of : 0, a.of ? a.lost / a.of : 0];
    return x > y || (x === y && r.lost > a.lost) ? r : a;
  });
  return {
    texted,
    rows,
    /** The point (or 'link') where the biggest share of the leads who got there dropped, when any did. */
    worst: most.lost > 0 ? most.key : '',
    pay,
    nudges: NUDGES.map(([kind, label, when]) => {
      const n = nudges.find((x) => x.kind === kind);
      return { kind, label, when, sent: n?.sent || 0, answered: n?.answered || 0, sample: n?.sample || '' };
    }),
  };
}
