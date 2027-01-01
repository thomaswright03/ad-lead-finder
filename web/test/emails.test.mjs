import test from 'node:test';
import assert from 'node:assert/strict';
import { EMAIL_NUDGES, EMAIL_TEMPLATES, cleanEmail, emailBlock, filledEmails, footer, isEmail, mergeNudges, mergeTemplates } from '../lib/emailWords.js';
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

test('the email scripts are filled in with the business, the problem, the website price and the sender', () => {
  const [first, second] = filledEmails(lead, 'MIKE10', 'Mike');
  assert.equal(first.subject, 'The flyers we talked about, Ace Fence');
  assert.ok(first.text.includes("There isn't an offer in it"));
  assert.ok(first.text.includes('Price: $42.99.') && !/promo|MIKE10/i.test(first.text));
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
  assert.ok(f.endsWith('Unsubscribe: https://x.test/unsubscribe/abc'));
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
  }
});

test('a reply is read without the quoted email under it, and a stop request is seen', async () => {
  const { newPart, asksToStop, htmlText, addressOf } = await import('../lib/emailInbound.js');
  assert.equal(newPart('How much is the animated one?\n\nOn Tue, Dec 9, 2026 at 3:01 PM Thomas <hi@x.com> wrote:\n> The flyers we talked about'), 'How much is the animated one?');
  assert.equal(newPart('Sounds good\n> quoted line\nThanks'), 'Sounds good\nThanks');
  assert.equal(htmlText('<p>Hi there</p><p>How much &amp; when?</p>'), 'Hi there\nHow much & when?');
  assert.equal(addressOf('Owner Name <Owner@AceFence.com>'), 'owner@acefence.com');
  for (const s of ['Unsubscribe', 'please remove me from your list', 'STOP', "Don't email me again"]) assert.ok(asksToStop(s), s);
  for (const s of ['How much?', 'Stop by any time, we are open till 5']) assert.ok(!asksToStop(s), s);
});

test("only Resend's own signature lets a received email in", async () => {
  const { createHmac } = await import('node:crypto');
  const { verifyWebhook } = await import('../lib/emailInbound.js');
  const key = Buffer.from('test-secret-for-webhooks').toString('base64');
  const secret = `whsec_${key}`;
  const body = '{"type":"email.received"}';
  const now = Date.now();
  const timestamp = String(Math.floor(now / 1000));
  const sig = createHmac('sha256', Buffer.from(key, 'base64')).update(`msg_1.${timestamp}.${body}`).digest('base64');
  assert.ok(verifyWebhook({ secret, id: 'msg_1', timestamp, signature: `v1,${sig}`, body, now }));
  assert.ok(verifyWebhook({ secret, id: 'msg_1', timestamp, signature: `v1,bad v1,${sig}`, body, now }));
  assert.ok(!verifyWebhook({ secret, id: 'msg_1', timestamp, signature: `v1,${sig}`, body: `${body} `, now }));
  assert.ok(!verifyWebhook({ secret, id: 'msg_1', timestamp, signature: `v1,${sig}`, body, now: now + 10 * 60_000 }));
  assert.ok(!verifyWebhook({ secret: '', id: 'msg_1', timestamp, signature: `v1,${sig}`, body, now }));
});

