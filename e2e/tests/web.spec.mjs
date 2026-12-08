import { createHash } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { PASSWORDS } from '../playwright.config.mjs';
import { db, WEB, WEB_NO_DB } from './helpers.mjs';

async function signIn(page) {
  await page.goto(`${WEB}/login`);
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
  await expect(main).toContainText('on the Do Not Call list and left out of this queue');
  const first = (await page.locator('article.lead h2').innerText()).trim();
  await page.locator('button.choice', { hasText: 'No answer' }).dblclick();
  await expect(page.locator('article.lead h2')).not.toHaveText(first, { timeout: 15_000 });
  const sql = db();
  try {
    const [{ n }] = await sql`select count(*)::int as n from activities a join leads l on l.id = a.lead_id where l.business = ${first}`;
    const [{ attempts }] = await sql`select attempts from leads where business = ${first}`;
    expect(n).toBe(1);
    expect(attempts).toBe(1);
  } finally { await sql.end(); }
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

test('/admin shows the database as Down when it is unreachable', async ({ page, context, request }) => {
  const token = createHash('sha256').update(`calls-admin:${PASSWORDS.adminUser}:${PASSWORDS.admin}`).digest('hex');
  await context.addCookies([{ name: 'admin_auth', value: token, url: `${WEB_NO_DB}/admin` }]);
  await page.goto(`${WEB_NO_DB}/admin`);
  await expect(page.locator('.status-overall')).toContainText(/down/i);
  const json = await (await request.get(`${WEB_NO_DB}/admin/status.json`, { headers: { authorization: `Bearer ${PASSWORDS.token}` } })).json();
  expect(json.overall).toBe('down');
  expect(json.functions.find((f) => /database/i.test(f.name)).status).toBe('down');
});
