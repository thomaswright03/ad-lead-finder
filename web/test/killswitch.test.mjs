import test from 'node:test';
import assert from 'node:assert/strict';

// The bot's kill switch (Bot page: Off / Drafts only / On) is the fast way to stop automatic texts.
// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test(
  'kill switch: with the bot Off or on Drafts only, nothing is sent, and switching away from On un-queues every text',
  { skip: !url && 'TEST_DATABASE_URL not set' },
  async () => {
    process.env.DATABASE_URL = url;
    const { sql } = await import('../lib/db.js');
    const { botMode, sendQueued, setMode } = await import('../lib/bot.js');
    try {
      await setMode('on');
      assert.equal(await botMode(), 'on');
      const [{ id: lead }] = await sql`insert into leads (page_id, business, phone) values (${`kill-${Date.now()}`}, 'Kill Switch Co', '6025550111') returning id`;
      const drafts =
        await sql`insert into bot_drafts (lead_id, kind, body, status) values (${lead}, 'reply', 'Hi there', 'queued'), (${lead}, 'followup1', 'Still there?', 'queued') returning id`;
      const ids = drafts.map((d) => d.id);
      const statuses = async () => (await sql`select status from bot_drafts where id = any(${ids}) order by id`).map((r) => r.status);

      // Switching from On to Off turns every queued text back into a draft.
      await setMode('off');
      assert.equal(await botMode(), 'off');
      assert.deepEqual(await statuses(), ['draft', 'draft']);

      for (const mode of ['off', 'drafts']) {
        await setMode(mode);
        await sql`update bot_drafts set status = 'queued' where id = any(${ids})`; // as if queued just before
        let calls = 0;
        const send = async () => {
          calls += 1;
          return { sid: 'SM-test' };
        };
        const res = await sendQueued(send, 0);
        assert.equal(calls, 0, `mode ${mode}: nothing may be sent`);
        assert.deepEqual(res, { sent: 0, why: 'the bot is not switched on' }, `mode ${mode}`);
        assert.equal((await sql`select count(*)::int as n from bot_drafts where id = any(${ids}) and sent_at is not null`)[0].n, 0);
      }
      // Drafts only: switching to it from On also un-queues.
      await setMode('on');
      await setMode('drafts');
      assert.deepEqual(await statuses(), ['draft', 'draft']);
      // An unknown mode is ignored, and a missing setting reads as Off.
      await setMode('everything');
      assert.equal(await botMode(), 'drafts');
      await sql`delete from bot_settings where key = 'mode'`;
      assert.equal(await botMode(), 'off');
      await sql`delete from leads where id = ${lead}`;
    } finally {
      await sql.end();
    }
  },
);