test('a received reply is kept with its lead, and "unsubscribe" stops all email to it', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { receiveEmail } = await import('../lib/emailInbound.js');
  await ensureSchema();
  await sql`insert into bot_settings (key, value) values ('mode', 'off') on conflict (key) do update set value = 'off'`;
  const address = `reply-${Date.now()}@acefence.test`;
  const [{ id }] = await sql`insert into leads (page_id, business, kind, email) values (${`reply-test-${Date.now()}`}, 'Ace Fence', 'call', ${address}) returning id`;
  try {
    await sql`insert into emails (lead_id, address, subject, body, status, message_id) values (${id}, ${address}, 'Hi', 'x', 'sent', '<ours-1@wrightaisolutions.org>')`;
    // From another address, but answering our email: still this lead.
    const r1 = await receiveEmail({
      id: `in-${Date.now()}`,
      from: 'Office <office@other.test>',
      subject: 'Re: Hi',
      text: 'How much?',
      headers: { 'In-Reply-To': '<ours-1@wrightaisolutions.org>' },
    });
    assert.equal(r1, 'bot_off');
    const [got] = await sql`select lead_id, direction, body, seen from emails where address = 'office@other.test'`;
    assert.deepEqual([Number(got.lead_id), got.direction, got.body, got.seen], [Number(id), 'in', 'How much?', false]);
    assert.equal(await receiveEmail({ id: `in2-${Date.now()}`, from: address, subject: 'Re: Hi', text: 'Please unsubscribe me' }), 'unsubscribed');
    const [{ n }] = await sql`select count(*)::int as n from email_optouts where address = ${address}`;
    assert.equal(n, 1);
    assert.equal(await receiveEmail({ id: `in3-${Date.now()}`, from: 'stranger@nowhere.test', text: 'hello' }), 'no_lead');
    // A lead's address in the From line with nothing proving it (round 4, issue 6): kept for a person, the bot is not started.
    await sql`delete from email_optouts where address = ${address}`;
    await sql`insert into bot_settings (key, value) values ('mode', 'on') on conflict (key) do update set value = 'on'`;
    assert.equal(
      await receiveEmail({ id: `in4-${Date.now()}`, from: address, text: 'Send me a pay link', authentication: { spf: 'pass', dmarc: 'fail' } }),
      'held_unproven_sender',
    );
    assert.equal(await receiveEmail({ id: `in5-${Date.now()}`, from: address, text: 'Send me a pay link' }), 'held_unproven_sender');
    const [{ held }] = await sql`select count(*)::int as held from emails where lead_id = ${id} and direction = 'in' and body = 'Send me a pay link' and not seen`;
    assert.equal(held, 2);
    await sql`insert into bot_settings (key, value) values ('mode', 'off') on conflict (key) do update set value = 'off'`;
  } finally {
    await sql`delete from emails where address in ('office@other.test', 'stranger@nowhere.test')`;
    await sql`delete from email_optouts where address = ${address}`;
    await sql`delete from leads where id = ${id}`;
  }
});

test("the owner's saved wording replaces the default script by script, and bad saves fall back", () => {
  const mine = mergeTemplates(JSON.stringify({ after_call: { subject: 'Hi {business}', text: 'Short one.\r\n\n{name}' }, check_in: { subject: '  ', text: '' } }));
  assert.deepEqual(
    mine.map((t) => t.changed),
    [true, false],
  );
  assert.equal(mine[1].subject, EMAIL_TEMPLATES[1].subject);
  const [first] = filledEmails(lead, 'MIKE10', 'Mike', mine);
  assert.deepEqual([first.subject, first.text], ['Hi Ace Fence', 'Short one.\n\nMike']);
  for (const junk of [null, '', 'not json', '[]', '{"after_call":5}'])
    assert.deepEqual(
      mergeTemplates(junk).map((t) => t.subject),
      EMAIL_TEMPLATES.map((t) => t.subject),
      String(junk),
    );
});

test('a typed address is checked for a mail server; DNS trouble never blocks a save', async () => {
  const { domainTakesMail } = await import('../lib/emailCheck.js');
  const err = (code) => Promise.reject(Object.assign(new Error(code), { code }));
  const dns = (mx, a = () => err('ENODATA')) => ({ resolveMx: mx, resolve4: a });
  assert.deepEqual(
    await domainTakesMail(
      'o@acefence.com',
      dns(async () => [{ exchange: 'mx.acefence.com', priority: 10 }]),
    ),
    { ok: true, domain: 'acefence.com' },
  );
  assert.equal(
    (
      await domainTakesMail(
        'o@gmial.con',
        dns(() => err('ENOTFOUND')),
      )
    ).ok,
    false,
    'no such domain',
  );
  assert.equal(
    (
      await domainTakesMail(
        'o@nomail.com',
        dns(async () => [{ exchange: '.', priority: 0 }]),
      )
    ).ok,
    false,
    'null MX',
  );
  assert.equal(
    (
      await domainTakesMail(
        'o@site.com',
        dns(
          () => err('ENODATA'),
          async () => ['1.2.3.4'],
        ),
      )
    ).ok,
    true,
    'no MX but an address',
  );
  assert.equal(
    (
      await domainTakesMail(
        'o@site.com',
        dns(() => err('ENODATA')),
      )
    ).ok,
    false,
    'no MX and no address',
  );
  assert.equal(
    (
      await domainTakesMail(
        'o@slow.com',
        dns(() => new Promise(() => {})),
        30,
      )
    ).ok,
    true,
    'timeout',
  );
  assert.equal(
    (
      await domainTakesMail(
        'o@x.com',
        dns(() => err('ESERVFAIL')),
      )
    ).ok,
    true,
    'DNS server trouble',
  );
  assert.equal(
    (
      await domainTakesMail(
        'o@gmail.invalid',
        dns(async () => [{ exchange: 'mx', priority: 1 }]),
      )
    ).ok,
    false,
    'reserved names',
  );
});

