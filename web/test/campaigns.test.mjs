import assert from 'node:assert/strict';
import { test } from 'node:test';

// The Facebook ad text campaign (Thomas, 2026-12-12), next to the usual one. Needs a throwaway
// Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('the Facebook ad campaign has its own funnel, Reset and Bottleneck history', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { funnelHistory, pastFunnel, pointPeople, resetFunnel, textSteps, RESET_KEY } = await import('../lib/textSteps.js');
  await ensureSchema();
  const tag = `campaigns-${Date.now()}`;
  const ids = [];
  const keys = [RESET_KEY, `${RESET_KEY}:fbad`];
  try {
    await sql`delete from bot_settings where key in ${sql(keys)}`;
    const lead = async (/** @type {string} */ n, /** @type {string | null} */ campaign, /** @type {[string, string, string?][]} */ texts) => {
      const phone = `60255577${ids.length}0`;
      const [{ id }] =
        await sql`insert into leads (page_id, business, kind, phone, status, campaign) values (${`${tag}-${n}`}, ${n}, 'call', ${phone}, 'new', ${campaign}) returning id`;
      ids.push(id);
      for (const [i, [dir, body, pic]] of texts.entries())
        await sql`insert into texts (lead_id, phone, direction, body, pictures, created_at)
                  values (${id}, ${phone}, ${dir}, ${body}, ${pic ? sql.json([pic]) : null}, greatest(now() - ${`${10 - i} minutes`}::interval, (date_trunc('day', now() at time zone 'America/Phoenix') at time zone 'America/Phoenix') + ${`${i} milliseconds`}::interval))`;
      // (never before midnight in Phoenix: the funnel counts leads first texted today there, so a run just after midnight failed)
    };
    const adPic = `https://lead-calls-parkless.vercel.app/api/adpic/${'a'.repeat(32)}`;
    const video = 'https://lead-calls-parkless.vercel.app/examples/intro-1.mp4';
    // Facebook ad: said yes, said yes to the offer, got the examples, went quiet.
    await lead('ad-on', 'fbad', [
      ['out', 'Hey, is this your facebook ad?', adPic],
      ['in', 'yes'],
      [
        'out',
        "Nice. That ad would really grab attention with some animated words on it. I make animated flyers for businesses. Mind if I send you a few examples? (if you say stop, I'll leave you alone)",
      ],
      ['in', 'sure'],
      ['out', 'Which of these do you like best?', video],
    ]);
    // Facebook ad: never answered text 1 (its picture must not count as the examples).
    await lead('ad-quiet', 'fbad', [['out', 'Hey, is this your facebook ad?', adPic]]);
    // The usual campaign.
    await lead('usual', null, [['out', 'Is this usual?']]);
    const ad = await textSteps(1, 'fbad');
    const usual = await textSteps(1);
    assert.ok(ad && usual);
    assert.equal(ad.campaign, 'fbad');
    assert.equal(ad.texted, 2);
    assert.deepEqual(
      ad.rows.map((r) => [r.key, r.reached, r.stopped]),
      [
        ['ask', 2, 1],
        ['offer', 1, 0],
        ['examples', 1, 1],
        ['work', 0, 0],
        ['email', 0, 0],
        ['pack', 0, 0],
      ],
    );
    const mine = (/** @type {any} */ got) => got.people.filter((/** @type {any} */ p) => ids.map(String).includes(String(p.id)));
    // The usual funnel leaves the Facebook ad leads out.
    assert.deepEqual(
      mine(await pointPeople('ask', 1)).map((/** @type {any} */ p) => p.business),
      ['usual'],
    );
    assert.deepEqual(
      mine(await pointPeople('offer', 1, null, 'fbad')).map((/** @type {any} */ p) => [p.business, p.how]),
      [['ad-on', 'on']],
    );
    assert.equal(await pointPeople('years', 1, null, 'fbad'), null); // not a point of this campaign

    // Reset one campaign: the other keeps counting, and each has its own history.
    await resetFunnel('Thomas Wright', new Date(), 'fbad');
    assert.equal((await textSteps(1, 'fbad'))?.texted, 0);
    assert.ok(((await textSteps(1))?.texted || 0) >= 1);
    const [saved] = await funnelHistory('fbad');
    assert.equal(saved.data.rows[0].key, 'ask');
    assert.equal(saved.data.rows[1].reached, 1);
    assert.ok(!(await funnelHistory()).some((/** @type {any} */ h) => String(h.id) === String(saved.id)));
    const past = await pastFunnel(Number(saved.id));
    assert.equal(past?.campaign, 'Facebook ad');
    assert.equal(past?.talk.rows[1].key, 'offer');
    assert.deepEqual(
      mine(await pointPeople('examples', 1, Number(saved.id))).map((/** @type {any} */ p) => p.business),
      ['ad-on'],
    );
  } finally {
    await sql`delete from bot_settings where key in ${sql(keys)}`;
    await sql`delete from text_funnel_history where by_name = 'Thomas Wright'`;
    await sql`delete from texts where lead_id in ${sql(ids.length ? ids : [0])}`;
    await sql`delete from leads where id in ${sql(ids.length ? ids : [0])}`;
  }
});

