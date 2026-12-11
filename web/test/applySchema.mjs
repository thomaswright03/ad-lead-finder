import { SCHEMA_SQL, SCHEMA_VERSION } from '../lib/schemaSql.js';

// The database tests run in several processes at once against one throwaway database. Applying the
// schema while another process is mid-query takes table locks that can deadlock with it (CI saw
// "deadlock detected"), so the schema is applied the way the app does it (lib/schema.js): once per
// version, under the shared advisory lock, and skipped when someone already applied this version.
/** @param {any} sql a postgres.js client */
export async function applySchema(sql) {
  await sql.begin(async (/** @type {any} */ tx) => {
    await tx`select pg_advisory_xact_lock(72024001)`;
    const [made] = await tx`select to_regclass('bot_settings') is not null as ok`;
    const [done] = made?.ok ? await tx`select value from bot_settings where key = 'schema_version'` : [];
    if (done?.value === SCHEMA_VERSION) return;
    await tx.unsafe(SCHEMA_SQL);
    await tx`insert into bot_settings (key, value) values ('schema_version', ${SCHEMA_VERSION})
             on conflict (key) do update set value = excluded.value`;
  });
}
