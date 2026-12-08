import { expect, test } from '@playwright/test';
import { db, SITE } from './helpers.mjs';

// Every example flyer on the home page shows whole: 9:16, never cropped or stretched.
for (const width of [375, 390, 768, 1440, 2560]) {
  test(`home page examples keep their 9:16 shape at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${SITE}/`);
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 400) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 20)); }
    });
    const boxes = await page.$$eval('main img, main video', (els) => els.map((e) => {
      const r = e.getBoundingClientRect();
      return { name: e.getAttribute('src') || e.getAttribute('poster'), w: r.width, h: r.height };
    }));
    expect(boxes.length).toBeGreaterThanOrEqual(5);
    for (const b of boxes) expect(Math.abs(b.w / b.h - 0.5625), `${b.name} is ${b.w}x${b.h}`).toBeLessThan(0.0057);
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  });
}

test('order form: every problem at once, the promo code, and one order for a double click', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${SITE}/order?package=quality`);
  await page.getByRole('button', { name: /place order|continue to payment/i }).click();
  await expect(page.locator('.err[role=alert]')).toContainText('Please fix');
  await expect(page.locator('.field-err').first()).toBeVisible();

  await page.fill('#promo', 'FLYER40');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.locator('.promo-ok')).toContainText('40% off');
  await expect(page.locator('.summary .total')).toHaveText('$19.19');

  await page.fill('#business', 'E2E Pool Co');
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
    const rows = await sql`select data->>'business' as b from orders where data->>'business' = 'E2E Pool Co'`;
    expect(rows.length).toBe(1);
  } finally { await sql.end(); }
});

test('unknown order pages answer 404 with a friendly page', async ({ page }) => {
  for (const path of ['/pay/nope', '/thanks']) {
    const res = await page.goto(`${SITE}${path}`);
    expect(res.status()).toBe(404);
    await expect(page.getByText("We couldn't find that order.")).toBeVisible();
  }
});
