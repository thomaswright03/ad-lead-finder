// The daily first-text ceiling's number rules, kept apart from the database (lib/firstCap.js).
export const DEFAULT_CAP = 100;
export const MAX_CAP = 2000;

/** @param {unknown} value */
export const readCap = (value) => {
  const n = Math.floor(Number(String(value ?? '').trim()));
  return Number.isFinite(n) && n >= 1 && String(value ?? '').trim() !== '' ? Math.min(n, MAX_CAP) : DEFAULT_CAP;
};
