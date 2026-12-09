import test from 'node:test';
import assert from 'node:assert/strict';

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test(
  '/admin: with Twilio unset, "Texts to leads go out" is an Important row that is Down, and so is the overall status',
  { skip: !url && 'TEST_DATABASE_URL not set' },
  async () => {
    process.env.DATABASE_URL = url;
    process.env.APP_PASSWORD = 'test-only';
    for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) delete process.env[k];
    const { sql } = await import('../lib/db.js');
    const { localStatus } = await import('../lib/status.js');
    try {
      const s = await localStatus();
      const row = s.functions.find((f) => f.name === 'Texts to leads go out');
      assert.equal(row.tier, 'important');
      assert.equal(row.status, 'down');
      assert.match(row.detail, /TWILIO_ACCOUNT_SID/);
      assert.equal(s.overall, 'down');
    } finally {
      await sql.end();
    }
  },
);
