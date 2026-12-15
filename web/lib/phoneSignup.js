// "Signed up on the phone" (Thomas, 2026-12-15): on the Messages page an owner or partner records an
// order a business agreed to on a call. It is the same unpaid order and pay link as "Wants to buy now"
// on the call card (lib/actions.js buyNow). When we made that business three SAMPLE flyers (Facebook
// Campaign 3.0, leadfinder/samples.py), the order names the one they picked (or all three for a
// 3-pack), and paying delivers that same flyer without the stamp: it is never made again.
// No database here, so the rules can be tested on their own (test/phoneSignup.test.mjs).

/** The samples text carries these addresses (lib/samples.js sampleUrl). */
export const SAMPLE_MARK = '/api/sample/';

/** @type {[number, RegExp][]} */
// "One" counts only alone ("the second one" is not a 1); "right" and "left" are left out ("that's right").
const WORDS = [
  [1, /\b(1|1st|first|#\s*1|number\s*1|no\.?\s*1)\b|^\W*one\W*$/i],
  [2, /\b(2|2nd|two|second|#\s*2|number\s*2|no\.?\s*2|middle)\b/i],
  [3, /\b(3|3rd|three|third|#\s*3|number\s*3|no\.?\s*3|last)\b/i],
];

/**
 * Which of the three samples they said they liked, from the texts after the samples went out: their
 * newest reply that names exactly one of them ("the 2nd one", "middle", "#3"). null when nothing says,
 * or a reply names more than one. A guess the person on the phone confirms, never the final word.
 * @param {{ direction: string, body?: string | null, pictures?: string[] | null }[]} msgs oldest first
 * @returns {1 | 2 | 3 | null}
 */
export function guessPick(msgs) {
  const at = msgs.findLastIndex((m) => m.direction === 'out' && (m.pictures || []).some((p) => String(p).includes(SAMPLE_MARK)));
  if (at < 0) return null;
  const replies = msgs.slice(at + 1).filter((m) => m.direction === 'in' && m.body);
  for (const m of replies.reverse()) {
    // Phone numbers, prices and times are not picks.
    const text = String(m.body)
      .replace(/[$]?\d[\d\s().:-]{3,}\d/g, ' ')
      .replace(/\b(all|any|every)\s+(3|three|of them)\b/gi, ' ');
    const named = WORDS.filter(([, re]) => re.test(text)).map(([n]) => n);
    if (named.length === 1) return /** @type {1 | 2 | 3} */ (named[0]);
  }
  return null;
}

/**
 * Which samples an order is bought from: [n] for a single Animated flyer, all three for the 3-pack,
 * [] for an order not made from samples. `kept` are the samples still kept for this lead.
 * @param {{ package: string, sample: string, kept: number[] }} a
 * @returns {{ samples: number[], error?: undefined } | { samples?: undefined, error: string }}
 */
export function samplesFor({ package: pkg, sample, kept }) {
  if (!sample || sample === 'none') return { samples: [] };
  if (!kept.length) return { error: 'Their sample flyers are no longer kept. Pick "Make a new one" instead.' };
  if (pkg === 'animated-3') {
    if (kept.length < 3) return { error: 'Not all three of their samples are kept, so the 3-pack cannot come from them.' };
    return { samples: [1, 2, 3] };
  }
  if (pkg !== 'animated') return { error: 'Their samples are Animated flyers: pick 1 Animated flyer or the 3-pack.' };
  const n = Number(sample);
  if (![1, 2, 3].includes(n)) return { error: 'Pick which of their three samples they want.' };
  if (!kept.includes(n)) return { error: `Sample ${n} is no longer kept. Pick another, or "Make a new one".` };
  return { samples: [n] };
}
