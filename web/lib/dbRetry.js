// Made by scripts/sync-shared.mjs from shared/dbRetry.js at the top of the repository. Do not edit here:
// change shared/dbRetry.js and run `node scripts/sync-shared.mjs`. A test fails when this copy differs.
// Now and then a new connection to the database hangs on the way and never opens, while the next one
// opens in a quarter of a second. One such connection was enough to refuse a sign-in and to lose a
// text (2026-12-31), because the app gave up after a single try.

/** Seconds a new connection gets to open. Normal is about 0.25. */
export const CONNECT_SECONDS = 4;
/** Connections tried for one query: 12 s in all, under the 15 s Twilio waits for our answer. */
export const CONNECT_TRIES = 3;

/**
 * Makes a postgres.js client try a new connection when one never opened. Only that case is tried
 * again: the query was not sent yet, so nothing can happen twice. This covers `sql.begin` too, whose
 * "begin" is a query like any other.
 * @template T
 * @param {T} client what postgres() returned
 * @returns {T}
 */
export function retryConnecting(client) {
  // postgres.js has no option for this, so it is added where every query starts (Query.handle).
  const proto = Object.getPrototypeOf(/** @type {any} */ (client)`select 1`);
  if (proto.retriesConnecting) return client;
  proto.retriesConnecting = true;
  const handle = proto.handle;
  proto.handle = /** @this {any} */ function () {
    if (!this.executed) {
      const reject = this.reject;
      let tries = 1;
      this.reject = (/** @type {any} */ e) => {
        if (e?.code !== 'CONNECT_TIMEOUT' || tries >= CONNECT_TRIES) return reject(e);
        tries += 1;
        console.warn(`database: a connection did not open in ${CONNECT_SECONDS} s, try ${tries} of ${CONNECT_TRIES}`);
        this.handler(this);
      };
    }
    return handle.call(this);
  };
  return client;
}
