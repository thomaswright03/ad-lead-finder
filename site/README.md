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
- `/admins` live status of the site's critical parts (database, Stripe key and webhook, Resend domain, owner alerts, GitHub flyer runs, stuck or failed orders, which settings exist). It re-checks every minute and has its own login (`ADMIN_USER` and `ADMIN_PASSWORD`)

Without a `DATABASE_URL`, orders and uploads are saved under `site/data/` (git-ignored), which is fine on your own computer. Online, set `DATABASE_URL` and they go to the Neon database the calling app uses (tables `orders` and `order_files`).

Photos are shrunk in the browser before they are sent (1800 px on the long side), so a whole order fits in one request.

## From order to flyer

1. A customer orders. With Stripe on, the order becomes `paid` when Stripe confirms the payment (its webhook at `/api/stripe/webhook`, or the customer returning from checkout, whichever comes first). Without it, press **Mark paid** in the inbox.
2. The flyer maker picks up paid orders (Basic: the plain template filled in from the form; Quality: written by Claude; Animated: a Quality flyer plus a 6-second looping video; a 3-pack still gets one version, the other two by hand): `python -m leadfinder.orders --db` (the daily GitHub run does this first; with `GITHUB_REPO` and `GITHUB_DISPATCH_TOKEN` set, the site starts a run the moment an order is paid). Locally: `python -m leadfinder.orders --dir site/data`.
3. The flyer shows up in `/orders`. Check the price and deal, edit the message, and press **Send to customer**. Nothing is emailed until that button is pressed.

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
| `ADMIN_USER`, `ADMIN_PASSWORD` | Username and password for `/admins`. Without both the status page stays closed. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Turn on the "Send to customer" email through Resend, e.g. `Wright AI Solutions <orders@wrightaisolutions.org>`. `EMAIL_REPLY_TO` is optional. |

Prices, the sale label, turnaround and revisions text live in `lib/site.js`.

## Before going public

- Homepage examples are for Dunkwell Pool Care, a made-up business. They are copied from /mnt/project-files/site-examples/ into public/examples/. Re-copy them if they are re-rendered.