const NOON = new Date('2026-12-11T19:00:00Z'); // noon in Phoenix

test('Facebook ad: text 1 is a picture of their own ad; their yes gets the offer with no videos', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) process.env[k] = 'test-not-real';
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { knowThem } = await import('../lib/knowThem.js');
  const { handleInbound } = await import('../lib/inbound.js');
  const { AD_FIRST_TEXT, AD_OFFER_TEXT } = await import('../lib/consentWords.js');
  const { GET } = await import('../app/api/adpic/[token]/route.js');
  await ensureSchema();
  const tag = `fbad-${Date.now()}`;
  const end = String(Date.now()).slice(-3);
  const phones = [`602566${end}1`, `602566${end}2`, `602566${end}3`];
  const sent = [];
  const send = async (/** @type {string} */ to, /** @type {string} */ body, /** @type {any} */ _post, /** @type {string[]} */ pictures) => {
    sent.push({ to, body, pictures });
    return { sid: `SM${tag}${sent.length}`, status: 'queued' };
  };
  const ids = [];
  try {
    await sql`delete from bot_settings where key = 'test_phones'`;
    await sql`insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'`;
    await sql`insert into bot_settings (key, value) values ('mode', 'on') on conflict (key) do update set value = 'on'`;
    const urls = [null, null, 'https://scontent.xx.fbcdn.net/v/t39/ad.jpg?oe=6789'];
    for (const [i, p] of phones.entries()) {
      const [row] =
        await sql`insert into leads (page_id, business, kind, phone, status, ad_image_url) values (${`${tag}-${i}`}, ${`Pool Co ${i} LLC`}, 'call', ${p}, 'new', ${urls[i]}) returning id`;
      ids.push(row.id);
    }
    const [saved, none, fromFacebook] = ids;
    await sql`insert into dnc_checks (phone, listed) values ${sql(phones.map((p) => [p, false]))} on conflict (phone) do update set listed = false, checked_at = now()`;
    // The lead search kept a copy of this one's ad (leadfinder/pgstore.py save_ad_picture).
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    await sql`insert into lead_pictures (lead_id, media_type, data) values (${saved}, 'image/jpeg', ${jpeg})`;

    // The Call card offers the Facebook campaigns only when the picture really loads (Thomas, 2026-12-14).
    const { hasAdPicture } = await import('../lib/adPicture.js');
    const live = `https://scontent.xx.fbcdn.net/v/t39/live.jpg?oe=${Math.floor(Date.now() / 1000 + 86400).toString(16)}`;
    const refused = async () => new Response('no', { status: 403, headers: { 'content-type': 'text/html' } });
    const works = async () => new Response(jpeg, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    const card = async (/** @type {string} */ k) =>
      (
        await sql`insert into leads (page_id, business, kind, status, ad_image_url) values (${`${tag}-card-${k}`}, 'Card Co', 'message', 'new', ${live}) returning id, ad_image_url`
      )[0];
    assert.equal(await hasAdPicture({ id: saved, ad_image_url: null }), true);
    assert.equal(await hasAdPicture({ id: none, ad_image_url: null }), false);
    const bad = await card('bad');
    ids.push(bad.id);
    assert.equal(await hasAdPicture(bad, { fetcher: /** @type {any} */ (refused) }), false);
    assert.equal((await sql`select ad_image_url from leads where id = ${bad.id}`)[0].ad_image_url, null);
    const good = await card('good');
    ids.push(good.id);
    assert.equal(await hasAdPicture(good, { fetcher: /** @type {any} */ (works) }), true);
    assert.equal((await sql`select count(*)::int as n from lead_pictures where lead_id = ${good.id}`)[0].n, 1);

    // Before the tap the picture is not served: Twilio may fetch it only for a lead in the campaign.
    const [{ token }] = await sql`select token from lead_pictures where lead_id = ${saved}`;
    const get = (/** @type {string} */ t) => GET(new Request(`https://x/api/adpic/${t}`), { params: Promise.resolve({ token: t }) });
    assert.equal((await get(token)).status, 404);

    const res = await knowThem(saved, 'Thomas Wright', { now: NOON, send, campaign: 'fbad' });
    assert.deepEqual(res, { ok: true, sent: true });
    assert.equal(sent[0].body, AD_FIRST_TEXT);
    assert.equal(sent[0].pictures.length, 1);
    assert.match(sent[0].pictures[0], new RegExp(`/api/adpic/${token}$`));
    const [lead] = await sql`select * from leads where id = ${saved}`;
    assert.equal(lead.campaign, 'fbad');
    const [consent] = await sql`select intro, wording from text_consents where phone = ${phones[0]}`;
    assert.equal(consent.intro, true);
    // Now Twilio can fetch it, by its token only.
    const pic = await get(token);
    assert.equal(pic.status, 200);
    assert.equal(pic.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual(Buffer.from(await pic.arrayBuffer()), jpeg);
    assert.equal((await get('b'.repeat(32))).status, 404);
    assert.equal((await get('../etc')).status, 404);

    // "Yes": the offer (animated words would help that ad, may I send examples), no videos yet.
    const [{ id: yes }] = await sql`insert into texts (lead_id, phone, direction, body) values (${saved}, ${phones[0]}, 'in', 'Yes') returning id`;
    await handleInbound({ lead, phone: phones[0], body: 'Yes', textId: yes, send });
    assert.equal(sent.length, 2);
    assert.equal(sent[1].body, AD_OFFER_TEXT);
    assert.ok(!sent[1].pictures?.length);
    // Their answer to the offer goes to the bot (which sends the videos with its pitch).
    const [{ id: sure }] = await sql`insert into texts (lead_id, phone, direction, body) values (${saved}, ${phones[0]}, 'in', 'sure send them') returning id`;
    assert.equal(await handleInbound({ lead, phone: phones[0], body: 'sure send them', textId: sure, send }), 'bot_started');

    // No ad picture at all: refused, nothing sent, nothing marked.
    assert.match((await knowThem(none, 'Thomas Wright', { now: NOON, send, campaign: 'fbad' })).error, /no picture/);
    assert.equal(sent.length, 2);
    const [untouched] = await sql`select campaign from leads where id = ${none}`;
    assert.equal(untouched.campaign, null);

    // An older lead with only Facebook's address: a copy is fetched at the tap.
    const fetcher = async () => new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } });
    assert.equal((await knowThem(fromFacebook, 'Thomas Wright', { now: NOON, send, campaign: 'fbad', fetcher: /** @type {any} */ (fetcher) })).ok, true);
    assert.equal(sent.length, 3);
    assert.match(sent[2].pictures[0], /\/api\/adpic\/[0-9a-f]{32}$/);
  } finally {
    await sql`delete from text_consents where phone in ${sql(phones)}`;
    await sql`delete from texts where phone in ${sql(phones)}`;
    await sql`delete from leads where id in ${sql(ids.length ? ids : [0])}`;
    await sql.end();
  }
});

