# Wright AI Solutions website

Homepage and order flow for the flyer service. Next.js, same stack as `web/`.

## Run it on your computer

```bash
cd site
npm install
npm run dev
```

Open http://localhost:3001. Pages:

- `/` homepage with before/after, how it works, pricing and FAQ
- `/order` order form (package, ad screenshot, business details). `?package=basic|quality|three` preselects a package; `?promo=CODE` is saved on the order
- `/thanks` confirmation
- `/orders` order inbox, behind a password: each order, its uploads, the finished flyer and a "Send to customer" button
- `/login` sign-in for the inbox
- `/admin` status of the whole business (orders, flyers, scheduled jobs, text bot, calling app, Stripe, email, database), grouped by importance, plus Settings (Latest update, the flyer-email hold switch, which settings exist). It re-checks every minute and has its own login (`ADMIN_USER` and `ADMIN_PASSWORD`). `/admin/status.json` is the same as JSON. Old `/admins` links redirect

Without a `DATABASE_URL`, orders and uploads are saved under `site/data/` (git-ignored), which is fine on your own computer. Online, set `DATABASE_URL` and they go to the Neon database the calling app uses (tables `orders` and `order_files`).

Photos are shrunk in the browser before they are sent (1800 px on the long side), so a whole order fits in one request.

## From order to flyer

1. A customer orders. With Stripe on, the order becomes `paid` when Stripe confirms the payment (its webhook at `/api/stripe/webhook`, or the customer returning from checkout, whichever comes first). Without it, press **Mark paid** in the inbox.
2. The flyer maker picks up paid orders (Basic: the plain template filled in from the form; Quality: written by Claude; Animated: a Quality flyer plus a 6-second looping video; a 3-pack still gets one version, the other two by hand): `python -m leadfinder.orders --db` (the daily GitHub run does this first; with `GITHUB_REPO` and `GITHUB_DISPATCH_TOKEN` set, the site starts a run the moment an order is paid). Locally: `python -m leadfinder.orders --dir site/data`.
3. When the flyer is made on a paid order, it is emailed to the customer straight away and you get an email saying so (or that it needs you). It also shows in `/orders`, where you can edit the message and press **Send to customer** to send a corrected one. To check every flyer before it goes out, turn on "Hold flyer emails" on `/admin`; held flyers are only emailed when you press Send.

## Settings (environment variables, all optional)

| Variable | What it does |
| --- | --- |
| `STRIPE_SECRET_KEY` | Turns on card payment through Stripe Checkout. Without it, orders are saved unpaid. Use a `sk_test_...` key to try it. |
| `STRIPE_WEBHOOK_SECRET` | The signing secret (`whsec_...`) of a Stripe webhook that sends `checkout.session.completed` to `https://<site>/api/stripe/webhook`. Marks an order paid even if the customer closes the tab. |
| `ORDER_ALERT_TO` | Your own email address. With email set up, you get a message when an order is paid and again when its flyer is ready (or needs you). |
| `GITHUB_REPO`, `GITHUB_DISPATCH_TOKEN` | `owner/name` of this repository and a fine-grained token for it with Actions read and write. With both set, a paid order starts the flyer maker right away instead of waiting for the daily run. |
| `SITE_URL` | Public address used for Stripe's return links. Defaults to the address you opened. |
| `ORDERS_DIR` | Where orders are saved when there is no database. Defaults to `site/data`. |
| `DATABASE_URL` | The Neon database. Needed online. |
| `APP_PASSWORD` | Password for `/orders`. Without it the inbox stays closed. |
| `ADMIN_USER`, `ADMIN_PASSWORD` | Username and password for `/admin`. Without both the status page stays closed. |
| `ADMIN_STATUS_TOKEN` | Lets a monitor, or the calling app, read `/admin/status.json` (`Authorization: Bearer ...`). Use the same value in both apps, at least 16 characters: a shorter one is refused, and the admin page says so. |
| `CALLING_APP_URL` | The calling app's address, so `/admin` can show its status too. |
| `PROMO_CODE` | The promo code customers type (FLYER40 when unset). The prices with and without it come from `prices.json`. |
| `PROMO_ENDS` | Optional last day of the promo code, like `2027-03-31`. After it, the code is refused. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Turn on the "Send to customer" email through Resend, e.g. `Wright AI Solutions <orders@wrightaisolutions.org>`. `EMAIL_REPLY_TO` is optional. |

Prices live in `prices.json` at the top of the repository (copied into `lib/prices.js` by `node scripts/sync-shared.mjs`). The turnaround text lives in `lib/site.js`.

Tests: `npm test` (prices, the order form checks, the Stripe signature, paying once, emailing a flyer once), `npm run lint`, `npm run build`.

## Before going public

- Homepage examples are for Dunkwell Pool Care, a made-up business, kept in public/examples/ (quality.webp, animated.mp4 and the style-*.mp4 clips with their .webp posters in the "Animated styles" section). They are rendered from skills/flyer-remake/look-*.html with tiers.animate; replace those files if the examples are re-rendered.
