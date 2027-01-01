// The Bottleneck page's sums (Thomas, 2026-12-11): from new leads a day down to dollars a month,
// and which number is holding the money back. Pure, so the page and the tests share it.
import { PRICE_LIST } from './prices.js';

/** The starting guesses. They are placeholders until real numbers are typed in. */
export const START = { leads: 20, texts: 20, perSale: 25, price: (PRICE_LIST.packages.find((p) => p.id === 'animated') || PRICE_LIST.packages[0]).full, goal: 10000 };

/** What each number may be: [least, most on the slider, step]. A typed number may go past the slider. */
export const LIMITS = { leads: [1, 300, 1], texts: [1, 300, 1], perSale: [1, 200, 0.5], price: [5, 300, 1], goal: [500, 50000, 500] };

/** A typed value as a number above zero, else the fallback. @param {unknown} v @param {number} fallback */
export const positive = (v, fallback) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v));
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/** Saved numbers made safe: every field a number above zero, anything else the starting guess. @param {any} saved */
export const clean = (saved) => {
  const s = saved && typeof saved === 'object' ? saved : {};
  return {
    leads: positive(s.leads, START.leads),
    texts: positive(s.texts, START.texts),
    perSale: Math.max(1, positive(s.perSale, START.perSale)),
    price: positive(s.price, START.price),
    goal: positive(s.goal, START.goal),
  };
};

/**
 * Everything the page shows. A month is 30 days and each lead gets one "I know them" text, so the
 * texts that really go out are the smaller of leads a day and texts a day: that smaller one is the
 * bottleneck ('' when they match).
 * @param {{ leads: number, texts: number, perSale: number, price: number, goal: number }} n
 */
export function flow(n) {
  const { leads, texts, perSale, price, goal } = clean(n);
  const out = Math.min(leads, texts);
  const sales = out / perSale;
  const day = sales * price;
  const month = day * 30;
  /** @type {'' | 'leads' | 'texts'} */
  const pinch = leads < texts ? 'leads' : texts < leads ? 'texts' : '';
  const perUnit = (30 / perSale) * price;
  return {
    out,
    sales,
    day,
    month,
    pinch,
    /** Leads that never get a text, or texts that have no lead, each day. */
    idle: Math.abs(leads - texts),
    /** A month's money once the smaller of the two is raised to meet the other. */
    unlocked: Math.max(leads, texts) * perUnit,
    /** Leads and texts a day the goal takes at this price and texts per sale. */
    needed: Math.ceil(((goal / price) * perSale) / 30 - 1e-9),
    share: month / goal,
    reached: month >= goal,
    /** What one more of each adds to a month. More of the one that is not the limit adds nothing. */
    worth: {
      leads: pinch === 'texts' ? 0 : perUnit,
      texts: pinch === 'leads' ? 0 : perUnit,
      perSale: perSale > 1 ? out * 30 * price * (1 / Math.max(perSale - 1, 0.5) - 1 / perSale) : 0,
      price: sales * 30,
    },
  };
}

/** The one-tap spans for "use your real numbers": [days, button label, words for the note]. @type {[number, string, string][]} */
export const SPANS = [
  [1, 'Last day', 'the last day'],
  [7, 'Last week', 'the last 7 days'],
  [30, 'Last month', 'the last 30 days'],
  [365, 'Last year', 'the last 365 days'],
];

/**
 * Real counts turned into the page's numbers. `days` is how many days the counts really cover (the
 * span asked for, or fewer when the app has not had leads that long). A number with nothing behind
 * it is left out of `fill`, so the box keeps what it had, and the note says so.
 * @param {{ span: number, days: number, leads: number, intros: number, introSales: number, paid: number, revenue: number }} c
 * @returns {{ fill: Record<string, string>, note: string }}
 */
