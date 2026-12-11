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
      assert.equal(await paused(), true, 'a missing row reads as paused: deleting it can never switch things back on');
      await sql`insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'`;
      assert.equal(await paused(), false, "only a plain 'off' means running");
      for (const v of ['ON ', 'paused', '']) {
        await sql`insert into bot_settings (key, value) values ('pause_all', ${v}) on conflict (key) do update set value = excluded.value`;
        assert.equal(await paused(), true, `a damaged value (${JSON.stringify(v)}) reads as paused`);
      }
      await sql`insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'`;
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
      await sql`insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'`;
      await setMode('off');
    }
  },
);

test('pause everything also stops pay-link emails to customers, and 40 simultaneous wrong PINs lock after five', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  process.env.PIN = '4821';
  process.env.RESEND_API_KEY = 're_test';
  process.env.EMAIL_FROM = 'a@example.com';
  const { sql } = await import('../lib/db.js');
  const { mailCustomer } = await import('../lib/mail.js');
  const { setPaused } = await import('../lib/settings.js');
  const { checkPin } = await import('../lib/pin.js');
  try {
    let posts = 0;
    const post = async () => {
      posts += 1;
      return { ok: true, text: async () => '' };
    };
    await setPaused(true);
    assert.equal(await mailCustomer({ to: 'x@example.com', subject: 's', text: 't' }, post), false);
    assert.equal(posts, 0, 'no email while paused');
    await setPaused(false);
    assert.equal(await mailCustomer({ to: 'x@example.com', subject: 's', text: 't' }, post), true);
    assert.equal(posts, 1);
    await sql`delete from bot_settings where key = 'pin_wrong'`;
    const results = await Promise.all(Array.from({ length: 40 }, (_, i) => checkPin(String(1000 + i))));
    const evaluated = results.filter((r) => /Wrong PIN/.test(r.error || '')).length;
    assert.ok(evaluated <= 5, `at most 5 guesses are evaluated, ${evaluated} were`);
    assert.ok(
      results.some((r) => /Too many wrong PINs/.test(r.error || '')),
      'the rest are told it is locked',
    );
  } finally {
    await sql`delete from bot_settings where key = 'pin_wrong'`;
    await sql`insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'`;
    await sql.end({ timeout: 1 });
  }
});
