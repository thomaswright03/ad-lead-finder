import { createHash, scryptSync } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { PASSWORDS } from '../playwright.config.mjs';
import { db, SITE, WEB, WEB_NO_DB } from './helpers.mjs';

// The owner signs in at /owner (its own page, cookie and table). No email is set up in these tests, so
// there is no emailed-code step.
async function signIn(page) {
  await page.goto(`${WEB}/owner`);
  await page.fill('input[name=name]', 'Tester');
  await page.fill('input[name=password]', PASSWORDS.app);
  await page.locator('form button').click();
  await page.waitForURL(`${WEB}/`);
}

test('call queue: Do Not Call numbers stay out, an outcome is logged once, the next lead comes up', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const main = page.locator('main');
  await expect(main).not.toContainText(/E2E Business 2\b/);
  await expect(main).not.toContainText(/E2E Business 3\b/);
  await expect(main).toContainText('kept out of this queue');
  const first = (await page.locator('article.lead h2').innerText()).trim();
  // Only who to call and the two cards: no texting box, and no outcome buttons until one is opened.
  await expect(page.locator('article.lead a[href^="tel:"]')).toHaveCount(1);
  await expect(page.locator('article.lead textarea')).toHaveCount(0);
  await expect(page.locator('button.choice')).toHaveCount(0);
  await page.getByRole('button', { name: /Didn't Answer/ }).click();
  await expect(page.locator('button.choice b')).toHaveText(['Disconnected Number', 'Rang and no answer', "Didn't ring (straight to voicemail)"]);
  await page.locator('button.choice', { hasText: 'Rang and no answer' }).dblclick();
  await expect(page.locator('article.lead h2')).not.toHaveText(first, { timeout: 15_000 });
  // The undo bar shows for ten seconds.
  await expect(page.locator('.undo')).toContainText('Saved: Rang and no answer');
  await expect(page.locator('.undo')).toContainText(first);
  const sql = db();
  try {
    const [{ n }] = await sql`select count(*)::int as n from activities a join leads l on l.id = a.lead_id where l.business = ${first}`;
    const [{ attempts }] = await sql`select attempts from leads where business = ${first}`;
    expect(n).toBe(1);
    expect(attempts).toBe(1);
  } finally {
    await sql.end();
  }
});

test('call card: "Wants to buy now" saves the order and shows the pay link until Done', async ({ page }) => {
  await signIn(page);
  const first = (await page.locator('article.lead h2').innerText()).trim();
  await page.getByRole('button', { name: /^Answered/ }).click();
  await expect(page.locator('button.choice b')).toHaveText([
    'Wants to buy now',
    'Interested',
    'Requested an email',
    'Not Interested',
    'Wrong Number',
    'AI/Robot answered',
    'DO NOT CONTACT AGAIN',
  ]);
  await page.locator('button.choice', { hasText: 'Wants to buy now' }).click();
  const form = page.locator('form.cc-buy');
  await form.locator('.cc-pkg', { hasText: 'Animated flyer' }).first().click();
  await form.locator('input[name=email]').fill('owner@e2e-business.example');
  // Website prices, unless the promo price is ticked.
  await expect(form.locator('.cc-pkg').first()).toContainText('$39.99');
  await form.getByLabel(/Give them the promo price/).check();
  await expect(form.locator('.cc-pkg').first()).toContainText('$25.79');
  await form.getByLabel(/Give them the promo price/).uncheck();
  await form.locator('input[name=notes]').fill('card 4242 4242 4242 4242');
  await form.getByRole('button', { name: 'Create pay link' }).click();
  await expect(form.getByRole('alert')).toContainText('card number');
  await form.locator('input[name=notes]').fill('');
  await form.getByRole('button', { name: 'Create pay link' }).click();
  const done = page.locator('.cc-done');
  await expect(done).toContainText(/Order WAS-\d+ saved/);
  await expect(done.locator('.cc-link input')).toHaveValue(/^https:\/\/wrightaisolutions\.org\/pay\/\d{8}-[0-9a-f]{32}$/);
  await expect(done).toContainText('The text did not go out'); // no texting service in these tests
  await expect(done).toContainText(/The email to .* did not go out/); // so it was emailed instead, and no email service either
  await expect(page.locator('article.lead h2')).toHaveText(first); // still on this lead
  const sql = db();
  try {
    const [order] = await sql`select status, data from orders where data->>'business' = ${first}`;
    expect(order.status).toBe('unpaid');
    expect([order.data.source, order.data.package, order.data.email, order.data.promo]).toEqual(['call', 'animated', 'owner@e2e-business.example', '']);
    await done.getByRole('button', { name: 'Done' }).click();
    await expect(page.locator('article.lead h2')).not.toHaveText(first, { timeout: 15_000 });
    const [lead] =
      await sql`select status, (select count(*)::int from lead_tags t where t.lead_id = l.id and t.tag = 'ai-order-link-sent') as tagged from leads l where business = ${first}`;
    expect([lead.status, lead.tagged]).toEqual(['interested', 1]);
  } finally {
    await sql.end();
  }
});

test('an unpaid order at the website price can be given the promo price from Messages', async ({ page }) => {
  const sql = db();
  const id = `20261231-${'ab'.repeat(16)}`;
  try {
    const [lead] = await sql`insert into leads (page_id, business, kind, phone, status) values ('e2e-promo', 'Promo Pools', 'call', '602-555-0199', 'interested') returning id`;
    await sql`insert into texts (lead_id, phone, direction, body) values (${lead.id}, '6025550199', 'in', 'thats a lot, can you do better?')`;
    await sql`insert into lead_tags (lead_id, tag) values (${lead.id}, 'ai-order-link-sent')`;
    const data = {
      id,
      package: 'animated',
      price: 39.99,
      fullPrice: 39.99,
      promo: '',
      business: 'Promo Pools',
      email: 'pat@e2e.example',
      service: 'Pools',
      leadId: String(lead.id),
      source: 'text',
    };
    await sql`insert into orders (id, status, data) values (${id}, 'unpaid', ${sql.json(data)})`;
    await signIn(page);
    await page.goto(`${WEB}/texts?c=6025550199`);
    const box = page.locator('form.promo-link');
    await expect(box).toContainText('Not paid yet: Animated flyer, $39.99');
    await box.getByRole('button', { name: 'Text them the promo price, $25.79' }).click();
    await expect(box.getByRole('alert')).toContainText('at the promo price now, but the text did not go out'); // no texting service in these tests
    await expect(box).toContainText('$25.79 (promo price)');
    await page.goto(`${SITE}/pay/${id}`);
    await expect(page.locator('dl.pay-rows').first()).toContainText('$25.79');
  } finally {
    await sql`delete from orders where id = ${id}`;
    await sql`delete from leads where page_id = 'e2e-promo'`;
    await sql.end();
  }
});

test('call card: "Requested an email" saves their address and lists the lead under Emails', async ({ page }) => {
  await signIn(page);
  const first = (await page.locator('article.lead h2').innerText()).trim();
  await page.getByRole('button', { name: /^Answered/ }).click();
  await page.locator('button.choice', { hasText: 'Requested an email' }).click();
  const form = page.locator('form.cc-email');
  // The caller cannot change the email: it goes out in the owner's wording.
  await expect(form).toContainText(`The flyers we talked about, ${first}`);
  await expect(form.locator('input[name=subject], textarea')).toHaveCount(0);
  await form.locator('input[name=email]').fill('Owner.E2E@Gmail.com');
  await form.getByRole('button', { name: 'Save and send email' }).click();
  // The card moves on at once; the email waits out the undo bar.
  await expect(page.locator('.undo')).toContainText('first email goes out in');
  await expect(page.locator('article.lead h2')).not.toHaveText(first, { timeout: 15_000 });
  await expect(page.locator('.undo-slot')).toContainText('First email NOT sent', { timeout: 20_000 }); // no email service in these tests
  const sql = db();
  try {
    const [lead] = await sql`select id, email, status, (select count(*)::int from lead_tags t where t.lead_id = l.id and t.tag = 'email-requested') as tagged
      from leads l where business = ${first}`;
    expect([lead.email, lead.status, lead.tagged]).toEqual(['owner.e2e@gmail.com', 'messaged', 1]);
    await page.goto(`${WEB}/emails`);
    await expect(page.locator('.convo', { hasText: first })).toContainText('To email');
  } finally {
    await sql.end();
  }
});

test('call card: an address whose domain cannot take email is caught while still on the call', async ({ page }) => {
  await signIn(page);
  await page.getByRole('button', { name: /^Answered/ }).click();
  await page.locator('button.choice', { hasText: 'Requested an email' }).click();
  const form = page.locator('form.cc-email');
  await form.locator('input[name=email]').fill('owner@gmail.invalid');
  await form.getByRole('button', { name: 'Save and send email' }).click();
  await expect(form.getByRole('alert')).toContainText("can't receive email");
  // They confirm that is what was said: "Bad email" logs it and the lead is called again tomorrow.
  const first = (await page.locator('article.lead h2').innerText()).trim();
  await form.getByRole('button', { name: 'Bad email' }).click();
  await expect(page.locator('article.lead h2')).not.toHaveText(first, { timeout: 15_000 });
  const sql = db();
  try {
    const [lead] = await sql`select l.email, l.status, l.next_follow_up = (now() at time zone 'America/Phoenix')::date + 1 as tomorrow,
      (select outcome from activities a where a.lead_id = l.id and a.outcome <> 'note' order by id desc limit 1) as last from leads l where business = ${first}`;
    expect(lead.email).not.toBe('owner@gmail.invalid');
    expect([lead.status, lead.tomorrow, lead.last]).toEqual(['callback', true, 'bad_email']);
  } finally {
    await sql.end();
  }
});

test('call card: Undo after "Requested an email" takes the address back and no email goes', async ({ page }) => {
  await signIn(page);
  const first = (await page.locator('article.lead h2').innerText()).trim();
  await page.getByRole('button', { name: /^Answered/ }).click();
  await page.locator('button.choice', { hasText: 'Requested an email' }).click();
  await page.locator('form.cc-email input[name=email]').fill('undo.e2e@gmail.com');
  await page.locator('form.cc-email').getByRole('button', { name: 'Save and send email' }).click();
  await page.locator('.undo').getByRole('button', { name: /Undo/ }).click();
  await expect(page.locator('.undo-slot')).toContainText('Undone');
  const sql = db();
  try {
    const [lead] = await sql`select id, email, (select count(*)::int from lead_tags t where t.lead_id = l.id and t.tag = 'email-requested') as tagged
      from leads l where business = ${first}`;
    expect([lead.email, lead.tagged]).toEqual([null, 0]);
    expect((await sql`select 1 from emails where lead_id = ${lead.id}`).length).toBe(0);
    await page.waitForTimeout(16_000); // past the server's backstop: still nothing
    expect((await sql`select 1 from emails where lead_id = ${lead.id}`).length).toBe(0);
  } finally {
    await sql.end();
  }
});

test('Settings > Email scripts: the owner\'s wording is what "Requested an email" sends', async ({ page }) => {
  await signIn(page);
  await page.goto(`${WEB}/settings`);
  const box = page.locator('#email-scripts');
  await box.locator('input[name=subject_after_call]').fill('Your flyer examples, {business}');
  await box.getByRole('button', { name: 'Save email scripts' }).click();
  await expect(box.locator('.chip', { hasText: 'Your wording' })).toBeVisible();
  await page.goto(`${WEB}/`);
  const first = (await page.locator('article.lead h2').innerText()).trim();
  await page.getByRole('button', { name: /^Answered/ }).click();
  await page.locator('button.choice', { hasText: 'Requested an email' }).click();
  await expect(page.locator('form.cc-email')).toContainText(`Your flyer examples, ${first}`);
  await page.goto(`${WEB}/settings`);
  await page.locator('#email-scripts').getByRole('button', { name: 'Back to the original wording' }).click();
  await expect(page.locator('#email-scripts input[name=subject_after_call]')).toHaveValue('The flyers we talked about, {business}');
});

test('call card: Undo puts the lead back as it was', async ({ page }) => {
  await signIn(page);
  const first = (await page.locator('article.lead h2').innerText()).trim();
  await page.getByRole('button', { name: /^Answered/ }).click();
  await page.locator('button.choice', { hasText: 'Not Interested' }).click();
  await expect(page.locator('article.lead h2')).not.toHaveText(first, { timeout: 15_000 });
  await page.locator('.undo').getByRole('button', { name: /Undo/ }).click();
  await expect(page.locator('.undo')).toContainText(`Undone. ${first} is back`);
  const sql = db();
  try {
    const [lead] = await sql`select status, attempts, (select count(*)::int from activities a where a.lead_id = l.id) as n from leads l where business = ${first}`;
    expect([lead.status, lead.attempts, lead.n]).toEqual(['new', 0, 0]);
  } finally {
    await sql.end();
  }
  await page.reload();
  await expect(page.locator('article.lead h2')).toHaveText(first);
});

// Thomas, 2026-12-11: Results is strictly about texts. The calling pie, rates and leaderboards are gone.
test('Results is about texts only, with one period control', async ({ page }) => {
  await signIn(page);
  await page.goto(`${WEB}/report`);
  const main = page.locator('main');
  await expect(main).toContainText('first texts sent');
  await expect(main).toContainText('Ready to text');
  // Thomas, 2026-12-15: "Money asked for" (all time) is the first thing on the page.
  await expect(page.locator('main > .rs-asked')).toContainText('Money asked for');
  await expect(page.locator('main > *').first()).toHaveClass(/rs-asked/);
  await expect(page.locator('.callstats')).toHaveCount(0);
  for (const gone of ['Calling', 'calls today', 'Call outcomes', 'Calls per day', 'call or text']) await expect(main).not.toContainText(gone);
  await page.locator('.rs-range').getByRole('link', { name: 'Last 7 days', exact: true }).click();
  await expect(page).toHaveURL(/days=7/);
  await expect(page.locator('.rs-range a.on')).toHaveText('Last 7 days');
  await expect(main).toContainText('first texts sent');
});

// Thomas, 2026-12-12: each text campaign has its own funnel; the picker keeps the days shown.
test('Results: the campaign picker switches the text funnel and keeps the period', async ({ page }) => {
  await signIn(page);
  await page.goto(`${WEB}/report?days=7`);
  const pick = page.locator('.rs-campaigns');
  await expect(pick.locator('a.on')).toHaveText('Is this COMPANY?');
  await pick.getByRole('link', { name: 'Facebook ad', exact: true }).click();
  await expect(page).toHaveURL(/days=7&campaign=fbad/);
  await expect(pick.locator('a.on')).toHaveText('Facebook ad');
  await expect(page.locator('.rs-talk')).toContainText('Is this your ad?');
  await expect(page.locator('.rs-range a.on')).toHaveText('Last 7 days');
});

// Thomas, 2026-12-12: click a stretch of the bottleneck funnel to see each lead who went through it.
test('Results funnel: clicking a step lists the leads who got there, linked to their texts', async ({ page }) => {
  const sql = db();
  const page_id = `e2e-funnel-${Date.now()}`;
  const [{ id }] = await sql`insert into leads (page_id, business, kind, phone, status) values (${page_id}, 'E2E Funnel Pools', 'call', '6025557788', 'new') returning id`;
  try {
    // Reset times from other tests would hide this lead: it counts only if first texted after the reset.
    await sql`delete from bot_settings where key = 'text_funnel_reset_at'`;
    await sql`insert into texts (lead_id, phone, direction, body) values (${id}, '6025557788', 'out', 'Is this E2E Funnel Pools?')`;
    await signIn(page);
    await page.goto(`${WEB}/report?days=1`);
    const row = page.locator('.tp-row').first();
    await expect(page.locator('.tp-people')).toHaveCount(0); // nothing read until a step is opened
    await row.locator('.tp-name').click();
    const list = row.locator('.tp-people');
    const link = list.getByRole('link', { name: 'E2E Funnel Pools' });
    await expect(link).toHaveAttribute('href', '/texts?c=6025557788');
    await expect(list).toContainText('Dropped here');
    await row.getByRole('button', { name: 'Hide the list' }).click();
    await expect(list).toHaveCount(0);
  } finally {
    await sql`delete from texts where lead_id = ${id}`;
    await sql`delete from leads where id = ${id}`;
    await sql.end();
  }
});

// Thomas, 2026-12-12: a past period of the Bottleneck history keeps running and opens as its own funnel.
test('Bottleneck history: Open shows a past period still counting, with its step lists', async ({ page }) => {
  const sql = db();
  const [{ id }] =
    await sql`insert into leads (page_id, business, kind, phone, status) values (${`e2e-past-${Date.now()}`}, 'E2E Past Roofing', 'call', '6025557799', 'new') returning id`;
  const [{ id: past }] = await sql`insert into text_funnel_history (from_at, to_at, data, by_name)
    values (now() - interval '1 hour', now() + interval '1 minute', ${sql.json({ texted: 0, worst: '', pay: { links: 0, paid: 0, waiting: 0 }, rows: [] })}, 'E2E Tester') returning id`;
  try {
    await sql`insert into texts (lead_id, phone, direction, body) values (${id}, '6025557799', 'out', 'Is this E2E Past Roofing?')`;
    await signIn(page);
    // (Results keeps its history list for five minutes, so a row added straight into the table is opened by its address.)
    await page.goto(`${WEB}/report/bottleneck/${past}`);
    await expect(page.locator('main')).toContainText('At the reset it stood at 0 texted');
    const row = page.locator('.tp-row').first();
    await row.locator('.tp-name').click();
    await expect(row.locator('.tp-people').getByRole('link', { name: 'E2E Past Roofing' })).toHaveAttribute('href', '/texts?c=6025557799');
  } finally {
    await sql`delete from text_funnel_history where id = ${past}`;
    await sql`delete from texts where lead_id = ${id}`;
    await sql`delete from leads where id = ${id}`;
    await sql.end();
  }
});

test('all leads shows the true total and pages through', async ({ page }) => {
  await signIn(page);
  await page.goto(`${WEB}/leads`);
  await expect(page.locator('main')).toContainText(/Showing 1–\d+ of \d+ leads/);
});

test('/admins opens the status page, which links back to the app', async ({ page }) => {
  const res = await page.goto(`${WEB}/admins`);
  expect(res.url()).toContain('/admin');
  await page.fill('input[name=user]', PASSWORDS.adminUser);
  await page.fill('input[name=password]', PASSWORDS.admin);
  await page.locator('form button').click();
  await expect(page.getByRole('link', { name: /Back to Call today/ })).toBeVisible();
});

test('/admin shows the database as Down when it is unreachable (the status token still works)', async ({ request }) => {
  const json = await (await request.get(`${WEB_NO_DB}/admin/status.json`, { headers: { authorization: `Bearer ${PASSWORDS.token}` } })).json();
  expect(json.overall).toBe('down');
  expect(json.functions.find((f) => /database/i.test(f.name)).status).toBe('down');
});

test('/admin cannot be opened with the old password-derived cookie, and signing out ends the admin session', async ({ page, context }) => {
  const old = createHash('sha256').update(`calls-admin:${PASSWORDS.adminUser}:${PASSWORDS.admin}`).digest('hex');
  await context.addCookies([{ name: 'admin_auth', value: old, url: `${WEB}/admin` }]);
  await page.goto(`${WEB}/admin`);
  await expect(page).toHaveURL(/\/admin\/login/);
  await context.clearCookies();
  await page.goto(`${WEB}/admin/login`);
  await page.fill('input[name=user]', PASSWORDS.adminUser);
  await page.fill('input[name=password]', PASSWORDS.admin);
  await page.locator('form button').click();
  await expect(page.getByRole('link', { name: /Back to Call today/ })).toBeVisible();
  const mine = (await context.cookies()).find((c) => c.name === 'admin_auth');
  expect(mine.value).not.toBe(old);
  expect(mine.value).toMatch(/^[\w-]{43}$/);
});

test('numbers outside our area codes are callable, need no Do Not Call check, and carry a note', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.goto(`${WEB}/dnc#outside`);
  const areas = page.locator('#outside table');
  await expect(areas).toContainText('505');
  await expect(areas).toContainText('212');
  await expect(page.locator('main')).not.toContainText(/need a list[^.]*505/);
  // The page's intro states one rule, in plain words with real quotes (it once read "...ldquo;...saved for later...").
  const intro = page.locator('main > p.muted').first();
  await expect(intro).toContainText('\u201cOutside area codes\u201d');
  await expect(intro).toContainText('screenshots skip the check');
  await expect(intro).not.toContainText(/ldquo|rdquo|saved for later|We call and text only/);
  // The Import page's screenshot box states the same rule.
  await page.goto(`${WEB}/import`);
  const shots = page.locator('section.shots');
  await expect(shots).toContainText('skip the Do Not Call check');
  await expect(shots).toContainText('still called and texted');
  await expect(shots).not.toContainText(/only our area codes are called|Do Not Call check still applies/);

  const sql = db();
  let ref, id;
  try {
    [{ ref, id }] = await sql`select ref, id from leads where page_id = 'e2e-out-1'`;
  } finally {
    await sql.end();
  }
  // A lead's address is its long random id: its row number finds nothing (Thomas, 2026-12-10).
  expect((await page.goto(`${WEB}/leads/${id}`))?.status()).toBe(404);
  expect(ref).toMatch(/^[0-9a-f]{32}$/);
  await page.goto(`${WEB}/leads/${ref}`);
  const card = page.locator('article.lead');
  await expect(card).toContainText('Outside area codes');
  await expect(card).not.toContainText('Do not call or text');
  await expect(card.locator('a[href^="tel:"]')).toHaveCount(1);
});

