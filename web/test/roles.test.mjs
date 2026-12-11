// The limited database logins (SECURITY.md, "Separate database logins"): scripts/migrate.mjs gives them
// only the rights they need. Needs a throwaway Postgres whose user can create roles (TEST_DATABASE_URL).
import assert from 'node:assert/strict';
import test from 'node:test';
import postgres from 'postgres';
import { GRANTS, migrate } from '../../scripts/migrate.mjs';

// Runs in its own database so building the schema here never races the other test files.
const adminUrl = process.env.TEST_DATABASE_URL;
const url =
  adminUrl &&
  (() => {
    const u = new URL(adminUrl);
    u.pathname = '/roles_test_db';
    return u.toString();
  })();
const asLogin = (name) => {
  const u = new URL(/** @type {string} */ (url));
  u.username = name;
  u.password = 'test-password';
  return postgres(u.toString(), { max: 1, prepare: false, onnotice: () => {} });
};
/** @param {Promise<any>} p */
const refused = async (p) => {
  await assert.rejects(p, /permission denied|must be owner/);
};

test('app_web, app_jobs and app_backup get only their own rights', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  const admin = postgres(/** @type {string} */ (adminUrl), { max: 1, prepare: false, onnotice: () => {} });
  await admin.unsafe('drop database if exists roles_test_db with (force)');
  await admin.unsafe('create database roles_test_db');
  const owner = postgres(/** @type {string} */ (url), { max: 1, prepare: false, onnotice: () => {} });
  try {
    for (const role of Object.keys(GRANTS)) {
      await owner.unsafe(`drop owned by ${role}`).catch(() => {});
      await owner.unsafe(`drop role if exists ${role}`);
      await owner.unsafe(`create role ${role} login password 'test-password'`);
    }
    const done = await migrate(/** @type {string} */ (url));
    assert.deepEqual(done.granted.sort(), ['app_backup', 'app_jobs', 'app_web']);
    await owner`insert into people (key, name, code, pass_hash) values ('roles-test', 'Roles Test', 'RT1', 'secret-hash') on conflict (key) do nothing`;

    const web = asLogin('app_web');
    const jobs = asLogin('app_jobs');
    const backup = asLogin('app_backup');
    try {
      // The apps read and write rows, but cannot change the structure.
      await web`select count(*) from leads`;
      await web`select pass_hash from people where key = 'roles-test'`;
      await web`insert into sessions (id_hash, app, role, expires_at) values ('roles-test', 'app', 'owner', now() + interval '1 minute') on conflict do nothing`;
      await refused(web.unsafe('create table roles_probe (x int)'));
      await refused(web.unsafe('drop table lead_tags'));
      // The jobs read and write rows, but never see sign-in sessions or password hashes.
      await jobs`select count(*) from texts`;
      await jobs`select key, code from people where key = 'roles-test'`;
      await refused(jobs`select * from sessions`);
      for (const t of ['owner_sessions', 'owner_devices', 'owner_codes']) await refused(jobs.unsafe(`select * from ${t}`));
      await refused(jobs`select pass_hash from people`);
      await refused(jobs.unsafe('create table roles_probe (x int)'));
      // The backup only reads.
      await backup`select count(*) from leads`;
      await refused(backup`delete from lead_tags`);
      await refused(backup.unsafe('create table roles_probe (x int)'));
    } finally {
      await Promise.all([web.end({ timeout: 2 }), jobs.end({ timeout: 2 }), backup.end({ timeout: 2 })]);
    }
  } finally {
    await owner`delete from sessions where id_hash = 'roles-test'`;
    await owner`delete from people where key = 'roles-test'`;
    for (const role of Object.keys(GRANTS)) {
      await owner.unsafe(`drop owned by ${role}`).catch(() => {});
      await owner.unsafe(`drop role if exists ${role}`).catch(() => {});
    }
    await owner.end({ timeout: 2 });
    await admin.unsafe('drop database if exists roles_test_db with (force)').catch(() => {});
    await admin.end({ timeout: 2 });
  }
});
