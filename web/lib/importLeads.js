// Turns a pasted list or a CSV file into leads. Pure, so it can be tested without a database.
// Accepts a header row (business/name/company, phone/number, city, trade/type) or no header at all,
// in which case the phone is whichever field looks like one and the business is the first other field.

const PHONE = /^\s*(?:\+?1[\s.-]*)?\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}\s*$/;

/** One line of CSV (commas or tabs, "quoted, fields" allowed) -> fields. */
export function splitLine(line) {
  const sep = line.includes('\t') ? '\t' : ',';
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"' && !cur.trim()) quoted = true;
    else if (c === sep) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out.map((f) => f.trim());
}

const COLUMNS = {
  business: /^(business|business name|company|company name|name)$/i,
  phone: /^(phone|phone number|number|cell|mobile|tel|telephone)$/i,
  city: /^(city|town|location|area)$/i,
  trade: /^(trade|type|category|industry|service)$/i,
};

function digits(phone) {
  const m = String(phone || '')
    .replace(/\D/g, '')
    .match(/^1?(\d{10})$/);
  return m ? m[1] : null;
}

/** text -> { rows: [{ business, phone: '602-555-0123', digits, city, trade }], skipped: [{ line, why }] } */
export function parseList(text) {
  const lines = String(text || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const rows = [];
  const skipped = [];
  const seen = new Set();
  /** @type {Record<string, number> | null} */
  let map = null;
  if (lines.length) {
    const head = splitLine(lines[0]);
    if (!head.some((f) => PHONE.test(f)) && head.some((f) => COLUMNS.phone.test(f))) {
      map = {};
      for (const [key, re] of Object.entries(COLUMNS)) map[key] = head.findIndex((f) => re.test(f));
      lines.shift();
    }
  }
  for (const line of lines) {
    const f = splitLine(line);
    let business;
    let phone;
    let city;
    let trade;
    if (map) {
      [business, phone, city, trade] = ['business', 'phone', 'city', 'trade'].map((k) => (map[k] >= 0 ? f[map[k]] : '') || '');
    } else {
      const at = f.findIndex((x) => PHONE.test(x));
      phone = at >= 0 ? f[at] : '';
      [business = '', city = '', trade = ''] = f.filter((x, i) => i !== at && x);
    }
    const d = digits(phone);
    if (!d) {
      skipped.push({ line, why: 'no 10-digit phone number' });
      continue;
    }
    if (!business) {
      skipped.push({ line, why: 'no business name' });
      continue;
    }
    if (seen.has(d)) {
      skipped.push({ line, why: 'same number twice in this list' });
      continue;
    }
    seen.add(d);
    rows.push({
      business: business.slice(0, 200),
      digits: d,
      phone: `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`,
      city: city.slice(0, 100) || null,
      trade: trade.slice(0, 100) || null,
    });
  }
  return { rows, skipped };
}