test('all leads on a phone: a card per lead, every phone number on one line', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page);
  await page.goto(`${WEB}/leads`);
  const phones = page.locator('.lead-cards .lead-card-phone');
  await expect(phones.first()).toBeVisible();
  await expect(page.locator('.lead-table')).toBeHidden();
  const heights = await phones.evaluateAll((els) =>
    els.map((e) => {
      const r = document.createRange();
      r.selectNodeContents(e);
      return r.getClientRects().length;
    }),
  );
  expect(Math.max(...heights)).toBe(1);
});

test('Import on a phone: the page does not scroll sideways (the hidden file input stays 1px wide)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page);
  await page.goto(`${WEB}/import`);
  await expect(page.getByText('Choose a CSV file').first()).toBeVisible();
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  const input = await page.locator('input[type="file"]').boundingBox();
  expect(input === null || input.width <= 2).toBe(true);
});

test('/admin has an Important "Texts to leads go out" row, Down without Twilio', async ({ page }) => {
  await page.goto(`${WEB}/admin/login`);
  await page.fill('input[name=user]', PASSWORDS.adminUser);
  await page.fill('input[name=password]', PASSWORDS.admin);
  await page.locator('form button').click();
  await expect(page.getByRole('link', { name: /Back to Call today/ })).toBeVisible();
  const row = page.locator('.status-row', { hasText: 'Texts to leads go out' });
  await expect(row).toContainText(/down/i);
});