export function fromCounts(c) {
  const days = Math.max(1, Math.min(c.span, c.days || c.span));
  const words = SPANS.find(([d]) => d === c.span)?.[2] || `the last ${c.span} days`;
  const perDay = (/** @type {number} */ n) => String(Math.round((n / days) * 10) / 10);
  const s = (/** @type {number} */ n, /** @type {string} */ one, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
  /** @type {Record<string, string>} */
  const fill = {};
  const missing = [];
  if (c.leads > 0 && Number(perDay(c.leads)) > 0) fill.leads = perDay(c.leads);
  else missing.push('new leads per day (no new leads)');
  if (c.intros > 0 && Number(perDay(c.intros)) > 0) fill.texts = perDay(c.intros);
  else missing.push('texts per day (no "I know them" texts)');
  if (c.intros > 0 && c.introSales > 0) fill.perSale = String(Math.max(1, Math.round((c.intros / c.introSales) * 10) / 10));
  else missing.push(c.intros > 0 ? 'texts per sale (no sale to a business that got one yet)' : 'texts per sale');
  if (c.paid > 0 && c.revenue > 0) fill.price = (c.revenue / c.paid).toFixed(2);
  else missing.push('average price (no paid orders)');
  const over = days < c.span ? ` Your first lead came in ${s(days, 'day')} ago, so the per-day numbers are over ${s(days, 'day')}.` : '';
  const found = `In ${words}: ${s(c.leads, 'new lead')}, ${s(c.intros, '"I know them" text')}, ${s(c.introSales, 'sale')} to businesses that got one, ${s(c.paid, 'paid order')}${c.paid ? ` for ${dollars(c.revenue)}` : ''}.`;
  const kept = missing.length ? ` Left as they were: ${missing.join('; ')}.` : '';
  return { fill, note: `${found}${over}${kept}` };
}

/** Dollars: cents under $100, whole dollars above. @param {number} x */
export const dollars = (x) => `$${x.toLocaleString('en-US', { minimumFractionDigits: x < 100 ? 2 : 0, maximumFractionDigits: x < 100 ? 2 : 0 })}`;
/** A count: one decimal under 100 when it has one. @param {number} x */
export const count = (x) => x.toLocaleString('en-US', { maximumFractionDigits: x >= 100 ? 0 : 1 });

/**
 * The headline: what is holding the money back, in plain words.
 * @param {{ leads: number, texts: number, perSale: number, price: number, goal: number }} n
 * @returns {{ tone: 'bad' | 'ok', label: string, title: string, text: string }}
 */
export function verdict(n) {
  const c = clean(n);
  const f = flow(c);
  const goal = dollars(c.goal).replace(/\.00$/, '');
  const name = f.pinch === 'leads' ? 'New leads per day' : 'Texts sent per day';
  if (f.reached)
    return {
      tone: 'ok',
      label: 'Goal covered',
      title: `Nothing is holding back ${goal} a month.`,
      text: `These numbers bring in ${dollars(f.month)} a month.${f.pinch ? ` The tightest spot is still ${name.toLowerCase()}.` : ''}`,
    };
  if (f.pinch === 'leads')
    return {
      tone: 'bad',
      label: 'Bottleneck',
      title: `${name} is capping you at ${dollars(f.month)} a month.`,
      text: `You can send ${count(c.texts)} texts a day but only ${count(c.leads)} leads come in, so ${count(f.idle)} texts a day never go out. Getting leads up to ${count(c.texts)} a day lifts you to ${dollars(f.unlocked)} a month.`,
    };
  if (f.pinch === 'texts')
    return {
      tone: 'bad',
      label: 'Bottleneck',
      title: `${name} is capping you at ${dollars(f.month)} a month.`,
      text: `${count(c.leads)} leads come in each day but only ${count(c.texts)} get a text, so ${count(f.idle)} leads a day sit untouched. Texting all of them lifts you to ${dollars(f.unlocked)} a month.`,
    };
  return {
    tone: 'ok',
    label: 'No pinch',
    title: `Leads and texts are matched at ${count(f.out)} a day.`,
    text: `That brings in ${dollars(f.month)} a month. To earn more, raise leads and texts together, bring texts per sale down, or raise the price. The goal takes ${count(f.needed)} of each a day.`,
  };
}

/** The promo and website prices, for the price picker, read from the one price list (prices.json). @type {[string, number][]} */
export const PRICES = [
  ...PRICE_LIST.packages.map((p) => /** @type {[string, number]} */ ([`${p.name} with code`, p.promo])),
  ...PRICE_LIST.packages.map((p) => /** @type {[string, number]} */ ([`${p.name}, website price`, p.full])),
];
