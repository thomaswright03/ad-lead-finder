// Applies db/schema.sql with the database OWNER's login and gives the limited logins their rights.
//
//   MIGRATE_DATABASE_URL=postgresql://owner:...@host/db node scripts/migrate.mjs
//
// Run by .github/workflows/migrate.yml (on every change to db/schema.sql, and by hand). The apps and
// the scheduled jobs use limited logins that cannot create, change or drop a table (so one broken
// part cannot take the whole database); they notice they are limited and leave the schema alone.
// Set the logins up once: see SECURITY.md, "Separate database logins". Safe to run again.
import { fileURLToPath } from 'node:url';
import postgres from '../web/node_modules/postgres/src/index.js';
import { SCHEMA_SQL, SCHEMA_VERSION } from '../web/lib/schemaSql.js';

const SCHEMA_LOCK = 72024001; // the same number as web/lib/schema.js, site/lib/db.js and leadfinder/pgstore.py

// What each limited login may do. A role that does not exist yet is skipped.
//  app_web     the calling app and the order site: read and write rows
//  app_jobs    the scheduled jobs (lead finder, text bot, flyer maker, screenshot reader): read and write
//              rows, but never the sign-in sessions, and only the code column of people (not password hashes)
//  app_backup  the nightly backup: read only
export const GRANTS = {
  app_web: [
    'grant usage on schema public to app_web',
    'grant select, insert, update, delete on all tables in schema public to app_web',
    'grant usage, select on all sequences in schema public to app_web',
  ],
  app_jobs: [
    'grant usage on schema public to app_jobs',
    'grant select, insert, update, delete on all tables in schema public to app_jobs',
    'grant usage, select on all sequences in schema public to app_jobs',
    'revoke all on sessions from app_jobs',
    'revoke all on owner_sessions from app_jobs',
    'revoke all on owner_devices from app_jobs',
    'revoke all on owner_codes from app_jobs',
    'revoke all on people from app_jobs',
    'grant select (key, code) on people to app_jobs',
    'revoke all on leaders from app_jobs',
  ],
  app_backup: [
    'grant usage on schema public to app_backup',
    'grant select on all tables in schema public to app_backup',
    'grant select on all sequences in schema public to app_backup',
  ],
};

/** @param {string} url the owner's connection string */
export async function migrate(url) {
  const sql = postgres(url, { prepare: false, max: 1, onnotice: () => {} });
  try {
    const done = [];
    await sql.begin(async (/** @type {any} */ tx) => {
      await tx`set local lock_timeout = '30s'`;
      await tx`select pg_advisory_xact_lock(${SCHEMA_LOCK})`;
      await tx.unsafe(SCHEMA_SQL);
      await tx.unsafe('revoke create on schema public from public'); // older Postgres lets every login create tables here
      await tx`insert into bot_settings (key, value) values ('schema_version', ${SCHEMA_VERSION})
               on conflict (key) do update set value = excluded.value`;
      const have = new Set((await tx`select rolname from pg_roles where rolname = any(${Object.keys(GRANTS)})`).map((/** @type {any} */ r) => r.rolname));
      for (const [role, statements] of Object.entries(GRANTS)) {
        if (!have.has(role)) continue;
        for (const s of statements) await tx.unsafe(s);
        done.push(role);
      }
    });
    return { version: SCHEMA_VERSION, granted: done };
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = process.env.MIGRATE_DATABASE_URL;
  if (!url) {
    console.error('Set MIGRATE_DATABASE_URL to the database owner login.');
    process.exit(1);
  }
  const r = await migrate(url);
  console.log(`Schema version ${r.version} applied. Logins given their rights: ${r.granted.join(', ') || 'none (the limited logins do not exist yet)'}.`);
}
