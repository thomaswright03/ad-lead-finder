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
- `/orders` order inbox with uploaded screenshots (local only; hidden in production unless `SHOW_ORDERS` is set)

Orders and uploads are saved under `site/data/` (git-ignored).

## Settings (environment variables, all optional)

| Variable | What it does |
| --- | --- |
| `STRIPE_SECRET_KEY` | Turns on card payment through Stripe Checkout. Without it, orders are saved unpaid. Use a `sk_test_...` key to try it. |
| `SITE_URL` | Public address used for Stripe's return links. Defaults to the address you opened. |
| `ORDERS_DIR` | Where orders are saved. Defaults to `site/data`. |

Prices, the sale label, turnaround and revisions text live in `lib/site.js`.

## Before going public

- Storage is local files, which Vercel doesn't keep. Move orders to Neon (like `web/`) and uploads to Blob storage before deploying.
- Homepage examples are for Dunkwell Pool Care, a made-up business. They are copied from /mnt/project-files/site-examples/ into public/examples/; re-copy when those are re-rendered with the real photo.