test('signing out ends the session: a copied cookie stops working, and so does the old password-hash cookie', async ({ page, context }) => {
  await signIn(page);
  const mine = (await context.cookies()).find((c) => c.name === 'crm_owner');
  expect(mine.value).not.toBe(createHash('sha256').update(`lead-crm:${PASSWORDS.app}`).digest('hex'));
  await page.goto(`${WEB}/settings`);
  await expect(page.locator('h1')).not.toHaveCount(0);
  await page.locator('.side-me button').click();
  await page.waitForURL(`${WEB}/login`);
  // Put the copied cookie back, as someone who had seen it would.
  await context.addCookies([
    { name: 'crm_owner', value: mine.value, url: WEB },
    { name: 'crm_name', value: 'Tester', url: WEB },
  ]);
  await page.goto(`${WEB}/settings`);
  await page.waitForURL(`${WEB}/login`);
  // The old cookie was the app password's own hash: it must not sign anyone in.
  const old = createHash('sha256').update(`lead-crm:${PASSWORDS.app}`).digest('hex');
  await context.addCookies([{ name: 'crm_auth', value: old, url: WEB }]);
  await page.goto(`${WEB}/settings`);
  await page.waitForURL(`${WEB}/login`);
});

// Security check round 5, issue 1: nothing in the people's cookie or table can make anyone the owner.
test('the app password does nothing at /login, and a sessions row that says "owner" opens no owner page', async ({ page, context }) => {
  await page.goto(`${WEB}/login`);
  await page.fill('input[name=name]', 'Tester');
  await page.fill('input[name=password]', PASSWORDS.app);
  await page.locator('form button').click();
  await expect(page.locator('#login-err')).toContainText("didn't work");
  await expect(page).toHaveURL(`${WEB}/login`);
  // A forged row in the people's table, with its cookie: as if a bug had let someone write one.
  const id = 'f'.repeat(43);
  const sql = db();
  try {
    await sql`insert into sessions (id_hash, app, role, name, expires_at)
              values (${createHash('sha256').update(`session:${id}`).digest('hex')}, 'app', 'owner', 'Forged', now() + interval '1 hour')`;
    await context.addCookies([{ name: 'crm_auth', value: id, url: WEB }]);
    for (const path of ['/settings', '/payouts', '/bot', '/']) {
      await page.goto(`${WEB}${path}`);
      await page.waitForURL(`${WEB}/login`);
    }
  } finally {
    await sql`delete from sessions where name = 'Forged'`;
    await sql.end();
  }
});

