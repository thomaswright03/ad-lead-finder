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
    // Key kept for saved Bottleneck history; the question changed 2026-12-13 (Thomas: "investing in
    // advertising. How's that going?"). The old wording still matches for older conversations.
    label: 'How are the ads going?',
    what: 'Text 2 of "I know them": saw them on social media investing in advertising, how is it going',
    next: 'answered',
    match: 'investing in advertising|invirtiendo en publicidad|been in business|in business for|llevan en el negocio|tiempo llevan',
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
    what: 'The three example flyers, asking which one they like',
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
// The Facebook ad campaign (Thomas, 2026-12-12): text 1 is a picture of their own Facebook ad, "Hey, is
// this your facebook ad?"; on a yes the fixed offer asks to send a few; on a yes to that, the examples.
// After that it is the same order chat, so the later points are the same as above.
const same = (/** @type {string} */ key) => /** @type {(typeof POINTS)[number]} */ (POINTS.find((p) => p.key === key));
export const AD_POINTS = [
  { key: 'ask', label: 'Is this your ad?', what: 'Text 1: a picture of their own Facebook ad, asking if it is theirs', next: 'answered', match: '' },
  {
    key: 'offer',
    label: 'Asked to send examples',
    what: 'They said yes: "That ad would really grab attention with some animated words on it. I make animated flyers for businesses. Mind if I send you a few examples?"',
    next: 'answered',
    match: same('offer').match,
  },
  same('examples'),
  same('work'),
  same('email'),
  same('pack'),
].map((p) => ({ ...p, warm: false }));

// Facebook Campaign 2.0 (Thomas, 2026-12-14): the same text 1 (a Craigslist lead's names Craigslist); on a
// yes, text 2 is one example video and "Would this be a good phone number to put on it?"; then the order chat.
export const AD2_POINTS = [
  {
    key: 'ask',
    label: 'Is this your ad?',
    what: 'Text 1: a picture of their own Facebook (or Craigslist) ad (a Google Maps lead: words only), asking if it is theirs',
    next: 'answered',
    match: '',
  },
  {
    key: 'examples',
    label: 'Example + "good number?"',
    what: 'They said yes: "I want to make this ad pop for you. I make animated flyers for businesses, here\'s an example. I\'d love to make one for you and your business. Would this be a good phone number to put on it?" with one example video',
    next: 'answered',
    match: `phone number to put on|n[uú]mero de tel[eé]fono para ponerle|${same('examples').match}`,
  },
  same('work'),
  same('email'),
  same('pack'),
].map((p) => ({ ...p, warm: false }));

// Facebook Campaign 3.0 (Thomas, 2026-12-14): the same text 1; on a yes, nothing until three sample flyers made
// for their business are ready (no "making something for you" text since 7 PM that day); then the order chat.
export const AD3_POINTS = [
  {
    key: 'ask',
    label: 'Is this your ad?',
    what: 'Text 1: a picture of their own Facebook (or Craigslist) ad (a Google Maps lead: words only), asking if it is theirs',
    next: 'answered',
    match: '',
  },
  {
    key: 'examples',
    label: 'Their 3 sample flyers',
    what: '"I made this flyer for you. Which of the 3 do you like best?" with three flyers made for their business, stamped SAMPLE',
    next: 'answered',
    match: 'made this flyer for you|le hice este volante|a few i.ve made for other|unos que hice para otros',
  },
  same('work'),
  same('email'),
  same('pack'),
].map((p) => ({ ...p, warm: false }));

// Facebook Campaign 6.0 (Thomas, 2026-12-31): the same text 1; on a yes, his recorded
// voice message at once, then the order chat in words only. Key 'examples' is the point where the offer is made.
export const AD6_POINTS = [
  AD3_POINTS[0],
  {
    key: 'examples',
    label: 'Your voice message',
    what: 'They said yes: your recorded voice message, at once, with "Want me to make an animated flyer for your business?" (in Spanish: the offer in words)',
    next: 'answered',
    match: 'want me to make (an animated flyer|one) for your business|quiere que le haga uno para su negocio',
    warm: false,
  },
  ...AD3_POINTS.slice(2),
];

