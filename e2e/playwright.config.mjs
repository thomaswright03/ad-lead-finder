// Browser tests of both apps, run by CI (.github/workflows/ci.yml, job "Browser tests") against
// production builds and a throwaway Postgres, with every outside service (Twilio, Stripe, Resend,
// GitHub, Claude) unset, so nothing can be sent or charged.
//
// Locally: build web/ and site/ (npm run build in each), start a throwaway Postgres, then
//   E2E_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/e2e npm test
// PW_CHROME=/path/to/chrome uses an installed Chrome instead of Playwright's own browser.
import { defineConfig, devices } from '@playwright/test';

const DB = process.env.E2E_DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/e2e';
export const PASSWORDS = { app: 'e2e-app-password', adminUser: 'e2e-admin', admin: 'e2e-admin-password', token: 'e2e-status-token-0123456789' };
const env = (db) => ({
  DATABASE_URL: db,
  APP_PASSWORD: PASSWORDS.app,
  ADMIN_USER: PASSWORDS.adminUser,
  ADMIN_PASSWORD: PASSWORDS.admin,
  ADMIN_STATUS_TOKEN: PASSWORDS.token,
  NODE_ENV: 'production',
  NEXT_TELEMETRY_DISABLED: '1',
  // No internet here: the mail-server lookup on typed email addresses is skipped (web/lib/emailCheck.js).
  EMAIL_DNS_CHECK: 'off',
  PATH: process.env.PATH,
  HOME: process.env.HOME || '',
});
const server = (app, port, db) => ({
  command: `npx next start -p ${port}`,
  cwd: `../${app}`,
  port,
  env: env(db),
  reuseExistingServer: false,
  timeout: 120_000,
});

export default defineConfig({
  testDir: './tests',
  globalSetup: './setup.mjs',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], launchOptions: process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME, args: ['--no-sandbox'] } : {} } },
    // Customers order on phones, many on iPhone Safari: the order site's tests also run in WebKit
    // at an iPhone size (Safari's engine), so a layout or form break there is caught too.
    { name: 'webkit-iphone', testMatch: /site\.spec\.mjs$/, use: { ...devices['iPhone 13'] } },
  ],
  webServer: [
    server('web', 3100, DB),
    server('site', 3101, DB),
    // The calling app with its database switched off, for the status page's "Down".
    server('web', 3102, 'postgresql://postgres@127.0.0.1:1/nothing-here'),
  ],
});