test('an owner sign-in left unused for two hours ends by itself', async ({ page }) => {
  await signIn(page);
  await page.goto(`${WEB}/settings`);
  await expect(page).toHaveURL(`${WEB}/settings`);
  const sql = db();
  try {
    await sql`update owner_sessions set seen_at = now() - interval '121 minutes'`;
    await page.goto(`${WEB}/settings`);
    await page.waitForURL(`${WEB}/login`);
  } finally {
    await sql`delete from owner_sessions`;
    await sql.end();
  }
});

test('"Sign out everywhere" signs every browser out', async ({ page, browser }) => {
  await signIn(page);
  const other = await browser.newContext();
  const second = await other.newPage();
  await second.goto(`${WEB}/owner`);
  await second.fill('input[name=name]', 'Second');
  await second.fill('input[name=password]', PASSWORDS.app);
  await second.locator('form button').click();
  await second.waitForURL(`${WEB}/`);
  await page.goto(`${WEB}/settings`);
  await page.getByRole('button', { name: 'Sign out everywhere' }).click();
  await page.waitForURL(`${WEB}/login`);
  await second.goto(`${WEB}/settings`);
  await second.waitForURL(`${WEB}/login`);
  await other.close();
});

test('calling app: every page carries the browser safety headers', async ({ request }) => {
  for (const path of ['/', '/login']) {
    const res = await request.get(`${WEB}${path}`);
    const h = res.headers();
    expect(h['x-frame-options'], path).toBe('DENY');
    expect(h['x-content-type-options'], path).toBe('nosniff');
    expect(h['referrer-policy'], path).toBe('strict-origin-when-cross-origin');
    expect(h['strict-transport-security'], path).toContain('max-age=');
  }
});

