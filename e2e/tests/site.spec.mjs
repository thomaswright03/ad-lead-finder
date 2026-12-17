import { expect, test } from '@playwright/test';
import { PASSWORDS } from '../playwright.config.mjs';
import { db, SITE } from './helpers.mjs';

// Every example flyer on the home page shows whole: 9:16, never cropped or stretched.
for (const width of [375, 390, 768, 1440, 2560]) {
  test(`home page examples keep their 9:16 shape at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${SITE}/`);
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 400) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 20));
      }
    });
    const boxes = await page.$$eval('main img, main video', (els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect();
        return { name: e.getAttribute('src') || e.getAttribute('poster'), w: r.width, h: r.height };
      }),
    );
    expect(boxes.length).toBeGreaterThanOrEqual(2); // the hero, then the Animated example in its price card
    for (const b of boxes) expect(Math.abs(b.w / b.h - 0.5625), `${b.name} is ${b.w}x${b.h}`).toBeLessThan(0.0057);
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  });
}

test('order form: every problem at once, the promo code, and one order for a double click', async ({ page }, info) => {
  const business = `E2E Pool Co (${info.project.name})`; // each browser places its own order
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${SITE}/order?package=animated`);
  await page.getByRole('button', { name: /place order|continue to payment/i }).click();
  await expect(page.locator('.err[role=alert]')).toContainText('Please fix');
  await expect(page.locator('.field-err').first()).toBeVisible();

  await page.fill('#promo', 'FLYER40'); // checked by itself as you type: there is no Apply button
  await expect(page.locator('.promo-ok')).toContainText('40% off');
  await expect(page.locator('.summary .total')).toHaveText('$25.79');

  await page.fill('#business', business);
  await page.fill('#service', 'Green pool cleanup');
  await page.fill('#name', 'Pat Example');
  await page.fill('#phone', '6025550100');
  await page.fill('#email', 'pat@example.com');
  await page.fill('#signature', 'Pat Example');
  await page.fill('#page', 'https://facebook.com/e2epool');
  await page.getByRole('button', { name: /place order|continue to payment/i }).dblclick();
  await page.waitForURL(/\/thanks\?order=/);
  await expect(page.locator('.kicker').first()).toHaveText(/Order WAS-\d+/i);
  const sql = db();
  try {
    const rows = await sql`select data->>'business' as b from orders where data->>'business' = ${business}`;
    expect(rows.length).toBe(1);
  } finally {
    await sql.end();
  }
});

// A tiny real PNG (1x1, valid checksums: the form refuses files a browser can't open), as an upload
// from the phone's photo library.
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8ffff3f0005fe02fe0def46b80000000049454e44ae426082', 'hex');

test('order form: pictures stay chosen after a failed try, and the customer picks the number on the flyer', async ({ page }, info) => {
  const business = `E2E Phone Choice (${info.project.name})`;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${SITE}/order?package=animated`);
  await page.setInputFiles('#ad', { name: 'ad.png', mimeType: 'image/png', buffer: PNG });
  await page.setInputFiles('#photos', { name: 'job.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.locator('.picker-thumbs li')).toHaveCount(2);
  await page.fill('#service', 'Green pool cleanup');
  await page.fill('#name', 'Pat Example');
  await page.fill('#phone', '6025550100');
  await page.fill('#email', 'pat@example.com');
  await page.fill('#signature', 'Pat Example');
  await page.getByLabel('A different business number').check();
  await page.fill('#flyerPhoneOther', '602-555-0199');
  await expect(page.getByTestId('pv-call')).toContainText('(602) 555-0199');
  await expect(page.locator('.agreement-line')).toContainText('Phone on your flyer: (602) 555-0199');
  // Business name left empty: the order comes back with a problem, and both pictures are still chosen.
  await page.getByRole('button', { name: /place order|continue to payment/i }).click();
  await expect(page.locator('.err[role=alert]')).toContainText('Please fix');
  await expect(page.locator('.picker-thumbs li')).toHaveCount(2);
  expect(await page.evaluate(() => [...document.querySelectorAll('input[type=file]')].map((i) => i.files.length))).toEqual([1, 1]);
  await page.fill('#business', business);
  await page.getByRole('button', { name: /place order|continue to payment/i }).click();
  await page.waitForURL(/\/thanks\?order=/);
  const sql = db();
  try {
    const [row] = await sql`select data from orders where data->>'business' = ${business}`;
    expect(row.data.flyerPhone).toBe('602-555-0199');
    expect(row.data.adFiles.length).toBe(1);
    expect(row.data.photoFiles.length).toBe(1);
  } finally {
    await sql.end();
  }
});

test('order form: a typed promo code changes the signed price without pressing Apply', async ({ page }, info) => {
  const business = `E2E Promo Typed (${info.project.name})`;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${SITE}/order?package=animated`);
  await expect(page.locator('.agreement-line')).toContainText('$42.99');
  await page.fill('#promo', 'FLYER40'); // typed, Apply never pressed
  await expect(page.locator('.agreement-line')).toContainText('$25.79');
  await expect(page.locator('.summary .total')).toHaveText('$25.79');
  await page.fill('#business', business);
  await page.fill('#service', 'Green pool cleanup');
  await page.fill('#name', 'Pat Example');
  await page.fill('#phone', '6025550101');
  await page.fill('#email', 'pat@example.com');
  await page.fill('#signature', 'Pat Example');
  await page.fill('#page', 'https://facebook.com/e2epromo');
  await page.getByRole('button', { name: /place order|continue to payment/i }).click();
  await page.waitForURL(/\/thanks\?order=/);
  const sql = db();
  try {
    const [o] = await sql`select data->>'price' as price, data->>'promo' as promo from orders where data->>'business' = ${business}`;
    expect([Number(o.price), o.promo]).toEqual([25.79, 'FLYER40']);
  } finally {
    await sql.end();
  }
});

test('unknown order pages answer 404 with a friendly page', async ({ page }) => {
  for (const path of ['/pay/nope', '/thanks']) {
    const res = await page.goto(`${SITE}${path}`);
    expect(res.status()).toBe(404);
    await expect(page.getByText("We couldn't find that order.")).toBeVisible();
  }
});

// The example flyer beside the order form shows the customer's own words as they type, drawn in
// the browser only (nothing is sent to the server per keystroke), marked "Example", with a photo
// space that explains why a real photo is better until they choose one.
for (const width of [390, 1440]) {
  test(`order form: live example flyer at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${SITE}/order`, { waitUntil: 'networkidle' });
    const pv = page.getByTestId('flyer-preview');
    await expect(pv).toBeVisible();
    await expect(pv.locator('.pv-mark')).toHaveText(/example/i);
    await expect(pv.getByText('Your photo goes here')).toBeVisible();
    await expect(page.getByTestId('pv-business')).toHaveText('Dunkwell Pool Care');

    const requests = [];
    // Calls to the server only (pages, fetches): the Animated option's example videos keep loading
    // while they come into view, which is not the typing (Animated is the default since 2026-12-17).
    page.on('request', (r) => {
      if (['document', 'fetch', 'xhr', 'eventsource', 'websocket'].includes(r.resourceType())) requests.push(r.url());
    });
    await page.locator('#business').pressSequentially('Saguaro Pool Pros', { delay: 5 });
    await page.fill('#service', 'Weekly pool cleaning');
    await page.fill('#priceInfo', '$129 a month');
    await page.fill('#deal', 'First week free');
    await expect(page.getByTestId('pv-business')).toHaveText('Saguaro Pool Pros');
    await expect(page.getByTestId('pv-head')).toHaveText('Weekly pool cleaning');
    await expect(page.getByTestId('pv-price')).toHaveText('$129 a month');
    await expect(page.getByTestId('pv-deal')).toHaveText('First week free');
    expect(requests, 'typing must not call the server').toEqual([]);

    // A chosen photo goes behind the words and the "why a photo" space goes away.
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');
    await page.setInputFiles('#photos', { name: 'pool.png', mimeType: 'image/png', buffer: png });
    await expect(pv.locator('.pv-flyer.has-photo')).toBeVisible();
    await expect(pv.getByText('Your photo goes here')).toHaveCount(0);

    // The flyer keeps its 9:16 shape and nothing spills sideways.
    const box = await pv.locator('.pv-flyer').boundingBox();
    expect(Math.abs(box.width / box.height - 0.5625)).toBeLessThan(0.01);
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  });
}

test('order form on a phone: every link and button is at least 40px tall, and every radio sits in a label that is', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${SITE}/order`);
  await expect(page.locator('#promo')).toBeVisible();
  const small = await page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('a, button, input[type=radio]')) {
      const target = el.matches('input') ? el.closest('label') || el : el;
      const r = target.getBoundingClientRect();
      if (r.width && r.height && r.height < 40 && !el.closest('.sr-only'))
        out.push(`${el.tagName} ${(el.textContent || el.name || '').trim().slice(0, 30)} ${Math.round(r.height)}px`);
    }
    return out;
  });
  expect(small).toEqual([]);
});

