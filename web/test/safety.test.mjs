import assert from 'node:assert/strict';
import test from 'node:test';
import {
  asksNoFollowUp,
  disallowedLinks,
  escalationReasons,
  isCarrierOptOutKeyword,
  isResubscribeKeyword,
  latestStopRequest,
  liabilityFlags,
  stopNeedsPersonReasons,
  stopRequestReason,
  isAutomatedWelcome,
  withoutSenderFinePrint,
  wantsSomethingAfterStop,
  CRISIS_REASON,
} from '../lib/safety.js';

test('stop requests in everyday words (the Kaizen rules)', () => {
  for (const t of [
    'STOP',
    'stop!!',
    'Unsubscribe',
    'please remove me from your contact list',
    'leave me alone',
    'Stop texts',
    'revoke',
    'WHOA! STOP! I already have someone',
    'I never signed up for this, stop',
    "don't text me again",
    'take me off your list',
    'lose my number',
  ]) {
    assert.ok(stopRequestReason(t), t);
  }
  for (const t of ['can you stop by Tuesday?', 'how much is it', 'cancel my order', 'sounds good', 'not interested', 'no thanks']) {
    assert.equal(stopRequestReason(t), null, t);
  }
});

test('Spanish stop requests are honored, and ordinary Spanish is not a stop', () => {
  for (const t of [
    'ALTO',
    'Parar',
    'baja',
    'CANCELAR',
    'Alto por favor',
    'por favor quítenme de la lista',
    'ya no me manden mensajes',
    'Dejen de enviar textos',
    'no quiero más mensajes',
    'déjenme en paz',
    'Quiero darme de baja',
    'no más',
  ]) {
    assert.ok(stopRequestReason(t), t);
  }
  for (const t of ['Hola, me interesa', 'cuánto cuesta', 'sí, mándame los ejemplos', 'para qué sirve', 'me gusta el segundo', 'cuándo pueden venir']) {
    assert.equal(stopRequestReason(t), null, t);
  }
  assert.ok(!isCarrierOptOutKeyword('ALTO'), 'the phone company does not know it, so the bot confirms');
});

test('the liability checks also read Spanish texts', () => {
  const codes = (t, leadTexts = []) => liabilityFlags(t, { leadTexts }).map((f) => f.code);
  assert.deepEqual(codes('Le damos una garantía de por vida'), ['guarantee']);
  assert.deepEqual(codes('Le hacemos un descuento si paga hoy'), ['discount_not_approved']);
  assert.deepEqual(codes('Es gratis, sin costo'), ['discount_not_approved']);
  assert.deepEqual(codes('Le devolvemos su dinero con reembolso'), ['refund_promise']);
  assert.deepEqual(codes('Estará listo en 10 minutos'), ['delivery_time_promise']);
  assert.deepEqual(codes('Solo hoy, última oportunidad'), ['pressure']);
  assert.deepEqual(codes('No podemos garantizar más clientes, no prometemos nada'), []);
  assert.deepEqual(codes('El volante de calidad cuesta $19.19 con su código. Mire ejemplos en wrightaisolutions.org'), []);
  assert.deepEqual(codes('Sí, pongo su descuento del 20% en el volante', ['quiero un descuento del 20% en el volante']), []);
});

test('the phone company answers STOP itself, so only everyday wording gets our confirmation', () => {
  assert.ok(isCarrierOptOutKeyword('Stop.'));
  assert.ok(!isCarrierOptOutKeyword('please remove me'));
  assert.ok(isResubscribeKeyword('START'));
  assert.ok(asksNoFollowUp('no need to follow up'));
  assert.ok(!asksNoFollowUp('sure, follow up next week'));
});

test('an earlier stop request counts until they text START', () => {
  const at = new Date();
  assert.equal(
    latestStopRequest([
      { direction: 'in', body: 'remove me', created_at: at },
      { direction: 'out', body: 'ok' },
      { direction: 'in', body: 'hello?' },
    ]).text,
    'remove me',
  );
  assert.equal(
    latestStopRequest([
      { direction: 'in', body: 'remove me' },
      { direction: 'in', body: 'START' },
    ]),
    null,
  );
  assert.equal(latestStopRequest([{ direction: 'out', body: 'stop by any time' }]), null);
});

