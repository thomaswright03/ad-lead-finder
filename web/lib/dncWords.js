// The National Do Not Call Registry check, the parts with no database in them (so they can be
// tested, and so the browser can use them). The registry's lists are far too big to upload or
// store: one area code is hundreds of thousands of numbers. So the list is read in the browser,
// on the computer it was downloaded to, and only the leads' own numbers found in it are saved.

/** The rule: the registry must be checked at least once every 31 days. */
export const MAX_AGE_DAYS = 31;
/** A file only counts as "the list for this area code" with at least this many of its numbers. */
const MIN_PER_AREA_CODE = 1000;

/**
 * Reads lines of a registry download. Both of its shapes are understood: the text file
 * ("602,5550123", one number per line) and the XML one (<ac val='602'> then <ph val='5550123'/>).
 * `acc` is carried from chunk to chunk: { perArea: Map(area code -> count), found: Set, lines, ac }.
 * `wanted` is the set of ten-digit numbers we care about (the leads).
 */
export function scanLines(lines, wanted, acc) {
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
      if (ac && !(ph && ph.index < ac.index)) acc.ac = ac[1];
      if (ph && acc.ac) ten = acc.ac + ph[1];
      if (ac) acc.ac = ac[1];
    }
    if (!ten) continue;
    acc.lines += 1;
    const area = ten.slice(0, 3);
    acc.perArea.set(area, (acc.perArea.get(area) || 0) + 1);
    if (wanted.has(ten)) acc.found.add(ten);
  }
  return acc;
}

export const newScan = () => ({ perArea: new Map(), found: new Set(), lines: 0, ac: null });

/** The area codes a scan really covered: enough numbers to be that area code's whole list. */
export const coveredAreas = (acc) =>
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
