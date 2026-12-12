import test from 'node:test';
import assert from 'node:assert/strict';
import { money, prettyPhone, summarize } from '../lib/twilioUsageRules.js';
import { forgetTwilioUsage, twilioUsage } from '../lib/twilioUsage.js';

// Settings > Usage > Twilio (Thomas, 2026-12-12): texts, picture texts, line checks, number and cost,
// asked from Twilio only when the owner opens the card, kept 5 minutes.

const records = [
  { category: 'totalprice', count: '', price: '3.42' },
  { category: 'sms', count: '300', price: '2.40' }, // contains sms-inbound + sms-outbound: never added again
  { category: 'sms-outbound', count: '250', price: '2.075' },
  { category: 'sms-inbound', count: '50', price: '0.325' },
  { category: 'mms-outbound', count: '4', price: '0.08' },
  { category: 'lookups', count: '30', price: '0.24' },
  { category: 'phonenumbers', count: '1', price: '1.15' },
];

test('usage records add up per line, and the rest shows as "everything else"', () => {
  const s = summarize(records);
  assert.equal(s.total, 3.42);
  const line = (c) => s.lines.find((l) => l.category === c);
  assert.equal(line('sms-outbound').count, 250);
  assert.equal(line('lookups').price, 0.24);
  assert.equal(line('mms-inbound').count, 0);
  assert.equal(s.other, 0); // 2.075 + 0.325 + 0.08 + 0.24 + 1.15 = 3.87 > 3.42: never negative
  assert.equal(
    summarize([
      { category: 'totalprice', price: '5' },
      { category: 'sms-outbound', price: '1' },
    ]).other,
    4,
  );
  assert.equal(summarize([{ category: 'sms-outbound', count: 2, price: '0.0158' }]).total, 0.02); // no totalprice: sum of lines
  assert.equal(summarize(undefined).total, 0);
  assert.equal(money(3.4), '$3.40');
  assert.equal(money(0.0079), '$0.0079');
  assert.equal(money(1234.5), '$1,234.50');
  assert.equal(prettyPhone('+16232632526'), '(623) 263-2526');
  assert.equal(prettyPhone('MG123'), 'MG123');
});

test('Twilio is asked once per 5 minutes, and a missing balance does not hide the rest', async () => {
  process.env.TWILIO_ACCOUNT_SID = 'AC1';
  process.env.TWILIO_AUTH_TOKEN = 'tok';
  process.env.TWILIO_FROM = '+16232632526';
  forgetTwilioUsage();
  const asked = [];
  const get = async (url) => {
    asked.push(url);
    if (url.endsWith('/Balance.json')) return new Response('{}', { status: 403 });
    if (url.includes('IncomingPhoneNumbers')) return Response.json({ incoming_phone_numbers: [] });
    return Response.json({ usage_records: records });
  };
  const a = await twilioUsage({ get, now: 1_000_000 });
  assert.equal(a.error, null);
  assert.equal(a.month.total, 3.42);
  assert.equal(a.balance, null);
  assert.deepEqual(a.numbers, ['+16232632526']); // no list from Twilio: the number we text from
  assert.equal(asked.length, 4);
  await twilioUsage({ get, now: 1_000_000 + 4 * 60_000 });
  assert.equal(asked.length, 4); // kept
  await twilioUsage({ get, now: 1_000_000 + 4 * 60_000, fresh: true });
  assert.equal(asked.length, 8); // Refresh
  await twilioUsage({ get, now: 1_000_000 + 10 * 60_000 });
  assert.equal(asked.length, 12); // older than 5 minutes

  forgetTwilioUsage();
  const down = await twilioUsage({ get: async () => new Response('', { status: 401 }), now: 1 });
  assert.match(down.error, /Twilio answered 401/);
  delete process.env.TWILIO_AUTH_TOKEN;
  forgetTwilioUsage();
  assert.match((await twilioUsage({ get })).error, /TWILIO_AUTH_TOKEN/);
});
