/**
 * Facebook Ad Library IDs out of pasted text ("Library ID: 1046087111096518", a link with ?id=, or bare
 * numbers). The list may start with the search that showed them and a bar ("Gilbert AZ|123...,456..."):
 * that search names the lead's town.
 * @param {string} text
 * @returns {{ ids: string[], foundBy: string }}
 */
export function parseAdIds(text) {
  const raw = String(text || '');
  const bar = raw.indexOf('|');
  const head = bar > 0 && bar <= 80 && !/\d{12,}/.test(raw.slice(0, bar)) ? raw.slice(0, bar).trim() : '';
  const body = head ? raw.slice(bar + 1) : raw;
  const ids = [...new Set(body.match(/(?<!\d)\d{12,20}(?!\d)/g) || [])];
  return { ids, foundBy: head.replace(/[^\w ,.&'-]/g, '').slice(0, 80) };
}
