import test from 'node:test';
import assert from 'node:assert/strict';

// The master "pause everything" switch. Needs a throwaway Postgres: TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test(
  'pause everything: with the master switch on, no text is sent, not even by hand or from a queued draft, and resuming works again',
  { skip: !url && 'TEST_DATABASE_URL not set' },
  async () => {
    process.env.DATABASE_URL = url;
    process.env.TWILIO_ACCOUNT_SID = 'AC-test';
    process.env.TWILIO_AUTH_TOKEN = 'token';
    process.env.TWILIO_FROM = '+16025550100';
    const { sql } = await import('../lib/db.js');
    const { deliver, sendDraft, sendQueued, setMode } = await import('../lib/bot.js');
    const { paused, setPaused } = await import('../lib/settings.js');
    try {
      await sql`delete from bot_settings where key = 'pause_all'`;
      assert.equal(await paused(), false, 'a missing setting reads as running');
      await setMode('on');
      const [{ id: lead }] = await sql`insert into leads (page_id, business, phone) values (${`pause-${Date.now()}`}, 'Pause Co', '6025550112') returning id`;
      const [{ id: draft }] = await sql`insert into bot_drafts (lead_id, kind, body, status) values (${lead}, 'reply', 'Hi there', 'queued') returning id`;
      let calls = 0;
      const send = async () => {
        calls += 1;
        return { sid: 'SM-test' };
      };
      await setPaused(true);
      assert.equal(await paused(), true);
      assert.match((await deliver(lead, 'Hello', { send })).error, /paused/i);
      assert.match((await sendDraft(draft, null, { send })).error, /paused/i);
      assert.equal((await sendQueued(send, 0)).why, 'everything is paused');
      assert.equal(calls, 0, 'nothing was sent');
      assert.equal((await sql`select status from bot_drafts where id = ${draft}`)[0].status, 'queued', 'the draft stays as it was');
      await setPaused(false);
      assert.equal(await paused(), false);
    } finally {
      await sql`delete from bot_settings where key = 'pause_all'`;
      await setMode('off');
    }
  },
);