test('calling app: scripts run only with the page nonce, and an injected script is refused', async ({ page }) => {
  const refused = [];
  page.on('console', (m) => {
    if (/Content Security Policy/i.test(m.text())) refused.push(m.text());
  });
  const res = await page.goto(`${WEB}/login`);
  const policy = res.headers()['content-security-policy'];
  expect(policy).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'(;|$)/);
  expect(policy).toContain("default-src 'self'");
  // A second load gets a different nonce.
  const again = (await page.request.get(`${WEB}/login`)).headers()['content-security-policy'];
  expect(again.match(/nonce-[^']+/)[0]).not.toBe(policy.match(/nonce-[^']+/)[0]);
  // The app's own scripts ran (the form works) and nothing of its own was refused.
  await expect(page.locator('form button')).toBeEnabled();
  expect(refused).toEqual([]);
  // Markup slipped into the page, as an injection would be: its script does not run.
  await page.evaluate(() => {
    const div = document.createElement('div');
    div.innerHTML = '<img src="data:image/gif;base64,AAAA" onerror="window.__injected = true" onload="window.__injected = true">';
    document.body.appendChild(div);
  });
  await expect.poll(() => refused.length).toBeGreaterThan(0);
  expect(await page.evaluate(() => /** @type {any} */ (window).__injected)).toBeUndefined();
});

test('Settings: "Pause everything" pauses and resumes, and the order site shows it on /admin', async ({ page }) => {
  await signIn(page);
  await page.goto(`${WEB}/settings`);
  await expect(page.locator('#pause')).toContainText('Running');
  await page.getByRole('button', { name: 'Pause everything' }).click();
  await expect(page.locator('#pause')).toContainText('Paused.');
  try {
    await page.goto(`${SITE}/admin/login`);
    await page.fill('input[name=user]', PASSWORDS.adminUser);
    await page.fill('input[name=password]', PASSWORDS.admin);
    await page.locator('form button').click();
    await expect(page.locator('#pause')).toContainText('Paused.');
  } finally {
    await page.goto(`${WEB}/settings`);
    await page.getByRole('button', { name: 'Resume everything' }).click();
    await expect(page.locator('#pause')).toContainText('Running');
  }
});