test('Facebook ad wording: lower-case facebook, the stop line on text 2 (the offer), not text 1, no exclamation points', async () => {
  const { AD_FIRST_TEXT, AD_OFFER_TEXT, askAgain, isAdAsk, isSpanishAsk, AD_FIRST_TEXT_ES, AD_OFFER_TEXT_ES, sentExamples } = await import('../lib/consentWords.js');
  assert.equal(AD_FIRST_TEXT, 'Hey, is this your facebook ad?');
  assert.equal(
    AD_OFFER_TEXT,
    "Nice. That ad would really grab attention with some animated words on it. I make animated flyers for businesses. Mind if I send you a few examples? (if you say stop, I'll leave you alone)",
  );
  assert.ok(!/stop/i.test(AD_FIRST_TEXT + AD_FIRST_TEXT_ES));
  assert.ok(AD_OFFER_TEXT_ES.endsWith('(si dice alto o stop, lo dejo en paz)'));
  assert.ok(!/[!]/.test(AD_FIRST_TEXT + AD_OFFER_TEXT));
  assert.ok(isAdAsk(AD_FIRST_TEXT) && isAdAsk(AD_FIRST_TEXT_ES) && !isAdAsk('Is this sunny pools?'));
  assert.ok(isSpanishAsk(AD_FIRST_TEXT_ES));
  // "Is this Michael?": our name, then the question again.
  assert.equal(askAgain(AD_FIRST_TEXT, 'Thomas Wright', null), "No, it's Thomas. Is this your facebook ad?");
  assert.ok(!sentExamples(['https://x/api/adpic/abc']));
  assert.ok(sentExamples(['https://x/examples/intro-1.mp4']));
  const { isFacebookPicture } = await import('../lib/adPicture.js');
  assert.ok(isFacebookPicture('https://scontent.xx.fbcdn.net/v/a.jpg?oe=1'));
  for (const bad of ['http://scontent.xx.fbcdn.net/a.jpg', 'https://fbcdn.net.evil.com/a.jpg', 'https://example.com/a.jpg', '', null, '/api/pictures/abc'])
    assert.ok(!isFacebookPicture(bad), String(bad));
  // Facebook's addresses end at `oe` (seconds, hex): an expired one is no picture to send (Thomas, 2026-12-14).
  const { liveFacebookPicture, isAdPicture } = await import('../lib/adPicture.js');
  const now = Date.UTC(2026, 11, 14);
  const at = (/** @type {number} */ ms) =>
    `https://scontent.xx.fbcdn.net/v/a.jpg?stp=x&oe=${Math.floor(ms / 1000)
      .toString(16)
      .toUpperCase()}`;
  assert.ok(liveFacebookPicture(at(now + 86400000), now));
  assert.ok(!liveFacebookPicture(at(now - 86400000), now));
  assert.ok(!isAdPicture(at(now - 86400000)));
  assert.ok(liveFacebookPicture('https://scontent.xx.fbcdn.net/v/a.jpg', now));
  assert.ok(!liveFacebookPicture('https://example.com/a.jpg', now));
});