test('replies a person must read', () => {
  assert.deepEqual(escalationReasons('I want a refund or I will sue'), ['legal or complaint wording', 'refund or billing dispute']);
  assert.equal(escalationReasons('I don’t want to live anymore')[0], CRISIS_REASON);
  assert.ok(escalationReasons('can you call me').length);
  assert.ok(escalationReasons("where's my flyer, I paid yesterday").length);
  // A roofer or plumber talking about their trade is not an emergency.
  assert.deepEqual(escalationReasons('we fix leaks and fire damage, how much for the animated one?'), []);
  // A wrong number that asks to stop needs nothing more once texts stop.
  assert.deepEqual(stopNeedsPersonReasons('wrong number, stop'), []);
});

test('only our own site may be linked', () => {
  assert.deepEqual(disallowedLinks('Examples at wrightaisolutions.org and https://www.wrightaisolutions.org/order'), []);
  assert.deepEqual(disallowedLinks('see bit.ly/abc'), ['bit.ly']);
  assert.equal(disallowedLinks('go to https://wrightaisolutions.com now').length, 1);
  assert.deepEqual(disallowedLinks('Quality is $19.19, Animated $25.79'), []);
  // Their own website, which the bot asks for (it goes on the flyer), may be repeated back.
  assert.equal(liabilityFlags('Got it, acefence.com goes on the flyer.', { leadTexts: ['our site is www.AceFence.com'] }).length, 0);
  assert.equal(liabilityFlags('Got it, acefence.com goes on the flyer.').length, 1);
});

test('wording in a bot text that a person should read', () => {
  const codes = (t, o) => liabilityFlags(t, o).map((f) => f.code);
  assert.deepEqual(codes('Quality flyer is $19.19 at wrightaisolutions.org. No refunds, sorry.'), []);
  assert.deepEqual(codes('Guaranteed to work'), ['guarantee']);
  assert.deepEqual(codes('I can do it for $10'), ['price_not_approved']);
  assert.deepEqual(codes('Yes $10 works', { leadTexts: ['would you take 10?'] }), []);
  assert.ok(codes('This will get you more calls').includes('results_promise'));
  assert.ok(codes("I'm a real person").includes('claims_to_be_human'));
  assert.ok(codes('You will have it within 2 hours').includes('delivery_time_promise'));
  assert.ok(codes('I can give you 20% off').includes('discount_not_approved'));
});

test('a texted card number is hidden before it is kept, and a person is told', async () => {
  const { hideCardNumbers, CARD_REMOVED } = await import('../lib/safety.js');
  for (const said of ['its 4111 1111 1111 1111', 'card 4111-1111-1111-1111 exp 04/29', '378282246310005', 'my card is 5555555555554444.']) {
    const kept = hideCardNumbers(said);
    assert.ok(kept.includes(CARD_REMOVED), said);
    assert.ok(!/\d{4}[ -]?\d{4}[ -]?\d{4}/.test(kept), kept);
    assert.deepEqual(escalationReasons(kept), ['payment or personal details sent by text']);
  }
  // Phone numbers, prices, order numbers and long numbers that are not cards stay as they are.
  for (const said of ['call me at 602-555-0120', '$50 off any repair over $300', 'order 20261208-7e8cefd2', '1234 5678 9012 3456', 'ROC 123456 since 1998']) {
    assert.equal(hideCardNumbers(said), said);
  }
});

test('asking whether cards are accepted is for the bot, not a hand-off', () => {
  assert.deepEqual(escalationReasons('do you take credit card?'), []);
  assert.deepEqual(escalationReasons('can I just give you my card number'), []);
  assert.deepEqual(escalationReasons('my cvv is 123'), ['payment or personal details sent by text']);
});

test('the bot may talk about the deal on their flyer without a flag', () => {
  const said = ['$50 off any repair over $300', '10% off and free estimates'];
  assert.deepEqual(liabilityFlags('What price or deal should it show, like a starting price or a discount you offer?'), []);
  assert.deepEqual(liabilityFlags('Got it, fence repair with $50 off any repair over $300.', { leadTexts: said }), []);
  assert.deepEqual(
    liabilityFlags('So the flyer says 10% off, right?', { leadTexts: said }).map((f) => f.code),
    [],
  );
  assert.deepEqual(
    liabilityFlags('Sure, I can give you a discount').map((f) => f.code),
    ['discount_not_approved'],
  );
  assert.deepEqual(
    liabilityFlags('You get 10% off', { leadTexts: ['can I get 10% off?'] }).map((f) => f.code),
    ['discount_not_approved'],
  );
});

