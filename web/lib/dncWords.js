// The National Do Not Call Registry check, the parts with no database in them (so they can be
// tested, and so the browser can use them). A registry download is millions of lines, so it is
// read in the browser and turned into one bit per possible number of each area code (1.25 MB per
// area code). Those bits are saved as the list in place until the next import replaces it
// (db/schema.sql, dnc_lists), and every lead's number, new ones included, is checked against them.

/** The rule: the registry must be checked at least once every 31 days. */
export const MAX_AGE_DAYS = 31;
/** A file only counts as "the list for this area code" with at least this many of its numbers. */
const MIN_PER_AREA_CODE = 1000;
/** One bit for each seven-digit number of an area code. */
export const AREA_BYTES = 10_000_000 / 8;

/**
 * Reads lines of a registry download. Both of its shapes are understood: the text file
 * ("602,5550123", one number per line) and the XML one (<ac val='602'> then <ph val='5550123'/>).
 * `acc` is carried from chunk to chunk: { perArea: Map(area code -> count), bits: Map(area code ->
 * Uint8Array), lines, ac }. Bit n of an area code (byte n >> 3, value 1 << (n & 7), the order
 * Postgres get_bit uses) is set when the number area + n is on the list.
 * @param {Iterable<string>} lines
 * @param {Scan} acc
 */
export function scanLines(lines, acc) {
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    let ten = null;
    const flat = line.match(/^(\d{3})[,\s-]?(\d{3})-?(\d{4})$/);
    if (flat) ten = flat[1] + flat[2] + flat[3];
    else {
      const ac = line.match(/<ac\s+val\s*=\s*['"](\d{3})['"]/i);
      const ph = line.match(/<ph\s+val\s*=\s*['"](\d{7})['"]/i);
      // "<ph .../></ac><ac val='480'>": the number belongs to the area code before it.
      if (ac && !(ph && (ph.index ?? 0) < (ac.index ?? 0))) acc.ac = ac[1];
      if (ph && acc.ac) ten = acc.ac + ph[1];
      if (ac) acc.ac = ac[1];
    }
    if (!ten) continue;
    acc.lines += 1;
    const area = ten.slice(0, 3);
    let bits = acc.bits.get(area);
    if (!bits) acc.bits.set(area, (bits = new Uint8Array(AREA_BYTES)));
    const n = Number(ten.slice(3));
    if (bits[n >> 3] & (1 << (n & 7))) continue; // the same number twice counts once
    bits[n >> 3] |= 1 << (n & 7);
    acc.perArea.set(area, (acc.perArea.get(area) || 0) + 1);
  }
  return acc;
}

/** @typedef {{ perArea: Map<string, number>, bits: Map<string, Uint8Array>, lines: number, ac: string | null }} Scan */
/** @returns {Scan} */
export const newScan = () => ({ perArea: new Map(), bits: new Map(), lines: 0, ac: null });

/** True when this ten-digit number is in the bits read for its area code. */
export const inScan = (/** @type {Scan} */ acc, /** @type {string} */ ten) => {
  const bits = acc.bits.get(ten.slice(0, 3));
  const n = Number(ten.slice(3));
  return Boolean(bits && bits[n >> 3] & (1 << (n & 7)));
};

/** The area codes a scan really covered: enough numbers to be that area code's whole list. */
export const coveredAreas = (/** @type {Scan} */ acc) =>
  [...acc.perArea]
    .filter(([, n]) => n >= MIN_PER_AREA_CODE)
    .map(([area]) => area)
    .sort();

/**
 * Where one number stands. `row` is its saved check ({ listed, checked_at }) or nothing.
 *   'listed'    on the registry at the last check
 *   'clear'     not on it, checked within 31 days
 *   'stale'     last check is older than 31 days
 *   'unchecked' never checked (its area code was in no list read so far)
 */
/** @param {{ listed: boolean, checked_at: string | Date } | null | undefined} row */
export function dncState(row, now = new Date()) {
  if (!row) return 'unchecked';
  if ((now.getTime() - new Date(row.checked_at).getTime()) / 86400000 > MAX_AGE_DAYS) return 'stale';
  return row.listed ? 'listed' : 'clear';
}

export const DNC_WHY = {
  listed: 'This number is on the National Do Not Call Registry.',
  stale: 'This number was last checked against the National Do Not Call Registry more than 31 days ago.',
  unchecked: 'This number has not been checked against the National Do Not Call Registry.',
};
