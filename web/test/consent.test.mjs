import test from 'node:test';
import assert from 'node:assert/strict';
import { isSpanish } from '../lib/lang.js';
import { afterHello, afterYes, examplePictures, FINE_PRINT, hello, isHello, saysNo, saysYes, STOP_LINE } from '../lib/consentWords.js';
import { existsSync } from 'node:fs';
import { sendSms } from '../lib/twilio.js';
import { textingHours } from '../lib/hours.js';

test('only a whole-message yes counts as written permission', () => {
  for (const yes of [
    'YES',
    'Yes.',
    'yes!',
    ' y ',
    'Yes please',
    'ok',
    'Yep',
    'sure',
    'ya',
    'Send them',
    'yes send them over',
    'go ahead',
    'Sounds good!',
    'please do',
    'sure send it',
  ])
    assert.equal(saysYes(yes), true, yes);
  for (const no of ['', 'yes but call me first', 'no', 'who is this?', 'yesterday', 'STOP', 'maybe', 'send me a price first', 'ok who is this', 'not sure', 'dont send them'])
    assert.equal(saysYes(no), false, no);
});

test('the message after their YES carries the site, the promo code and the stop line', () => {
  const after = afterYes();
  for (const part of ['wrightaisolutions.org', 'FLYER40', '$19.19', 'which style you like best', "(if you say stop, we'll leave you alone)"]) assert.ok(after.includes(part), part);
  assert.ok(after.length <= 320, `too long: ${after.length}`);
  assert.ok(FINE_PRINT.includes('STOP to opt out'));
});

test('texting hours follow the lead’s area code', () => {
  const at = (iso) => new Date(iso);
  // 15:30 UTC in December: 8:30 AM Phoenix, 7:30 AM Los Angeles, 10:30 AM New York, 5:30 AM Honolulu.
  assert.equal(textingHours(at('2026-12-08T15:30:00Z'), '602-555-0142'), true);
  assert.equal(textingHours(at('2026-12-08T15:30:00Z'), '212-555-0142'), false); // could be a Pacific phone
  assert.equal(textingHours(at('2026-12-08T15:30:00Z'), '808-555-0142'), false);
  // 00:30 UTC: 5:30 PM Phoenix, 7:30 PM New York, 4:30 PM Los Angeles.
  assert.equal(textingHours(at('2026-12-08T00:30:00Z'), '212-555-0142'), true);
  // 01:30 UTC: 6:30 PM Phoenix, 8:30 PM New York.
  assert.equal(textingHours(at('2026-12-08T01:30:00Z'), '602-555-0142'), true);
  assert.equal(textingHours(at('2026-12-08T01:30:00Z'), '212-555-0142'), false);
  // 03:30 UTC: 8:30 PM Phoenix.
  assert.equal(textingHours(at('2026-12-08T03:30:00Z'), '602-555-0142'), false);
  // 05:30 UTC: 9:30 PM Los Angeles, past midnight in New York. Late evening out west is not inside the hours.
  assert.equal(textingHours(at('2026-12-08T05:30:00Z'), '212-555-0142'), false);
  assert.equal(textingHours(at('2026-12-08T05:30:00Z'), '801-555-0142'), false);
  assert.equal(textingHours(at('2026-12-08T07:30:00Z'), '415-555-0142'), false);
});

test('text 1 asks if it is them, and text 2 says who we are and sends the examples', () => {
  const one = hello('Ace Fence');
  assert.equal(one, 'Hey is this Ace Fence or the owner of Ace Fence?');
  assert.equal(isHello(one), true);
  assert.equal(isHello('Hey, can we text you a few examples? Reply YES.'), false);
  const two = afterHello('Thomas Wright');
  assert.equal(
    two,
    "It's Thomas, we spoke on the phone about your ads. Here are three examples of what we make. Which style do you like best? (if you say stop, we'll leave you alone).",
  );
  assert.equal(STOP_LINE, "(if you say stop, we'll leave you alone)");
  for (const not of ['wrightaisolutions.org', 'FLYER40', '$']) assert.ok(!two.includes(not), not);
  assert.ok(afterHello('Bot', 'Mike Jones').startsWith("It's Mike, we spoke"));
  assert.ok(two.length <= 320, String(two.length));
  assert.ok(afterHello('Bot').startsWith("It's Thomas, we spoke"));
  assert.ok(afterHello('Bot, sent by Mike', '').startsWith("It's Thomas, we spoke"));
});