// The same list of bot texts is judged by the bot's own check before sending (leadfinder/textbot.py)
// and by this one after sending; tests/test_textbot.py runs it too, so the two can't drift apart.
test('wording rules give the same verdict as the bot (tests/bot-wording.json)', async () => {
  const { readFileSync } = await import('node:fs');
  const { cases } = JSON.parse(readFileSync(new URL('../../tests/bot-wording.json', import.meta.url), 'utf8'));
  assert.ok(cases.length >= 10);
  for (const c of cases) assert.equal(liabilityFlags(c.text).length > 0, c.blocked, c.text);
});

test('"sale" about our price is flagged, their own sale may be repeated back', () => {
  assert.ok(liabilityFlags('All our flyers are on sale this week.').some((f) => f.code === 'discount_not_approved'));
  assert.equal(liabilityFlags('Got it, your holiday sale goes on the flyer.', { leadTexts: ['we are running a holiday sale, 20% off'] }).length, 0);
});

// Gecko Service Pros, 2026-12-11: our "Is this Gecko Service Pros?" got their texting system's welcome,
// and the bot took its "To opt-out, reply STOP" as a stop request.
const GECKO_WELCOME =
  '[Gecko Service Pros Inc.]: You are now opted-in to receive SMS messages. For help, reply HELP. To opt-out, reply STOP. Message and data rates may apply. Message frequency varies.';

test("a business's own opt-in welcome is not a stop request, and is an automatic message", () => {
  assert.equal(stopRequestReason(GECKO_WELCOME), null);
  assert.equal(isAutomatedWelcome(GECKO_WELCOME), true);
  for (const t of ['Txt STOP to end, HELP for help. Msg&data rates may apply.', 'You have been subscribed to Ace Fence alerts. Reply STOP to unsubscribe.']) {
    assert.equal(stopRequestReason(t), null, t);
    assert.equal(isAutomatedWelcome(t), true, t);
  }
  // The person who answered a minute later.
  const noel = 'Noel P. from Gecko Service Pros Inc.:\n\nYes it is, what can we help you with today?';
  assert.equal(stopRequestReason(noel), null);
  assert.equal(isAutomatedWelcome(noel), false);
  // A real answer with their footer under it: an answer, not a stop, not automatic.
  assert.equal(stopRequestReason('Yes this is Bob. Reply STOP to opt out.'), null);
  assert.equal(isAutomatedWelcome('Yes this is Bob. Reply STOP to opt out.'), false);
  assert.equal(withoutSenderFinePrint('Yes this is Bob. Reply STOP to opt out.'), 'Yes this is Bob.');
});

test('a real stop request still counts with fine print around it, or when a person asks how', () => {
  for (const t of [
    'STOP. Reply STOP to opt out',
    'Stop texting me\nReply STOP to unsubscribe',
    'please remove me. Msg & data rates may apply.',
    'How do I opt out, reply stop?',
    'I want to unsubscribe, reply STOP',
    'Reply STOP',
    'STOP',
    'opt out',
    `${GECKO_WELCOME}\nSTOP`,
  ]) {
    assert.ok(stopRequestReason(t), t);
    assert.equal(isAutomatedWelcome(t), false, t);
  }
});

test('after a stop, insults need no person; questions, interest and legal words do', () => {
  for (const t of ['You guys are jackasses 🖕🖕', 'lol', 'not interested', 'fuck off', 'scam', 'Not interested stop texting me']) {
    assert.equal(wantsSomethingAfterStop(t), false, t);
    assert.deepEqual(stopNeedsPersonReasons(t), [], t);
  }
  for (const t of ['how much was it?', 'actually send me the info', 'sorry, I changed my mind', 'START']) assert.equal(wantsSomethingAfterStop(t), true, t);
  assert.deepEqual(stopNeedsPersonReasons('STOP or I will sue you'), ['legal or complaint wording']);
});