test('Get Started: the welcome shows once, the tour walks Call today with the keyboard, the page lists the features', async ({ page }) => {
  const sql = db();
  try {
    await sql`delete from bot_settings where key = 'tour_seen:owner'`;
    await signIn(page);
    const welcome = page.getByRole('dialog', { name: 'Welcome to Lead calls' });
    await expect(welcome).toBeVisible();
    await expect(welcome.getByRole('button', { name: 'Show me around' })).toBeFocused();
    await welcome.getByRole('button', { name: 'Show me around' }).click();
    const tip = page.getByRole('dialog', { name: 'Your pipeline' });
    await expect(tip).toContainText('Step 1 of');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('dialog', { name: 'How calling works' })).toBeVisible();
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(tip).toBeVisible();
    // The page's own A key (Answered) does nothing while the tour is open.
    await page.keyboard.press('a');
    await page.keyboard.press('Escape');
    await expect(page.locator('.gs-tour')).toHaveCount(0);
    await expect(page.locator('.cc-big.on')).toHaveCount(0);
    // Remembered for this person: not shown again, also in a fresh browser.
    await expect.poll(async () => (await sql`select count(*)::int as n from bot_settings where key = 'tour_seen:owner'`)[0].n).toBe(1);
    await page.reload();
    await expect(page.locator('.gs-shade')).toHaveCount(0);

    await page.getByRole('link', { name: 'Get Started' }).first().click();
    await expect(page.locator('h1')).toHaveText('Get Started');
    await expect(page.locator('.gs-entry h3', { hasText: 'Call today' })).toBeVisible();
    await expect(page.locator('.gs-entry h3', { hasText: 'Settings' })).toBeVisible();
    await page.getByRole('link', { name: 'Take the tour' }).click();
    await expect(page.getByRole('dialog', { name: 'Your pipeline' })).toBeVisible();
    await page.getByRole('button', { name: 'Skip tour' }).click();
    await expect(page.locator('.gs-tour')).toHaveCount(0);
  } finally {
    await sql`insert into bot_settings (key, value) values ('tour_seen:owner', 'e2e') on conflict (key) do nothing`;
    await sql.end();
  }
});

