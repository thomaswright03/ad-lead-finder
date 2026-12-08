// A logged fallback for reads that must not break a page: the page carries on with the
// fallback value, and the failure still shows up in the Vercel logs, named.
export const logged = (what, fallback) => (e) => {
  console.error(`${what} failed:`, e?.message || e);
  return fallback;
};
