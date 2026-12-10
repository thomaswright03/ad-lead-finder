import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanEmail, emailBlock, filledEmails, footer, isEmail } from '../lib/emailWords.js';
import { CALL_FLOW, CALL_HINTS, OUTCOMES } from '../lib/outcomes.js';

const lead = { id: 7, business: 'Ace Fence', email: 'owner@acefence.com', status: 'messaged', lazy_reasons: 'no offer' };

test('"Requested an email" is a button under Answered that keeps the lead for a later call', () => {
  assert.ok(CALL_FLOW.find((f) => f.id === 'answered').items.includes('email_requested'));
  assert.equal(OUTCOMES.email_requested.label, 'Requested an email');
  assert.deepEqual([OUTCOMES.email_requested.status, OUTCOMES.email_requested.follow], ['messaged', 7]);
  assert.ok(CALL_HINTS.email_requested);
});

test('email addresses are cleaned and checked', () => {
  assert.equal(cleanEmail('  Owner@AceFence.COM '), 'owner@acefence.com');
  assert.ok(isEmail('owner@acefence.com'));
  for (const bad of ['', 'owner', 'owner@', 'owner@ace', 'a b@c.com']) assert.ok(!isEmail(bad), bad);
});

test('the email scripts are filled in with the business, the problem, the code and the sender', () => {
  const [first, second] = filledEmails(lead, 'MIKE10', 'Mike');
  assert.equal(first.subject, 'The flyers we talked about, Ace Fence');
  assert.ok(first.text.includes("There isn't an offer in it"));
  assert.ok(first.text.includes('MIKE10'));
  assert.ok(first.text.includes('https://wrightaisolutions.org'));
  assert.ok(first.text.endsWith('Mike\nWright AI Solutions'));
  assert.ok(!/\{\w+\}/.test(first.text + first.subject + second.text + second.subject), 'no blanks left');
  // No weak point known: the sentence is simply left out, with no stray space before the line break.
  const plain = filledEmails({ business: 'Ace Fence' }, '', '')[0].text;
  assert.ok(!/ \n/.test(plain));
  assert.ok(plain.endsWith('The Wright AI Solutions team\nWright AI Solutions'));
});

test('every email ends with who sent it, the mailing address and the unsubscribe link', () => {
  const f = footer({ postal: '123 Main St, Phoenix, AZ 85001', unsubscribe: 'https://x.test/unsubscribe/abc' });
  assert.ok(f.includes('Wright AI Solutions, 123 Main St, Phoenix, AZ 85001'));
  assert.ok(f.includes('https://x.test/unsubscribe/abc'));
  assert.ok(f.includes('asked us on the phone to email you'));
});

test('an email is refused, in plain words, when it may not or cannot go out', () => {
  const ok = { lead, address: lead.email, optedOut: false, isPaused: false, mailReady: true, postal: '123 Main St' };
  assert.equal(emailBlock(ok), '');
  assert.match(emailBlock({ ...ok, lead: null }), /could not be found/);
  assert.match(emailBlock({ ...ok, lead: { ...lead, status: 'do_not_call' } }), /asked not to be contacted/);
  assert.match(emailBlock({ ...ok, address: '' }), /no usable email/);
  assert.match(emailBlock({ ...ok, optedOut: true }), /unsubscribe link/);
  assert.match(emailBlock({ ...ok, isPaused: true }), /paused/);
  assert.match(emailBlock({ ...ok, mailReady: false }), /RESEND_API_KEY/);
  assert.match(emailBlock({ ...ok, postal: '' }), /EMAIL_POSTAL_ADDRESS/);
});

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('an email is sent through Resend, kept, and an unsubscribe stops the next one', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const before = { ...process.env };
  Object.assign(process.env, {
    RESEND_API_KEY: 're_test',
    EMAIL_FROM: 'Wright AI <hi@example.com>',
    EMAIL_POSTAL_ADDRESS: '123 Main St, Phoenix, AZ',
    APP_URL: 'https://app.test',
  });
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { emailLead, unsubscribe, cannotEmail } = await import('../lib/emails.js');
  await ensureSchema();
  const address = `owner-${Date.now()}@acefence.test`;
  const [{ id }] = await sql`insert into leads (page_id, business, kind, email) values (${`email-test-${Date.now()}`}, 'Ace Fence', 'call', ${address}) returning id`;
  const calls = [];
  const post = async (u, opts) => {
    calls.push(JSON.parse(opts.body));
    return { ok: true, json: async () => ({ id: 're_123' }) };
  };
  try {
    const res = await emailLead({ leadId: id, subject: 'Hello', body: 'The flyers we talked about.', by: 'Mike' }, post);
    assert.ok(res.ok);
    assert.deepEqual(calls[0].to, [address]);
    assert.ok(calls[0].text.startsWith('The flyers we talked about.'));
    assert.ok(calls[0].text.includes('123 Main St, Phoenix, AZ'));
    const [row] = await sql`select status, sent_by, resend_id, token from emails where lead_id = ${id}`;
    assert.deepEqual([row.status, row.sent_by, row.resend_id], ['sent', 'Mike', 're_123']);
    assert.ok(calls[0].text.includes(`https://app.test/unsubscribe/${row.token}`));
    assert.equal(calls[0].headers['List-Unsubscribe'], `<https://app.test/api/email/unsubscribe/${row.token}>`);
    // Resend says no: kept as not sent, and the person is told why.
    const no = await emailLead({ leadId: id, subject: 'Again', body: 'x', by: 'Mike' }, async () => ({ ok: false, status: 422, json: async () => ({ message: 'bad domain' }) }));
    assert.equal(no.ok, false);
    assert.match(no.error, /bad domain/);
    // The unsubscribe link: one note, and never emailed again.
    assert.equal(await unsubscribe(row.token), true);
    assert.equal(await unsubscribe(row.token), true);
    assert.equal(await unsubscribe('not-a-real-token-at-all-xx'), false);
    const [{ n }] = await sql`select count(*)::int as n from activities where lead_id = ${id} and notes like 'Unsubscribed%'`;
    assert.equal(n, 1);
    const [lead2] = await sql`select * from leads where id = ${id}`;
    assert.match(await cannotEmail(lead2), /unsubscribe link/);
    const blocked = await emailLead({ leadId: id, subject: 'Third', body: 'x', by: 'Mike' }, post);
    assert.equal(blocked.ok, false);
    assert.equal(calls.length, 1);
  } finally {
    await sql`delete from email_optouts where address = ${address}`;
    await sql`delete from leads where id = ${id}`;
    for (const k of ['RESEND_API_KEY', 'EMAIL_FROM', 'EMAIL_POSTAL_ADDRESS', 'APP_URL']) {
      if (before[k] === undefined) delete process.env[k];
      else process.env[k] = before[k];
    }
    await sql.end();
  }
});
