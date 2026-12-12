// Training (Thomas, 2026-12-12): the pure half, with no database, so the tests can run it.
// The owner reads one real text from a lead, the texts before it and what the bot answered, and
// types what he would have sent. The bot (leadfinder/textbot.py training_for) learns his way of
// answering from a few of these. What is saved is a cleaned copy: no phone numbers, emails, links
// or the business's own name, so nothing about one lead can leak into another lead's texts.

/** How many earlier texts are kept with an example: enough to see where the chat was. */
export const BEFORE_KEPT = 6;
/** The longest text kept, in characters. Texts are short; this only stops a pasted essay. */
export const TEXT_MAX = 600;
/** The longest reply the owner can save: about two text messages. */
export const MINE_MAX = 480;
/** How many saved examples the page lists. */
export const LIST_MAX = 60;

// Our texts that already showed the examples (the same words as textbot.SHOWED_EXAMPLES and the
// "examples" step in lib/textStepsRules.js).
const SHOWED = /which of these|do you like best|sticks? out|stands? out|cu[aá]l de est[oa]s|llama la atenci[oó]n/i;
const SPANISH = /\b(s[ií]|gracias|hola|qu[eé]|c[oó]mo|cu[aá]nto|usted|empresa|negocio|a[nñ]os|meses|bueno|tambi[eé]n|porque|por qu[eé]|est[aá]|tenemos|somos)\b|[¿¡ñ]/gi;

const escape = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A text with the private bits taken out: phone numbers, emails, links (pay links carry an order's
 * key) and the business's name, which becomes "[business]". Spaces are tidied and it is cut to `max`.
 * @param {string | null | undefined} text
 * @param {{ business?: string, max?: number }} [o]
 */
export function scrub(text, { business = '', max = TEXT_MAX } = {}) {
  let s = String(text || '');
  s = s.replace(/https?:\/\/\S+|\bwww\.\S+/gi, '[link]');
  s = s.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]');
  s = s.replace(/(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, '[number]');
  s = s.replace(/\d{7,}/g, '[number]');
  const name = String(business || '').trim();
  if (name.length >= 3) {
    // The whole name, and the name without a closing LLC / Inc / Co, the way people write it.
    const short = name.replace(/[,.]?\s+(llc|l\.l\.c\.|inc\.?|co\.?|corp\.?|company|ltd\.?)$/i, '').trim();
    for (const n of [name, short].filter((x, i, a) => x.length >= 3 && a.indexOf(x) === i)) s = s.replace(new RegExp(escape(n), 'gi'), '[business]');
  }
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/**
 * True while an "I know them" chat was still in its warm-up when the bot answered: the lead got the
 * intro and none of our texts so far showed the three examples (textbot.warming, in JavaScript).
 * @param {{ direction: string, body: string, pictures?: any }[]} texts oldest first, up to the lead's text
 * @param {boolean} intro
 */
export function wasWarm(texts, intro) {
  if (!intro) return false;
  return !texts.some((t) => t.direction === 'out' && (hasPictures(t.pictures) || SHOWED.test(t.body || '')));
}

/** @param {any} p */
// Our examples only: the picture of their own ad on text 1 of the Facebook ad campaign is not one.
const hasPictures = (/** @type {any} */ p) => {
  const list = Array.isArray(p) ? p : p && p !== 'null' ? [p] : [];
  return list.some((x) => !String(x).includes('/api/adpic/'));
};

/** True when the lead's own texts read as Spanish (a rough count, like textbot's is_spanish). @param {string} said */
export function looksSpanish(said) {
  const words = String(said || '')
    .split(/\s+/)
    .filter(Boolean).length;
  const hits = (String(said || '').match(SPANISH) || []).length;
  return words > 0 && hits >= Math.max(1, Math.ceil(words / 6));
}

/**
 * The example as it is saved: the lead's texts since our last one ("said"), up to BEFORE_KEPT texts
 * before those ("before"), and what the bot answered, each cleaned.
 * @param {{ direction: string, body: string, pictures?: any }[]} texts the conversation, oldest first, ending with the text the bot answered
 * @param {string} botSaid
 * @param {{ business?: string, intro?: boolean }} [o]
 */
export function shapeExample(texts, botSaid, { business = '', intro = false } = {}) {
  let cut = texts.length;
  while (cut > 0 && texts[cut - 1].direction === 'in') cut -= 1;
  const theirs = texts.slice(cut);
  const earlier = texts.slice(Math.max(0, cut - BEFORE_KEPT), cut);
  const said = theirs
    .map((t) => scrub(t.body, { business }))
    .filter(Boolean)
    .join('\n');
  return {
    before: earlier.map((t) => [
      t.direction === 'in' ? 'in' : 'out',
      `${scrub(t.body, { business })}${t.direction === 'out' && hasPictures(t.pictures) ? ' [examples sent with this text]' : ''}`,
    ]),
    said,
    bot_said: scrub(botSaid, { business }),
    stage: wasWarm(texts, intro) ? 'warm' : 'order',
    spanish: looksSpanish(theirs.map((t) => t.body).join(' ')),
  };
}

/**
 * What the owner typed, ready to save, or an error in plain words.
 * @param {FormDataEntryValue | null} raw
 * @param {string} [business]
 * @returns {{ mine: string } | { error: string }}
 */
export function readMine(raw, business = '') {
  const typed = String(raw || '').trim();
  if (!typed) return { error: 'Type what you would have sent, or tap Skip.' };
  if (typed.length > MINE_MAX) return { error: `Keep it under ${MINE_MAX} characters, about two texts.` };
  return { mine: scrub(typed, { business, max: MINE_MAX }) };
}

/** The stage in words, for the page. @param {string} stage */
export const stageWords = (stage) => (stage === 'warm' ? 'Warm-up chat' : 'Order chat');
