import test from 'node:test';
import assert from 'node:assert/strict';

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('watchdog: a day whose two lead runs together fell short is emailed once, as one line', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql } = await import('../lib/db.js');
  const { watch } = await import('../lib/watchdog.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { phoenixDay } = await import('../lib/statusCore.js');
  try {
    await ensureSchema();
    const now = new Date();
    const day = phoenixDay(now.getTime() - 24 * 3600000); // yesterday in Phoenix: complete
    const at = (hhmm) => new Date(`${day}T${hhmm}:00Z`); // UTC times on that Phoenix day
    const ids = [];
    for (const [start, leads] of [
      ['13:20', 3],
      ['21:20', 4],
    ]) {
      const [r] = await sql`insert into job_runs (job, run_id, started_at, finished_at, result, leads, target, detail)
                            values ('daily-leads', 'wd-test', ${at(start)}, ${new Date(at(start).getTime() + 3600000)}, 'success', ${leads}, 20, ${`Saved ${leads} leads`}) returning id`;
      ids.push(r.id);
    }
    const sent = [];
    const res = await watch(now, async (m) => {
      sent.push(m);
      return true;
    });
    assert.equal(res.sent, true);
    const text = sent.map((m) => m.text).join('\n');
    assert.match(text, /yesterday its 2 runs saved 7 leads to call, below the daily target of 20\. Saved 4 leads/);
    assert.equal((text.match(/below the daily target/g) || []).length, 1);
    const marked = await sql`select count(*)::int as n from job_runs where id in ${sql(ids)} and alerted_at is not null`;
    assert.equal(marked[0].n, 2);
    // Told once: a second check sends nothing more about that day.
    const again = [];
    await watch(now, async (m) => {
      again.push(m);
      return true;
    });
    assert.ok(!again.some((m) => /below the daily target/.test(m.text)));

    // A texted screenshot left unread for over 2 hours in the run hours (11 AM Phoenix) is emailed once a day.
    await sql`delete from ad_shots`;
    await sql`insert into ad_shots (media_ids, created_at) values ('{1}', now() - interval '3 hours')`;
    const noon = new Date(`${phoenixDay(now)}T18:00:00Z`);
    const shots = [];
    await watch(noon, async (m) => {
      shots.push(m);
      return true;
    });
    assert.match(shots.map((m) => m.text).join('\n'), /Leads from ad screenshots[^:]*: 1 screenshot text has waited over 2 hours/);
    const twice = [];
    await watch(noon, async (m) => {
      twice.push(m);
      return true;
    });
    assert.ok(!twice.some((m) => /screenshot text/.test(m.text)));
    // At night (5 AM Phoenix) nothing is said about it.
    await sql`delete from bot_settings where key = 'watchdog:ad-shots-waiting'`;
    const night = [];
    await watch(new Date(`${phoenixDay(now)}T12:00:00Z`), async (m) => {
      night.push(m);
      return true;
    });
    assert.ok(!night.some((m) => /screenshot text/.test(m.text)));
  } finally {
    await sql`delete from ad_shots`;
    await sql`delete from job_runs where run_id = 'wd-test'`;
    await sql`delete from bot_settings where key like 'watchdog:%'`;
    await sql.end();
  }
});