test('an email nudge threads under our last email; their reply drops an unsent nudge', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const before = { ...process.env };
  Object.assign(process.env, { RESEND_API_KEY: 're_test', EMAIL_FROM: 'Wright AI <hi@wrightaisolutions.org>', EMAIL_POSTAL_ADDRESS: '123 Main St', APP_URL: 'https://app.test' });
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { emailLead } = await import('../lib/emails.js');
  const { receiveEmail } = await import('../lib/emailInbound.js');
  await ensureSchema();
  await sql`insert into bot_settings (key, value) values ('mode', 'off') on conflict (key) do update set value = 'off'`;
  const address = `nudge-${Date.now()}@acefence.test`;
  const [{ id }] = await sql`insert into leads (page_id, business, kind, email) values (${`nudge-test-${Date.now()}`}, 'Ace Fence', 'call', ${address}) returning id`;
  const calls = [];
  const post = async (u, opts) => {
    calls.push(JSON.parse(opts.body));
    return { ok: true, json: async () => ({ id: 're_1' }) };
  };
  try {
    await sql`insert into emails (lead_id, address, subject, body, status, message_id) values (${id}, ${address}, 'Hi', 'x', 'sent', '<ours-first@wrightaisolutions.org>')`;
    const [d] =
      await sql`insert into emails (lead_id, address, subject, body, status, sent_by, kind) values (${id}, ${address}, 'Re: Hi', 'Nudge', 'queued', 'Bot', 'nudge1') returning id`;
    assert.ok((await emailLead({ leadId: id, subject: 'Re: Hi', body: 'Nudge', by: 'Bot', draftId: Number(d.id) }, post)).ok);
    assert.equal(calls[0].headers['In-Reply-To'], '<ours-first@wrightaisolutions.org>');
    // Nudge 2 is waiting when they write back: it is dropped.
    await sql`insert into emails (lead_id, address, subject, body, status, sent_by, kind) values (${id}, ${address}, 'Re: Hi', 'Nudge 2', 'queued', 'Bot', 'nudge2')`;
    assert.equal(await receiveEmail({ id: `nin-${Date.now()}`, from: address, subject: 'Re: Hi', text: 'Busy, later', authentication: { dmarc: 'pass' } }), 'bot_off');
    const [{ status }] = await sql`select status from emails where lead_id = ${id} and kind = 'nudge2'`;
    assert.equal(status, 'dismissed');
  } finally {
    await sql`delete from leads where id = ${id}`;
    await sql`delete from emails where address = ${address}`;
    for (const k of ['RESEND_API_KEY', 'EMAIL_FROM', 'EMAIL_POSTAL_ADDRESS', 'APP_URL']) {
      if (before[k] === undefined) delete process.env[k];
      else process.env[k] = before[k];
    }
  }
});

