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

Without a `DATABASE_URL`, orders and uploads are saved under `site/data/` (git-ignored), which is fine on your own computer. Online, set `DATABASE_URL` and they go to the Neon database the calling app uses (tables `orders` and `order_files`).

Photos are shrunk in the browser before they are sent (1800 px on the long side), so a whole order fits in one request.

## From order to flyer

1. A customer orders. With Stripe on, the order becomes `paid` when they return from checkout. Without it, press **Mark paid** in the inbox.
2. The flyer maker picks up paid orders: `python -m leadfinder.orders --db` (the daily GitHub run does this first; run the workflow by hand to do it sooner). Locally: `python -m leadfinder.orders --dir site/data`.
3. The flyer shows up in `/orders`. Check the price and deal, edit the message, and press **Send to customer**. Nothing is emailed until that button is pressed.

## Settings (environment variables, all optional)

| Variable | What it does |
| --- | --- |
| `STRIPE_SECRET_KEY` | Turns on card payment through Stripe Checkout. Without it, orders are saved unpaid. Use a `sk_test_...` key to try it. |
| `SITE_URL` | Public address used for Stripe's return links. Defaults to the address you opened. |
| `ORDERS_DIR` | Where orders are saved when there is no database. Defaults to `site/data`. |
| `DATABASE_URL` | The Neon database. Needed online. |
| `APP_PASSWORD` | Password for `/orders`. Without it the inbox stays closed. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Turn on the "Send to customer" email through Resend, e.g. `Wright AI Solutions <orders@wrightaisolutions.org>`. `EMAIL_REPLY_TO` is optional. |

Prices, the sale label, turnaround and revisions text live in `lib/site.js`.

## Before going public

- A customer who pays but closes the tab before returning from Stripe stays `unpaid` until marked by hand. A Stripe webhook would close that gap.
- Homepage examples are for Dunkwell Pool Care, a made-up business. They are copied from /mnt/project-files/site-examples/ into public/examples/. Re-copy them if they are re-rendered.