test('only a plain no or wrong number counts as "not me"', () => {
  for (const no of ['No', 'nope.', 'Wrong number', 'not me', 'You have the wrong number']) assert.equal(saysNo(no), true, no);
  for (const yes of ['Yes', 'yeah who is this', 'This is Bob', '?', 'speaking', 'no problem, yes']) assert.equal(saysNo(yes), false, yes);
});

test('text 2 goes out with the three animations', async () => {
  const pics = examplePictures();
  assert.deepEqual(
    pics,
    ['intro-1.mp4', 'intro-2.mp4', 'intro-3.mp4'].map((n) => `https://lead-calls-parkless.vercel.app/examples/${n}`),
  );
  for (const p of pics) assert.ok(existsSync(new URL(`../public/examples/${p.split('/').pop()}`, import.meta.url)), p);
  process.env.TWILIO_ACCOUNT_SID = 'ACtest';
  process.env.TWILIO_AUTH_TOKEN = 'tok';
  process.env.TWILIO_FROM = '+16025550100';
  let sent;
  const post = async (url, opts) => {
    sent = opts.body;
    return new Response(JSON.stringify({ sid: 'SM1', status: 'queued' }), { status: 201 });
  };
  await sendSms('602-555-0123', 'hi', post, pics);
  assert.deepEqual(sent.getAll('MediaUrl'), pics);
  await sendSms('602-555-0123', 'hi', post);
  assert.deepEqual(sent.getAll('MediaUrl'), []);
});

test('test numbers are read as ten digits, without doubles or junk', async () => {
  const { readTestPhones } = await import('../lib/testWords.js');
  assert.deepEqual(readTestPhones('(801) 555-0100, 801-555-0100; +1 602 555 0101\nnope'), ['8015550100', '6025550101']);
  assert.deepEqual(readTestPhones(''), []);
});

test('a Spanish speaker gets the fixed texts in Spanish, with alto named as a way to stop', () => {
  assert.equal(isSpanish('Hola, sí soy yo'), true);
  assert.equal(isSpanish('¿Quién es?'), true);
  assert.equal(isSpanish('yes sounds good'), false);
  assert.equal(isSpanish('ok'), false);
  const text = afterHello('Thomas', '', { spanish: true });
  assert.match(text, /Soy Thomas/);
  assert.match(text, /\balto\b/);
  assert.ok(isHello(hello('Ace Fence LLC', { spanish: true })));
  assert.match(afterYes({ spanish: true }), /Perfecto/);
  assert.match(afterYes({ spanish: true }), /\balto\b/);
  assert.equal(saysYes('Sí'), true);
  assert.equal(saysYes('Sí, por favor'), true);
  assert.equal(saysYes('claro'), true);
  assert.equal(saysNo('Número equivocado'), true);
  assert.equal(saysNo('Sí, soy yo'), false);
});

test('a Spanish ad is spotted from its post text', () => {
  assert.equal(isSpanish('¿Necesitas limpieza de patio? Llámanos hoy para una cotización gratis'), true);
  assert.equal(isSpanish('Servicio de plomería en Phoenix. Llame ahora, hablamos español'), true);
  assert.equal(isSpanish('Call or text for a free estimate. Licensed and insured'), false);
  assert.equal(isSpanish(null), false);
});

test('"I know them" text 2 is sent in his words, with no stop line added (it goes on the pitch since 2026-12-11 5:50 PM)', async () => {
  const { introMessage, STOP_LINE } = await import('../lib/consentWords.js');
  assert.equal(introMessage('Hey COMPANY NAME, how long have you been around?', 'Ace Fence'), 'Hey ace fence, how long have you been around?');
  assert.equal(STOP_LINE, "(if you say stop, we'll leave you alone)");
});

// Peron Tree Service, 2026-12-11: "Yes who's asking" gets a first name before the warm-up question.
test('asksWhoThisIs and withName', async () => {
  const { asksWhoThisIs, withName } = await import('../lib/consentWords.js');
  for (const t of ["Yes who's asking", 'Who is this?', 'yes. who dis', 'who’s this', 'Sí, ¿quién es?']) assert.ok(asksWhoThisIs(t), t);
  for (const t of ['Yes', 'Yes it is', 'whoever answers', 'wholesale only']) assert.ok(!asksWhoThisIs(t), t);
  assert.equal(withName('How long?', 'Drew Smith', 'Thomas'), "It's Drew! How long?");
  assert.equal(withName('How long?', '', 'Thomas Wright'), "It's Thomas! How long?");
  assert.equal(withName('¿Cuánto?', 'Thomas Wright', '', { spanish: true }), 'Soy Thomas. ¿Cuánto?');
});
