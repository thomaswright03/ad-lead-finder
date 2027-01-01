import test from 'node:test';
import assert from 'node:assert/strict';
import { callOrderData, payLink, payLinkText, promoLinkText } from '../lib/callOrder.js';

const lead = { id: 42, business: 'Ace Fence LLC', phone: '602-555-0142', city: 'Mesa' };
const order = { package: 'animated', email: 'owner@acefence.com', service: 'Cedar fence installs', priceInfo: '', deal: '', notes: '' };

test('the pay link text: who it is, what, the website price, the link, the STOP line', () => {
  const data = callOrderData({ id: '20261208-abc', lead, order, code: null });
  const text = payLinkText(data, { from: 'Mike Jones' });
  assert.equal(
    text,
    "It's Mike, we just spoke on the phone. Your flyer is made and ready to go: Animated flyer for Ace Fence, $42.99. " +
      `Pay here and we'll email it to owner@acefence.com right away: ${payLink('20261208-abc')} (if you say stop, we'll leave you alone)`,
  );
  assert.doesNotMatch(text, /discount|percent|promo code|tax|sale\b/i);
  const three = payLinkText(callOrderData({ id: 'x', lead, order: { ...order, package: 'animated-3' }, promo: true, code: 'mike10' }));
  assert.match(three, /^We just spoke on the phone\. Your flyers are made and ready to go: 3 animated flyers for Ace Fence, \$52\.19 \(40% off\)\. /);
  assert.match(three, /we'll email them to/);
  // The promo price a person sends on an order they have not paid (lib/promoLink.js).
  assert.equal(
    promoLinkText(callOrderData({ id: 'x', lead, order, promo: true })),
    `Here's your pay link at our promo price: Animated flyer for Ace Fence, $25.79 (40% off). Pay here and we'll email it to owner@acefence.com: ${payLink('x')} (if you say stop, we'll leave you alone)`,
  );
});

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test(
  'a pay link text goes out before any first text, but only from a person and only to a number that may be contacted (outside area codes too)',
  { skip: !url && 'TEST_DATABASE_URL not set' },
  async () => {
    process.env.DATABASE_URL = url;
    for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) process.env[k] = 'test-not-real';
    const { sql } = await import('../lib/db.js');
    const { dncTable } = await import('../lib/dnc.js');
    const { deliver } = await import('../lib/bot.js');
    const tag = `paylink-test-${Date.now()}`;
    const sent = [];
    const send = async (to, body) => {
      sent.push([to, body]);
      return { sid: `SM${Date.now()}${sent.length}`, status: 'queued' };
    };
    const body = 'We just spoke on the phone. Pay here: https://wrightaisolutions.org/pay/x';
    const phones = ['6025550161', '6025550162', '6025550163', '8015550164', '6025550165'];
    try {
      await dncTable();
      await sql`delete from bot_settings where key = 'test_phones'`;
      const rows = await sql`insert into leads (page_id, business, kind, phone, status, next_follow_up) values
      (${`${tag}-ok`}, 'Clear Pools', 'call', '602-555-0161', 'new', null),
      (${`${tag}-due`}, 'Unchecked Pools', 'call', '602-555-0162', 'new', null),
      (${`${tag}-stop`}, 'Stopped Pools', 'call', '602-555-0163', 'do_not_call', null),
      (${`${tag}-far`}, 'Utah Pools', 'call', '801-555-0164', 'new', null),
      (${`${tag}-out`}, 'Opted Out Pools', 'call', '602-555-0165', 'new', null)
      returning id`;
      const [ok, due, stop, far, out] = rows.map((r) => r.id);
      await sql`insert into dnc_checks (phone, listed) values ('6025550161', false), ('6025550163', false), ('6025550165', false)
              on conflict (phone) do update set listed = false, checked_at = now()`;
      await sql`insert into text_optouts (phone) values ('6025550165') on conflict do nothing`;

      // An ordinary text from a person is still refused before the first text: the gate is unchanged.
      assert.match((await deliver(ok, body, { by: 'Tester', send })).error, /has not had its first text/);
      // The bot never sends one.
      assert.match((await deliver(ok, body, { by: 'Bot', payLink: true, send })).error, /only the person on the call/);
      // Not to a number whose Do Not Call check is due, that asked to stop or opted out.
      assert.match((await deliver(due, body, { by: 'Tester', payLink: true, send })).error, /Do Not Call/);
      assert.equal((await deliver(stop, body, { by: 'Tester', payLink: true, send })).stopped, true);
      assert.equal((await deliver(out, body, { by: 'Tester', payLink: true, send })).stopped, true);
      assert.equal(sent.length, 0, 'nothing was sent so far');
      // A number outside our area codes goes out like any other (Thomas, 2026-12-08): it needs no check.
      assert.equal((await deliver(far, body, { by: 'Tester', payLink: true, send })).ok, true);
      sent.length = 0;

      // To a checked number it goes out, is recorded under the caller's name, and the lead stays where it was.
      assert.equal((await deliver(ok, body, { by: 'Tester', payLink: true, send })).ok, true);
      assert.deepEqual(sent, [['6025550161', body]]);
      const [text] = await sql`select direction, sent_by, body from texts where lead_id = ${ok}`;
      assert.deepEqual([text.direction, text.sent_by, text.body], ['out', 'Tester', body]);
      const [lead] = await sql`select status, attempts, next_follow_up from leads where id = ${ok}`;
      assert.deepEqual([lead.status, lead.attempts, lead.next_follow_up], ['new', 0, null]);
      // It is not a first text: no permission record, so nothing else can follow it, and the first text is still to come.
      assert.equal((await sql`select 1 from text_consents where phone = '6025550161'`).length, 0);
      assert.match((await deliver(ok, 'Another text', { by: 'Tester', send })).error, /has not had its first text/);
      assert.equal((await deliver(ok, 'Hey is this Clear Pools or the owner of Clear Pools?', { by: 'Tester', hello: true, send })).ok, true);
    } finally {
      await sql`delete from text_optouts where phone in ${sql(phones)}`;
      await sql`delete from text_consents where phone in ${sql(phones)}`;
      await sql`delete from dnc_checks where phone in ${sql(phones)}`;
      await sql`delete from texts where phone in ${sql(phones)}`;
      await sql`delete from leads where page_id like ${`${tag}%`}`;
      await sql.end();
    }
  },
);