/** The text campaigns, each with its own funnel and Bottleneck history on Results. 'warm' is the usual one. */
export const CAMPAIGNS = [
  { key: 'warm', label: 'Is this COMPANY?', what: '"Is this COMPANY NAME?", a short chat about their business, then the examples', points: POINTS },
  { key: 'fbad', label: 'Facebook ad', what: 'A picture of their own Facebook ad, "Is this your facebook ad?", then the examples', points: AD_POINTS },
  {
    key: 'fbad2',
    label: 'Facebook Campaign 2.0',
    what: 'A picture of their own ad, "Is this your facebook (or Craigslist) ad?", then one example and "Would this be a good phone number to put on it?"',
    points: AD2_POINTS,
  },
  {
    key: 'fbad3',
    label: 'Facebook Campaign 3.0',
    what: 'A picture of their own ad, "Is this your facebook (or Craigslist) ad?", then three sample flyers made for their business',
    points: AD3_POINTS,
  },
  {
    key: 'fbad5',
    label: 'Facebook Campaign 5.0',
    what: 'The same as 3.0 (their ad, "Is this your facebook (or Craigslist) ad?", then three sample flyers made for their business)',
    points: AD3_POINTS,
  },
  {
    key: 'fbad6',
    label: 'Facebook Campaign 6.0',
    what: 'The same first text as 5.0, then your recorded voice message the moment they say yes, then texts in words only (no sample flyers); Auto Send sends it',
    points: AD6_POINTS,
  },
];
/** The campaign for a key from a link or form; anything unknown is the usual one. @param {unknown} key */
export const campaignOf = (key) => CAMPAIGNS.find((c) => c.key === key) || CAMPAIGNS[0];
/** The point (counted from 1) of the examples in a campaign's points. @param {{ key: string }[]} points */
export const examplesAt = (points) => points.findIndex((p) => p.key === 'examples') + 1;
/** The warm-up points of a campaign (counted from 1). @param {{ warm?: boolean }[]} points */
export const warmAt = (points) => points.flatMap((p, i) => (p.warm ? [i + 1] : []));

const NUDGES = [
  ['followup1', 'First nudge', 'Sent after 23 hours with no answer'],
  ['followup2', 'Last nudge', 'Sent 3 days after the first nudge'],
];

/** The point (counted from 1) of the examples: a text with pictures and no other words of a point is there. */
export const EXAMPLES_AT = POINTS.findIndex((p) => p.key === 'examples') + 1;
/** The warm-up points, counted from 1: only leads that got the warm-up count there. */
export const WARM_AT = POINTS.flatMap((p, i) => (p.warm ? [i + 1] : []));

/** Which point (counted from 1) one of our texts belongs to. `pictures`: our examples went with it
 * (not the picture of their own ad). @param {string} body @param {boolean} [pictures] @param {{ key: string, match: string }[]} [points] */
export function pointOf(body, pictures = false, points = POINTS) {
  for (let i = points.length - 1; i > 0; i -= 1) if (new RegExp(points[i].match, 'i').test(body)) return i + 1;
  return pictures ? examplesAt(points) : 1;
}

/** @param {number} a @param {number} b */
export const share = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '–');

/**
 * The rows the page shows, from the counted rows.
 * `points`: the campaign's points (CAMPAIGNS).
 * @param {{ texted: number, links: number, paid: number,
 *   steps: { step: number, reached: number, answered: number, stopped: number, optouts?: number, sample: string | null }[],
 *   nudges: { kind: string, sent: number, answered: number, sample: string | null }[] }} counted
 */
export function shapeSteps({ texted, links, paid, steps, nudges }, points = POINTS) {
  const rows = points.map((p, i) => {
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
