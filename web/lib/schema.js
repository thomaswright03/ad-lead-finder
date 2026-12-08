import { sql } from './db';
import { SCHEMA_SQL, SCHEMA_VERSION } from './schemaSql.js';

// The database schema lives in one place: db/schema.sql (copied here as lib/schemaSql.js by
// scripts/sync-shared.mjs). This app applies it once per new version, on its first database use,
// in one transaction holding the advisory lock every part of the system uses (72024001, as in
// leadfinder/pgstore.py and site/lib/db.js), so two requests can never create the same table at
// the same moment. Pages never run "create table" themselves.
const SCHEMA_LOCK = 72024001;   // the same number in leadfinder/pgstore.py and site/lib/db.js

let ready;
export function ensureSchema() {
  return (ready ??= (async () => {
    const [has] = await sql`select to_regclass('bot_settings') is not null as ok`;
    if (has?.ok) {
      const [row] = await sql`select value from bot_settings where key = 'schema_version'`;
      if (row?.value === SCHEMA_VERSION) return;
    }
    await sql.begin(async (tx) => {
      await tx`set local lock_timeout = '30s'`;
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
