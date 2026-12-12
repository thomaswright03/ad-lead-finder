// The number rules of "Where text conversations stop" on Results (Thomas, 2026-12-11), kept apart
// from the database (lib/textSteps.js). The funnel's points are the things that happen in every
// conversation, in the order the bot asks them (Thomas, 5:02 PM: not "Text 1, Text 2", where a stop
// confirmation showed up as its own point twice). A lead is at the furthest point any of our texts
// to it reached; which point a text belongs to is read from its words with the patterns below.
// Each pattern is used both by Postgres (~*) and by the tests, so keep them plain: no lookarounds.
export const POINTS = [
  { key: 'ask', label: 'Is this you?', what: 'The first text, asking if this is the business', next: 'answered', match: '' },
  // The "I know them" warm-up (Thomas, 2026-12-12): three questions about their business before the
  // examples. Only leads that got the warm-up count at these points (warm: true); a lead that went
  // straight to the examples skips them.
  {
    key: 'years',
    label: 'How long in business?',
    what: 'Text 2 of "I know them": saw them on social media, how long have they been in business',
    next: 'answered',
    match: 'been in business|in business for|llevan en el negocio|tiempo llevan',
    warm: true,
  },
  {
    key: 'social',
    label: 'How long on social media?',
    what: 'Reacts to their answer and asks how long the company has been on social media',
    next: 'answered',
    match: 'how long [a-z ]{0,40}(on social|on facebook|on instagram|posting)|(cu[aá]nto tiempo|desde cu[aá]ndo).{0,40}redes',
    warm: true,
  },
  {
    key: 'post',
    label: 'A post doing well?',
    what: 'Asks which post is doing well ("I make content for a living, so I\'m just curious")',
    next: 'answered',
    match: 'post in particular|posts? [a-z ]{0,20}doing (well|good)|content for a living|publicaci[oó]n|contenido para vivir',
    warm: true,
  },
  {
    key: 'offer',
    label: 'Asked to send examples',
    what: 'Says why we are texting and asks if we can send a few examples, with no videos yet (Thomas, 2026-12-12)',
    next: 'answered',
    match: 'mind if i send|can i send you|want me to send|le puedo mandar|puedo enviarle',
    warm: true,
  },
  {
    key: 'examples',
    label: 'Examples sent',
    what: 'The three example flyers, asking which one sticks out to them',
    next: 'picked one or answered',
    match: 'which of these|do you like best|stands? out|sticks? out|which (one|style|example)|cu[aá]l de est[oa]s|llama la atenci[oó]n',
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

/** The point (counted from 1) of the examples: a text with pictures and no other words of a point is there. */
export const EXAMPLES_AT = POINTS.findIndex((p) => p.key === 'examples') + 1;
/** The warm-up points, counted from 1: only leads that got the warm-up count there. */
export const WARM_AT = POINTS.flatMap((p, i) => (p.warm ? [i + 1] : []));

/** Which point (counted from 1) one of our texts belongs to. @param {string} body @param {boolean} [pictures] */
export function pointOf(body, pictures = false) {
  for (let i = POINTS.length - 1; i > 0; i -= 1) if (new RegExp(POINTS[i].match, 'i').test(body)) return i + 1;
  return pictures ? EXAMPLES_AT : 1;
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