test('orders inbox: signing out ends the session, so a copied cookie no longer opens the orders', async ({ page, context }, info) => {
  // WebKit refuses the Secure sign-in cookie on plain http://localhost (the real site is https), so only Chromium can sign in here.
  test.skip(info.project.name !== 'chromium', 'WebKit does not keep Secure cookies over http');
  await page.goto(`${SITE}/login`);
  await page.fill('input[name=password]', PASSWORDS.app);
  await page.locator('form button').click();
  await page.waitForURL(`${SITE}/orders`);
  const mine = (await context.cookies()).find((c) => c.name === 'orders_auth');
  await page.getByRole('button', { name: /sign out/i }).click();
  await context.addCookies([{ name: 'orders_auth', value: mine.value, url: SITE }]);
  await page.goto(`${SITE}/orders`);
  await page.waitForURL(`${SITE}/login`);
});

test('order site: every page carries the browser safety headers', async ({ request }) => {
  for (const path of ['/', '/login']) {
    const res = await request.get(`${SITE}${path}`);
    const h = res.headers();
    expect(h['x-frame-options'], path).toBe('DENY');
    expect(h['x-content-type-options'], path).toBe('nosniff');
    expect(h['referrer-policy'], path).toBe('strict-origin-when-cross-origin');
    expect(h['strict-transport-security'], path).toContain('max-age=');
    // Scripts only from the site itself: none from another address, and no eval (round 5, issue 8).
    expect(h['content-security-policy'], path).toContain("default-src 'self'; script-src 'self' 'unsafe-inline';");
  }
});

test('order site: its own pages work under the content policy, and a script from elsewhere is refused', async ({ page }) => {
  const refused = [];
  page.on('console', (m) => {
    if (/Content Security Policy/i.test(m.text())) refused.push(m.text());
  });
  for (const path of ['/', '/order', '/privacy', '/terms', '/login']) await page.goto(`${SITE}${path}`);
  expect(refused).toEqual([]);
  await page.evaluate(() => {
    const s = document.createElement('script');
    s.src = 'https://elsewhere.example/x.js';
    document.head.appendChild(s);
  });
  await expect.poll(() => refused.length).toBeGreaterThan(0);
});
