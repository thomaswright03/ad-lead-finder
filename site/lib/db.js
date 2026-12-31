import postgres from 'postgres';
import { CONNECT_SECONDS, retryConnecting } from './dbRetry.js';
import { SCHEMA_SQL, SCHEMA_VERSION } from './schemaSql.js';

// Orders go to the same Neon database the calling app uses when DATABASE_URL is set.
// Without it (running on your own computer) they are saved as files under site/data.
export const dbOn = () => Boolean(process.env.DATABASE_URL);

const g = globalThis;
export const sql = dbOn()
  ? // Fails fast when the database is down (4 s to connect, 3 tries, a quarter second between tries), as in the calling app.
    // One connection per server copy: the free database takes only 20 in all (see web/lib/db.js).
    (g.__siteSql ??
    (g.__siteSql = retryConnecting(
      postgres(process.env.DATABASE_URL || '', {
        prepare: false,
        max: 1,
        idle_timeout: 5,
        max_lifetime: 5 * 60,
        connection: { idle_session_timeout: 60_000, statement_timeout: 30_000, jit: 'off' }, // as in web/lib/db.js
        onnotice: () => {},
        connect_timeout: CONNECT_SECONDS,
        backoff: () => 0.25,
      }),
    )))
  : null;

// The database schema lives in one place: db/schema.sql (copied here as lib/schemaSql.js by
// scripts/sync-shared.mjs). This site applies it once per new version, on its first database use,
// in one transaction holding the advisory lock every part of the system uses (72024001, as in
// leadfinder/pgstore.py and web/lib/schema.js), so two requests can never create the same table
// at the same moment. Pages never run "create table" themselves.
const SCHEMA_LOCK = 72024001;
let ready;
export function tables() {
  return (ready ??= (async () => {
    const [has] = await sql`select to_regclass('bot_settings') is not null as ok`;
    if (has?.ok) {
      const [row] = await sql`select value from bot_settings where key = 'schema_version'`;
      if (row?.value === SCHEMA_VERSION) return;
    }
    // A limited login (see SECURITY.md, "Separate database logins") cannot create tables and does not try:
    // the migrate workflow applies the schema with the owner's login.
    const [priv] = await sql`select has_schema_privilege('public', 'create') as can`;
    if (!priv?.can) {
      console.warn('Database schema differs from this version, and this login cannot change it: run the "Apply database schema" workflow.');
      return;
    }
    await sql.begin(async (tx) => {
      await tx`set local lock_timeout = '30s'`;
      await tx`set local statement_timeout = 0`; // a schema change may take longer than a page's query
      await tx`select pg_advisory_xact_lock(${SCHEMA_LOCK})`;
      await tx.unsafe(SCHEMA_SQL);
      await tx`insert into bot_settings (key, value) values ('schema_version', ${SCHEMA_VERSION})
               on conflict (key) do update set value = excluded.value`;
    });
  })().catch((e) => {
    ready = undefined;
    console.error('Database schema not applied:', e.message);
    throw e;
  }));
}