test('Resend reports: delivered is shown, a bounce stops all email to the address, a soft bounce does not', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { emailEvent } = await import('../lib/emailEvents.js');
  const { optedOut } = await import('../lib/emails.js');
  await ensureSchema();
  const t = Date.now();
  const address = `bounce-${t}@acefence.test`;
  const [{ id }] = await sql`insert into leads (page_id, business, kind, email) values (${`bounce-${t}`}, 'Ace Fence', 'call', ${address}) returning id`;
  await sql`update leads set status = 'messaged' where id = ${id}`;
  try {
    await sql`insert into emails (lead_id, address, subject, body, status, resend_id) values
      (${id}, ${address}, 'Hi', 'x', 'sent', ${`re_a${t}`}), (${id}, ${address}, 'Hi again', 'x', 'sent', ${`re_b${t}`})`;
    await sql`insert into emails (lead_id, address, direction, subject, body, status) values (${id}, ${address}, 'out', 'Re: Hi', 'draft', 'draft')`;
    assert.equal(await emailEvent({ type: 'email.delivered', data: { email_id: `re_a${t}` } }), 'delivered');
    assert.equal(await emailEvent({ type: 'email.bounced', data: { email_id: `re_b${t}`, bounce: { type: 'Transient', message: 'Mailbox full' } } }), 'soft_bounce');
    assert.equal(await optedOut(address), '');
    assert.equal(await emailEvent({ type: 'email.bounced', data: { email_id: `re_b${t}`, bounce: { type: 'Permanent', message: 'No such user' } } }), 'bounced');
    assert.equal(await optedOut(address), 'bounced');
    const rows = await sql`select subject, status, delivery, error from emails where lead_id = ${id} order by id`;
    assert.deepEqual(
      rows.map((r) => [r.subject, r.status, r.delivery]),
      [
        ['Hi', 'sent', 'delivered'],
        ['Hi again', 'sent', 'bounced'],
        ['Re: Hi', 'dismissed', null],
      ],
    );
    assert.equal(rows[1].error, 'No such user');
    // A call lead waiting on its emails comes back to Call today tomorrow, to ask for a working address.
    const [lead] = await sql`select status, next_follow_up::text as next from leads where id = ${id}`;
    const { today } = await import('../lib/db.js');
    assert.deepEqual([lead.status, lead.next], ['callback', today(1)]);
    const [act] = await sql`select count(*)::int as n from activities where lead_id = ${id} and outcome = 'bad_email'`;
    assert.equal(act.n, 1);
    assert.equal(await emailEvent({ type: 'email.delivered', data: { email_id: 're_someone_else' } }), 'not_ours');
  } finally {
    await sql`delete from email_optouts where address = ${address}`;
    await sql`delete from leads where id = ${id}`;
    await sql.end();
  }
});

test("the bot's two email nudges: Thomas's wording unless the owner saved their own", () => {
  assert.deepEqual(
    EMAIL_NUDGES.map((t) => t.id),
    ['nudge_1', 'nudge_2'],
  );
  assert.ok(EMAIL_NUDGES[0].text.includes("Just making sure my last email didn't get buried"));
  assert.ok(EMAIL_NUDGES[1].text.includes("I'll stop filling up your inbox"));
  const merged = mergeNudges(JSON.stringify({ nudge_2: { text: '  Mine  ' }, after_call: { subject: 's', text: 't' } }));
  assert.deepEqual(
    merged.map((t) => [t.text, t.changed]),
    [
      [EMAIL_NUDGES[0].text, false],
      ['Mine', true],
    ],
  );
  assert.equal(mergeNudges('not json')[0].text, EMAIL_NUDGES[0].text);
  // Saving the scripts keeps the nudges (and the other way round): both live under one key.
  assert.equal(mergeTemplates(JSON.stringify({ nudge_1: { text: 'x' } }))[0].changed, false);
});

test('senderProven: DMARC, or SPF/DKIM for the From domain', async () => {
  const { senderProven } = await import('../lib/emailInbound.js');
  assert.equal(senderProven({}, 'a@shop.com', { dmarc: 'pass' }), true);
  assert.equal(senderProven({}, 'a@shop.com', { spf: 'pass', dkim: 'pass', dmarc: 'none' }), false);
  assert.equal(senderProven({ 'authentication-results': 'mx; dkim=pass header.d=shop.com; spf=fail' }, 'a@shop.com'), true);
  assert.equal(senderProven({ 'authentication-results': 'mx; dkim=pass header.d=evil.com; spf=pass smtp.mailfrom=x@evil.com' }, 'a@shop.com'), false);
  assert.equal(senderProven({ 'authentication-results': 'mx; spf=pass smtp.mailfrom=bounce@mail.shop.com' }, 'a@shop.com'), true);
  assert.equal(senderProven({}, 'a@shop.com'), false);
});