test("Get Started: a partner's welcome and tour start on My work, with their jobs", async ({ page }) => {
  const sql = db();
  const salt = 'e2e';
  const hash = `scrypt:${salt}:${scryptSync('partner-password-1', salt, 32).toString('hex')}`;
  try {
    await sql`insert into people (key, name, rate, access, pass_hash) values ('e2e partner', 'E2E Partner', 65, 'partner', ${hash})
              on conflict (key) do update set pass_hash = excluded.pass_hash, access = 'partner', active = true`;
    await sql`insert into leaders (key, name, handles, bio, since, photo, photo_token)
              values ('e2e partner', 'E2E Partner', 'Closing sales', 'Here to test.', current_date, 'x'::bytea, 'e2epartner') on conflict (key) do nothing`;
    await sql`delete from bot_settings where key = 'tour_seen:p:e2e partner'`;
    await page.goto(`${WEB}/login`);
    await page.fill('input[name=name]', 'E2E Partner');
    await page.fill('input[name=password]', 'partner-password-1');
    await page.locator('form button').first().click();
    await page.waitForURL(`${WEB}/work`);
    const welcome = page.getByRole('dialog', { name: 'Welcome to Lead calls' });
    await expect(welcome).toContainText('Start on My work');
    await welcome.getByRole('button', { name: 'Show me around' }).click();
    await expect(page.getByRole('dialog', { name: 'What a sale pays you' })).toContainText('Step 1 of');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('dialog', { name: 'Start here: Interested, never bought' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.goto(`${WEB}/start`);
    await expect(page.locator('.gs-entry h3', { hasText: 'Your day in five steps' })).toBeVisible();
    await page.getByRole('link', { name: 'Take the tour' }).click();
    await page.waitForURL(`${WEB}/work`);
    await expect(page.getByRole('dialog', { name: 'What a sale pays you' })).toBeVisible();
    await page.keyboard.press('Escape');
    // Finding leads and the cold-call queue are not a partner's (Thomas, 2026-12-31): not in the menu, and the pages send them home.
    await expect(page.locator('.side-steps a.side-link')).toHaveCount(4);
    await expect(page.locator('.side-steps')).not.toContainText(/Find leads|to call today/);
    for (const gone of ['/', '/leads', '/leads?step=new', '/import', '/messages', '/cant-text', '/dnc']) {
      await page.goto(`${WEB}${gone}`);
      await expect(page).toHaveURL(`${WEB}/work`);
    }
    // One lead's own page still opens, as part of My work.
    const [{ ref }] = await sql`select ref from leads order by id limit 1`;
    await page.goto(`${WEB}/leads/${ref}`);
    await expect(page).toHaveURL(`${WEB}/leads/${ref}`);
    await expect(page.locator('.stephead-name')).toHaveText('My work');
  } finally {
    await sql`delete from leaders where key = 'e2e partner'`;
    await sql`delete from people where key = 'e2e partner'`;
    await sql`delete from bot_settings where key = 'tour_seen:p:e2e partner'`;
    await sql.end();
  }
});

test("a partner sees no lead they can't message: not on Priority Leads, in Messages or by its link", async ({ page }) => {
  const sql = db();
  const hash = `scrypt:e2e:${scryptSync('partner-password-1', 'e2e', 32).toString('hex')}`;
  const made = [];
  const lead = async (name, phone) => {
    const [l] =
      await sql`insert into leads (page_id, business, kind, phone, status, campaign) values (${`e2e-lock-${phone}-${Date.now()}`}, ${name}, 'call', ${phone}, 'messaged', 'fbad5') returning id, ref`;
    made.push(l.id);
    await sql`insert into activities (lead_id, outcome) values (${l.id}, 'know_them')`; // the owner's Auto Send text
    await sql`insert into texts (lead_id, phone, direction, body) values (${l.id}, ${phone}, 'in', 'Yes it is')`;
    return l;
  };
  try {
    await sql`insert into people (key, name, rate, access, pass_hash) values ('e2e closer', 'E2E Closer', 65, 'partner', ${hash}) on conflict (key) do nothing`;
    await sql`insert into leaders (key, name, handles, bio, since, photo, photo_token)
              values ('e2e closer', 'E2E Closer', 'Closing sales', 'Here to test.', current_date, 'x'::bytea, 'e2ecloser') on conflict (key) do nothing`;
    const closed = await lead('E2E Owner Only Roofing', '6025557831');
    const open = await lead('E2E Needs A Person Pools', '6025557832');
    await sql`insert into lead_tags (lead_id, tag) values (${open.id}, 'ai-needs-human')`;
    await page.goto(`${WEB}/login`);
    await page.fill('input[name=name]', 'E2E Closer');
    await page.fill('input[name=password]', 'partner-password-1');
    await page.locator('form button').first().click();
    await page.waitForURL(`${WEB}/work`);
    const main = page.locator('main');
    for (const path of ['/priority', `/priority?l=${closed.ref}`, '/texts', '/texts?c=6025557831']) {
      await page.goto(`${WEB}${path}`);
      await expect(main).toContainText('E2E Needs A Person Pools');
      await expect(main).not.toContainText('E2E Owner Only Roofing');
    }
    // The one they do see, they can log a call on.
    await page.goto(`${WEB}/priority?l=${open.ref}`);
    await page.getByRole('button', { name: 'Skip', exact: true }).click(); // the first-time welcome
    await expect(page.locator('.side-steps a.side-link[href="/priority"]')).toContainText('1 to call');
    await page.getByRole('button', { name: /Didn't Answer/ }).click();
    await page.locator('button.choice', { hasText: 'Rang and no answer' }).click();
    await expect(page.locator('.undo')).toContainText('Saved: Rang and no answer');
    await page.context().clearCookies();
    await signIn(page);
    await page.goto(`${WEB}/priority`);
    await expect(main).toContainText('E2E Owner Only Roofing');
  } finally {
    for (const id of made) {
      await sql`delete from texts where lead_id = ${id}`;
      await sql`delete from leads where id = ${id}`;
    }
    await sql`delete from leaders where key = 'e2e closer'`;
    await sql`delete from people where key = 'e2e closer'`;
    await sql.end();
  }
});

test('Priority Leads: the timeline uses the width of its narrow column, and a long note opens on a tap', async ({ page }) => {
  const sql = db();
  const [{ id, ref }] = await sql`insert into leads (page_id, business, kind, phone, status, campaign)
    values (${`e2e-tl-${Date.now()}`}, 'E2E Timeline Preschool', 'call', '6025557821', 'messaged', 'fbad5') returning id, ref`;
  try {
    await sql`insert into texts (lead_id, phone, direction, body) values (${id}, '6025557821', 'in', 'Good morning - yes it is!')`;
    await sql`insert into activities (lead_id, outcome, notes, by) values (${id}, 'note', ${'Facebook Campaign 5.0: texted the picture of their own Facebook ad, asking if it is theirs. When they say yes, they are told a flyer is being made, and about ten minutes later get three sample flyers made for their business (stamped SAMPLE).'}, 'Thomas')`;
    await page.setViewportSize({ width: 1383, height: 868 });
    await signIn(page);
    await page.goto(`${WEB}/priority?l=${ref}`);
    const card = page.locator('.pl-timeline .timeline-card');
    const what = card.locator('.tl-what', { hasText: 'Facebook Campaign 5.0' });
    const share = (await what.boundingBox()).width / (await card.boundingBox()).width;
    expect(share).toBeGreaterThan(0.8);
    const short = (await what.boundingBox()).height;
    await what.locator('summary').click();
    expect((await what.boundingBox()).height).toBeGreaterThan(short);
  } finally {
    await sql`delete from activities where lead_id = ${id}`;
    await sql`delete from texts where lead_id = ${id}`;
    await sql`delete from leads where id = ${id}`;
    await sql.end();
  }
});

test('Needs you: "Taken care of" saves how it was handled and, ticked, takes the lead out of Needs you', async ({ page }) => {
  const sql = db();
  const page_id = `e2e-cared-${Date.now()}`;
  const [{ id }] = await sql`insert into leads (page_id, business, kind, phone, status, bot_hold)
    values (${page_id}, 'E2E Cared Pools', 'call', '6025557799', 'new', 'they asked for a call') returning id`;
  try {
    await sql`insert into lead_tags (lead_id, tag, added_by) values (${id}, 'ai-needs-human', 'Bot')`;
    await sql`insert into texts (lead_id, phone, direction, body) values (${id}, '6025557799', 'in', 'Can someone call me?')`;
    await signIn(page);
    await page.goto(`${WEB}/texts?tab=needs&c=6025557799`);
    await expect(page.locator('.thread-list, aside, body').getByText('E2E Cared Pools').first()).toBeVisible();
    // Switching inbox tabs closes the open conversation.
    await expect(page.locator('.inbox-tabs a', { hasText: 'Starred' })).toHaveAttribute('href', '/texts?tab=starred');
    await page.getByRole('button', { name: 'Taken care of' }).click();
    await page.fill('textarea[name=note]', 'Called them back, they ordered.');
    await page.locator('input[name=dismiss]').check();
    await page.getByRole('button', { name: 'Submit' }).click();
    await expect(page.getByText('This lead is out of Needs you')).toBeVisible();
    await page.goto(`${WEB}/texts?tab=needs`);
    await expect(page.getByText('E2E Cared Pools')).toHaveCount(0);
    const [note] = await sql`select notes from activities where lead_id = ${id} and outcome = 'note' order by id desc limit 1`;
    expect(note.notes).toContain('Called them back, they ordered.');
  } finally {
    await sql`delete from texts where lead_id = ${id}`;
    await sql`delete from leads where id = ${id}`;
    await sql.end();
  }
});

// Thomas, 2026-12-16: Today lists only the leads texted today; Priority rank puts the most replies first.
test('inbox: Today shows only leads texted today, Priority rank puts the most replies on top', async ({ page }) => {
  const sql = db();
  const stamp = Date.now();
  const [{ id: one }] = await sql`insert into leads (page_id, business, kind, phone) values (${`e2e-rank-a-${stamp}`}, 'E2E Rank One', 'call', '6025557811') returning id`;
  const [{ id: three }] = await sql`insert into leads (page_id, business, kind, phone) values (${`e2e-rank-b-${stamp}`}, 'E2E Rank Three', 'call', '6025557812') returning id`;
  try {
    await sql`insert into texts (lead_id, phone, direction, body) values (${one}, '6025557811', 'out', 'Is this E2E Rank One?'), (${one}, '6025557811', 'in', 'Yes')`;
    // Texted three days ago, three replies since: not in Today, but first in Priority rank.
    await sql`insert into texts (lead_id, phone, direction, body, created_at) values
      (${three}, '6025557812', 'out', 'Is this E2E Rank Three?', now() - interval '3 days'),
      (${three}, '6025557812', 'in', 'Yes', now() - interval '3 days'),
      (${three}, '6025557812', 'in', 'Who is this?', now() - interval '3 days'),
      (${three}, '6025557812', 'in', 'Hello?', now() - interval '3 days')`;
    await signIn(page);
    await page.goto(`${WEB}/texts`);
    await page.getByRole('link', { name: /^Today/ }).click();
    await expect(page).toHaveURL(/when=today/);
    const list = page.locator('ul.convos');
    await expect(list).toContainText('E2E Rank One');
    await expect(list).not.toContainText('E2E Rank Three');
    await page.getByRole('link', { name: /^Today/ }).click(); // off again
    await page.getByRole('link', { name: 'Priority rank' }).click();
    await expect(page).toHaveURL(/sort=rank/);
    await expect(list.locator('.convo b').first()).toHaveText('E2E Rank Three');
    await expect(list.locator('.convo', { hasText: 'E2E Rank Three' })).toContainText('3 replies');
  } finally {
    await sql`delete from texts where lead_id in (${one}, ${three})`;
    await sql`delete from leads where id in (${one}, ${three})`;
    await sql.end();
  }
});

// Thomas, 2026-12-16: a lead that is not interested in any way never shows in Priority rank, even with the most replies.
test('inbox: Priority rank leaves out every Not interested and Asked to stop lead', async ({ page }) => {
  const sql = db();
  const stamp = Date.now();
  const add = async (/** @type {string} */ key, /** @type {string} */ name, /** @type {string} */ phone, status = 'new') =>
    (await sql`insert into leads (page_id, business, kind, phone, status) values (${`e2e-rank-${key}-${stamp}`}, ${name}, 'call', ${phone}, ${status}) returning id`)[0].id;
  const keep = await add('keep', 'E2E Rank Keep', '6025557813');
  const status = await add('status', 'E2E Rank Status', '6025557814', 'not_interested');
  const closed = await add('closed', 'E2E Rank Closed', '6025557815');
  const marked = await add('marked', 'E2E Rank Marked', '6025557816');
  const stopped = await add('stopped', 'E2E Rank Stopped', '6025557818');
  const ids = [keep, status, closed, marked, stopped];
  try {
    await sql`insert into lead_tags (lead_id, tag, added_by) values (${closed}, 'ai-closed', 'e2e'), (${marked}, 'marked-not-interested', 'e2e'), (${stopped}, 'ai-opted-out', 'e2e')`;
    for (const [id, phone] of [
      [keep, '6025557813'],
      [status, '6025557814'],
      [closed, '6025557815'],
      [marked, '6025557816'],
      [stopped, '6025557818'],
    ]) {
      await sql`insert into texts (lead_id, phone, direction, body) values (${id}, ${phone}, 'out', 'Hi'),
        (${id}, ${phone}, 'in', 'a'), (${id}, ${phone}, 'in', 'b'), (${id}, ${phone}, 'in', 'c'), (${id}, ${phone}, 'in', 'd'), (${id}, ${phone}, 'in', 'e')`;
    }
    await signIn(page);
    await page.goto(`${WEB}/texts?sort=rank`);
    const list = page.locator('ul.convos');
    await expect(list).toContainText('E2E Rank Keep');
    for (const name of ['E2E Rank Status', 'E2E Rank Closed', 'E2E Rank Marked', 'E2E Rank Stopped']) await expect(list).not.toContainText(name);
    // The plain list still shows them.
    await page.goto(`${WEB}/texts`);
    await expect(list).toContainText('E2E Rank Marked');
    await expect(list).toContainText('E2E Rank Stopped');
  } finally {
    await sql`delete from lead_tags where lead_id in ${sql(ids)}`;
    await sql`delete from texts where lead_id in ${sql(ids)}`;
    await sql`delete from leads where id in ${sql(ids)}`;
    await sql.end();
  }
});

// Thomas, 2026-12-16: a call made from a Messages conversation (Priority rank) is logged right there,
// with the call card's own buttons and note, and Interested sends no new first text.
test('inbox: Log this call saves the outcome and note on the conversation', async ({ page }) => {
  const sql = db();
  const [{ id }] = await sql`insert into leads (page_id, business, kind, phone) values (${`e2e-logcall-${Date.now()}`}, 'E2E Log Call', 'call', '6025557817') returning id`;
  try {
    await sql`insert into texts (lead_id, phone, direction, body) values (${id}, '6025557817', 'out', 'Is this E2E Log Call?'), (${id}, '6025557817', 'in', 'Yes, call me')`;
    await signIn(page);
    await page.goto(`${WEB}/texts?sort=rank&c=6025557817`);
    await expect(page.locator('.log-call')).toContainText('No call logged yet');
    await page.getByRole('button', { name: 'Log this call' }).click();
    await page.getByRole('button', { name: /^Answered/ }).click();
    await page.getByRole('button', { name: 'Add a note' }).click();
    await page.fill('.log-call textarea[name=notes]', 'Talked to Sam, wants the 3-pack next week.');
    await page.locator('.log-call button.choice', { has: page.locator('b', { hasText: /^Interested$/ }) }).click();
    await expect(page.locator('.log-call')).toContainText('Last logged: Interested');
    const [row] = await sql`select outcome, notes from activities where lead_id = ${id} and outcome = 'interested'`;
    expect(row.notes).toContain('wants the 3-pack');
    const [{ status }] = await sql`select status from leads where id = ${id}`;
    expect(status).toBe('interested');
    // No first text was queued or sent: still only the one text we sent.
    const [{ n }] = await sql`select count(*)::int as n from texts where lead_id = ${id} and direction = 'out'`;
    expect(n).toBe(1);
  } finally {
    await sql`delete from bot_settings where key like 'undo:%'`;
    await sql`delete from lead_tags where lead_id = ${id}`;
    await sql`delete from texts where lead_id = ${id}`;
    await sql`delete from leads where id = ${id}`;
    await sql.end();
  }
});
