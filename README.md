# ad-lead-finder

The whole of Wright AI Solutions' flyer business, from finding a lead to emailing the finished flyer.
This is how it runs in production (nothing here runs on a laptop):

```
GitHub Actions in the public repository thomaswright03/ad-lead-search (6:17 AM and 2:17 PM Phoenix)
  lead finder: Meta Ad Library search -> filters -> company check -> phone number
        |
        v
Neon Postgres  <---------------------------------------------------------------+
        |                                                                       |
        v                                                                       |
Calling app (web/, Vercel project lead-calls)                                   |
  Call today queue -> call -> outcome -> first text (Twilio)                    |
        |                                                                       |
        v                                                                       |
Texting bot (text-bot.yml, hourly; Claude Code on the plan token) takes the order by text
        |                                                                       |
        v                                                                       |
Order site (site/, Vercel project ad-flyer-site, wrightaisolutions.org)         |
  order form or pay link -> Stripe Checkout -> paid                             |
        |                                                                       |
        v                                                                       |
Flyer run (daily-leads.yml "orders", started on payment; Claude Code) ----------+
        |
        v
Resend emails the finished flyer to the customer; the owner gets alerts
```

- **Merging to `main` deploys both Vercel projects to production** (the calling app and the order
  site). CI (`.github/workflows/ci.yml`: Python tests and lint, both apps' lint, type check, tests and
  build, and browser tests of both apps) runs on every pull request. **CI blocks a merge only while
  the branch rule on `main` is on** (GitHub > Settings > Rules: require the four checks below; this
  works on a public repository and on a private one with GitHub Pro). It is an owner setting, not
  code, so if the rule is off, whoever merges must check that all four checks are green first.
- **Claude runs through the Claude Code command line with the plan token** (`CLAUDE_CODE_OAUTH_TOKEN`),
  pinned in `claude.json`. Production uses **no Anthropic API key**. The optional AI judging of ads
  (`ai.enabled` in `config.yaml`) is **off** in production.
- **Configuration is real environment variables only**: Vercel project settings for the two apps,
  GitHub Actions secrets for the workflows. There is no `.env` file.
- **Secrets, by place** (every variable is explained in "Every setting" below and in `site/README.md`):
  - GitHub Actions secrets: `DATABASE_URL`, `CLAUDE_CODE_OAUTH_TOKEN`, and `BACKUP_PASSPHRASE` (required: the nightly backup fails without it rather than saving an unencrypted copy)
    (encrypts the nightly database copy). Also set `RESEND_API_KEY`, `EMAIL_FROM` and `BOT_ALERT_TO` there
    (the same values as in the calling app's Vercel project), in this repository and in
    `ad-lead-search`: a job that cannot reach the database cannot record its failure, so these three
    are the only way it can email the owner. Without them such a failure shows only in the Actions tab.
  - Vercel, calling app: `DATABASE_URL`, `APP_PASSWORD`, `ADMIN_USER`, `ADMIN_PASSWORD`,
    `ADMIN_STATUS_TOKEN`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`, `RESEND_API_KEY`,
    `EMAIL_FROM`, `BOT_ALERT_TO`, `GITHUB_REPO`, `GITHUB_DISPATCH_TOKEN`, `PIN`.
  - Vercel, order site: `DATABASE_URL`, `APP_PASSWORD`, `ADMIN_USER`, `ADMIN_PASSWORD`,
    `ADMIN_STATUS_TOKEN`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`,
    `ORDER_ALERT_TO`, `GITHUB_REPO`, `GITHUB_DISPATCH_TOKEN`, `SITE_URL`.
  - `ADMIN_STATUS_TOKEN` must be **at least 16 characters** and the same in both apps; a shorter one
    is refused, and Settings and `/admin` say so.
- **Is it working?** Each app's `/admin` (also `/admins`) shows every part with OK, Warning, Down or
  Unknown. See "Status page, alerts and switches" and "Backups and restore" below.

The rest of this file explains each part, then how to run the lead finder on your own computer.

## How it works

1. **Search** (`leadfinder/scraper.py`). Opens Ad Library searches like "call or text Phoenix" in a real Chromium browser, logged out. It reads the ad data the page itself loads (server-rendered JSON and background GraphQL responses), scrolling slowly. It doesn't parse HTML, so most of Meta's page redesigns won't break it.
2. **Filter for free** (`leadfinder/filters.py`). Keeps active ads with a picture (the business may also run video ads) running 7-730 days from pages under 5,000 likes; the lead's "days running" is its longest-running active ad. One ad per business. It also drops:
   - **pages named only a person's name** ("Liz Garcia", "Mike Johnson", "John Q. Smith"): two or three plain name words starting with a common first name, or with a personal Facebook category like Profile or Public Figure when the first name is not on the list (`leadfinder/names.py`). A name that looks like a business is always kept, whatever its category: a trade or business word ("Johnson Pool Care", "Mike Johnson Plumbing"), a possessive ("Mike's"), LLC/Co/Inc/Services, a title (Dr., DDS), "&", digits, one word or four or more words. Add your own business words with `extra_business_words`;
   - **a blocked business type**: only pages whose Facebook category is government, staffing, media, blogs, brands, fashion, clothing, shopping, e-commerce, digital or video creators, public figures or sports are dropped (owner's list, 2026-12-08). Every other business type is kept. The list is `BLOCKED_CATEGORIES` in `leadfinder/enrich.py`; add more with `extra_blocked_categories`. The older local-service allow list still exists but only applies with `require_allowed_category: true`.
3. **Check the company** (`check_page` in `leadfinder/filters.py`). For each new business, it opens that company's own Ad Library page (all its active ads, any format) after a 3-6 second pause, and keeps it only if:
   - it runs **fewer than 10 active ads** (`filters.max_active_ads_per_page: 9`),
   - video ads are allowed since 2026-12-08 (`filters.allow_video: true`; set it to false to skip companies running any video ad). A company whose ads are all video is kept too: a video's preview frame stands in as the ad's picture, and a video with no preview frame is looked up without one. The run log counts "no image" (no picture and no video) apart from "video only, video ads off",
   - its longest-running ad has been up **7 to 730 days** (`filters.min_days_running`, `filters.max_days_running`). A week shows it is paying on purpose; up to two years, because an ad left unchanged that long is the tired ad we sell a new one against.
   
   Then it needs a **phone number**, tried cheapest first: the post text; a "Call now" button whose link is the number; the ad image, read with free on-device OCR (Apple Vision via `ocrmac` on a Mac; `pytesseract` on GitHub's runners); the company's other active ads (already loaded in the step above); the website its ads link to (its schema.org phone, its tap-to-call link or a number written on the page, then its contact page: a plain web request, which Facebook can't block); its public Facebook page (logged out, never signed in), reading the phone and email from its Intro / About box (from GitHub's runners Facebook sometimes shows a login wall instead); and then Google Maps, through the free open-source [gosom/google-maps-scraper](https://github.com/gosom/google-maps-scraper) (no API key, no account), accepting only a close name match. On GitHub's runners it runs from its pinned Docker image; elsewhere set `MAPS_SCRAPER` to the scraper's path. The "Phone source" column says `text`, `call button`, `image`, `other ad`, `website`, `facebook page` or `google maps`, and each run's log ends with where the numbers came from and how the website, Facebook-page and Google Maps lookups went. Settings: `require_phone`, `ocr_images`, `lookup_website`, `lookup_contact`, `lookup_maps`.

   **Message by hand.** A company that passes everything but has no phone anywhere isn't dropped: it goes to `output/message-by-hand-YYYY-MM-DD.csv` with a Messenger link (m.me) and a ready-to-paste first message from `message_templates` in `config.yaml` (rotated, no links). You send these yourself; the tool never logs in or messages anyone.
4. **Optional, not used in production: Claude judges** (`leadfinder/scorer.py`, off by default; its package is in `requirements-ai.txt`, which production never installs). With `ai.enabled: true` and Claude credentials, Claude also rates each surviving ad image and only `terrible` ones become leads (see the rubric below). With it off, no Anthropic key is needed and the phone number comes from the post text.
5. **Rank and output** (`leadfinder/output.py`). Leads with a number in one of the area codes we call (`area-codes.json`, see "Area codes we call") are listed first; other numbers are kept, just lower, with a "Local number" column. Within each group, each lead gets a 0-5 **lazy score** (not a filter, just the sort order): post text under 150 characters, mostly ALL CAPS, no offer (free/%/$/off/special...), phone number only in the image, no button. At the end of the run, leads are saved to the database (the calling app) and, locally, to `output/leads-YYYY-MM-DD.csv`, laziest first, with the reasons. AI columns stay blank when AI is off. There's no button requirement: everything in the Ad Library is already a paid ad. The run stops once it has `target_leads`.

**No account twice.** Every company whose ad list is checked, lead or not, is saved in the database (`checked_pages` in Neon; `data/leads.db` when run without `DATABASE_URL`) and skipped after that. A business that was turned down is looked at again when the filters change (a one-time fix in `db/schema.sql`, as on 2026-12-09). (`--dry-run` runs the same checks but saves nothing.)

### The rubric (not used in production: only with `ai.enabled: true` and `pip install -r requirements-ai.txt`, max 10)

| Points | Check | Scored by |
|---|---|---|
| +2 | Ad running 14+ days | data |
| +1 | Page has 1-5 active ads | data |
| +2 | Screenshot, flyer, phone-number graphic, or obvious AI slop | Claude |
| +1 | No clear offer or call to action | Claude |
| +1 | Wall of text or unreadable on a phone | Claude |
| +1 | Not a vertical (9:16 or 4:5) format | Claude |
| +1 | Blurry, stretched or badly cropped image or logo | Claude |
| +1 | High-ticket service (a job is worth $300+) | Claude |

The score ranks leads. The gate is Claude's quality rating: an ad must be rated `terrible` (set `accept_quality: [terrible, weak]` in `config.yaml` to widen the net) and score at least `min_score`. Non-local businesses are skipped.

## Calling app and database (Neon + Vercel)

`web/` is a small calling app (Next.js) that reads the leads from a free Neon Postgres database: a call queue (follow-ups due first, then new leads, Arizona numbers and laziest ads first), tap-to-call, one-tap outcomes with notes and a follow-up date, a message queue for companies with no phone, an all-leads list and a report.

**Area codes we call.** Our Do Not Call Registry subscription covers the five Arizona area codes 480, 520, 602, 623 and 928. The list is in one place, `area-codes.json` at the top of the repository (copied into the calling app by `node scripts/sync-shared.mjs` and read by the lead finder). To add an area code without a code change, set `CALL_AREA_CODES` (for example `480,520,602,623,928,505`) in the calling app's Vercel project and as a GitHub Actions variable or secret. Since 2026-12-08 (owner decision, PR 49) a number outside the list is called and texted like any other lead: it is in Call today (after the Arizona leads of the same kind) and can order a flyer like anyone else, but does not count toward the daily target of leads; it is marked "Outside area codes" on its call card and in All leads (`web/lib/areas.js`). Because the subscription does not cover it, it has no Do Not Call check. Leads from the owner's own ad screenshots (`source = 'screenshot'`, see the Import page) also skip the Do Not Call check, whatever their area code (`web/lib/dnc.js`). Every other lead still needs a fresh check before its first call or text. Texts that go out by themselves (first texts and nudges) are sent only 8 AM to 8 PM where the business is, judged by its area code (`web/lib/hours.js`): Arizona numbers by Phoenix time, Hawaii and Alaska by their own, and any other number only while it is 8 AM to 8 PM on both coasts at once. The Do Not Call page (`/dnc#outside`) shows how many outside numbers there are for each area code, and All leads has an "Outside area codes" filter.

**Stopped after 5 tries.** After 5 tries with no answer or a voicemail, and no other contact, a lead leaves Call today with the status "Stopped after 5 tries" (`MAX_TRIES` in `web/lib/outcomes.js`). It stays in All leads, and logging any outcome on it brings it back.

**Texting from the calling app (optional).** Each lead with a phone number gets a Texts box: pick one of the scripts in `web/lib/templates.js` or write your own, and send one text at a time through your own Twilio number. There is no way to text many leads at once. Replies show as a conversation and put the lead back in today's queue. They are not emailed: you get an email only when a lead agrees to buy by text, when they pay, or when a text reads like a crisis (see "Texting bot"). A reply of STOP marks the lead Do not contact and removes the box. Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_FROM` (the number, or its Messaging Service id starting `MG`) in the app's Vercel project, then in Twilio set the incoming-message webhook to `https://<the app>/api/twilio/sms` (HTTP POST). Without those settings the box does not appear. Only text people who agreed to be texted: the number's carrier registration covers that and nothing else.

### Setting up the calling app and the database

1. In Vercel, import this repo as a project and set its **Root Directory** to `web`.
2. In the project's **Storage** tab, create a **Neon** database (free plan). Vercel adds `DATABASE_URL` to the project for you.
3. Under Settings > Environment Variables, add `APP_PASSWORD` (the password for the site), then redeploy. Optional but recommended: also add `OWNER_NAME` (the one name you sign in under); the app password then works only with that name. You sign in as owner at `/owner` (not `/login`, which is for people with their own password); the first time on each browser a six-digit code is emailed to `BOT_ALERT_TO`, and an owner sign-in ends after 12 hours or 2 hours without use (SECURITY.md, "Who can sign in, and how"). `PIN` may be 4 to 8 digits; six or more is harder to guess.
4. In GitHub, open the repo's Settings > Secrets and variables > Actions and add a secret named `DATABASE_URL` with the same connection string, plus `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`) for the flyers.

That's all the setup: the app reads its settings from Vercel, and the lead run reads its settings from GitHub secrets.

**Where the lead search runs.** Since 2026-12-11 the scheduled lead search (6:17 AM and 2:17 PM Phoenix) runs from its own small public repository, [thomaswright03/ad-lead-search](https://github.com/thomaswright03/ad-lead-search), so it uses none of this repository's GitHub minutes. That repository holds no code of its own: its one workflow checks out this repository and runs `python -m leadfinder` against the same database, with `PUBLIC_LOG=1` so the public run log shows no business name, link or full phone number (`leadfinder/publiclog.py`). It needs its own `DATABASE_URL` secret, and once this repository is private a `SOURCE_REPO_TOKEN` secret that can read it. `.github/workflows/daily-leads.yml` here is the backup: its scheduled runs only make flyers for paid orders that are still waiting, and "Run workflow" in the Actions tab still does a full lead search.

**When a run stops.** At the day's target of leads to call, after `scrape.search_minutes` (70), or after `scrape.stop_after_empty_searches` (40) searches in a row that brought no new company to look up. Every search is remembered, including one that showed no ads, and a search made in the last 20 hours goes to the back of the line, so the afternoon run does not repeat the morning's. There is no `.env` file to keep. If you ever want to run it by hand on a computer, set the same two names as environment variables first.

With `DATABASE_URL` set, every run saves its leads and its "never check twice" memory to Neon (the tables are created on the first run, from `db/schema.sql`) and they show up in the app. A lead that is already there is never overwritten, so call notes and statuses are safe. Without `DATABASE_URL` it works as before (local SQLite memory and the CSV). The CSV backup is always written.

To run the app locally: `cd web && npm install`, export `DATABASE_URL` (a throwaway local Postgres, never the production one) and `APP_PASSWORD` in your shell, then `npm run dev`.

## Step 2: flyers (Claude Code, no API key)

Flyers are made only for **paid orders**: a lead never sees a flyer before paying, so the lead finder makes none (the code that remade every new lead's ad was removed in round 12). A paid order's details (the order form, or the texting bot's order) go to Claude Code with the flyer skill, which writes a 9:16 flyer plus a caption with hashtags.

This uses your Claude subscription through the `claude` command line, not an Anthropic API key:

- **On the Mac:** if Claude Code is installed and you are signed in, there is nothing to set up.
- **Anywhere else (a GitHub run, another computer):** run `claude setup-token` once in Terminal, and save the token it prints as a GitHub secret named `CLAUDE_CODE_OAUTH_TOKEN` (or as an environment variable of that name on that computer). Treat it like a password: never paste it into chat or commit it.

**More usage: the API key switch.** When the Claude plan runs out, the owner can switch every job to an Anthropic API key on Settings > Usage (Claude card, owner only; bot_settings key `claude_login`). Add the key once as a GitHub Actions secret named `ANTHROPIC_API_KEY` in this repository (Settings, Secrets and variables, Actions); nothing goes in Vercel, because no Claude call runs there. Each job reads the switch at its start, so a flip applies from the next run. A Claude process only ever gets the one login chosen. If "API key" is chosen but the secret is missing, runs stay on the setup token and warn in their log. The key is pay per use.

Each flyer takes one to three minutes and counts against your Claude plan's usage. The calling app has no "make the flyer again" button on leads, and no workflow makes lead flyers. A paid order whose flyer failed is retried from the order site's Orders page.

**How a flyer is made.** Claude follows the flyer skill in `skills/flyer-remake/` (hooks by trade, a layout example, a checklist and the photo rules). It uses the skills stored in this repository plus one outside skill, Anthropic's public `frontend-design`, fetched at the exact commit pinned in `claude.json` (`skills_commit`); the download is refused without the pin, so every skill changes only through a pull request here. Then the flyer is rendered to a picture, Claude looks at that picture and fixes what looks wrong (up to two passes).

**The background photo.** A customer's own photo comes first: `remake(..., customer_photo=...)` uses it as the background and looks for nothing else. Without one, Claude proposes free-to-use photos (Pexels and Wikimedia Commons pages, plus search phrases run on Openverse; licences are checked, and share-alike or non-commercial ones are dropped). Each candidate is cropped to phone shape and graded on three loose checks in `skills/flyer-remake/photos.md` (Thomas, 2026-12-09: softer and less specific): it fits the service (the problem, or their kind of work or a clean result), it looks real and normal, and you can tell what it is (part of it off the edge is fine). For a paid order, photos from the business's own website are tried first. The winner is baked into the flyer, and no photo is used for two businesses. When no photo passes the three checks, the flyer is marked **needs photo**: the notes and problem tags are still saved, and the calling app shows that mark. For a paid order, the customer is emailed that their flyer may take an hour or two longer, and the owner gets an "URGENT FLYER NOTICE" email linking to the order's page in the calling app (`/flyers/<order id>`), where a photo is added and the flyer remade. The thank-you and pay pages don't promise 2 to 15 minutes when a Quality or Animated order has no photo.

**Orders from the website.** `python -m leadfinder.orders --dir site/data` makes the flyer for every paid order the website has saved and puts it in `site/data/flyers/<order id>/` (the flyer, a picture of it, the notes, and a small status file). The price and deal come from the order form and are used exactly as typed; anything the customer left blank is left off the flyer and listed in the notes under "ASK THE CUSTOMER". Their own photo is the background when they sent one. `--include-unpaid` also makes flyers for orders not marked paid, and `--id` remakes a single order.

To try flyer changes without touching the database, run the Golden set workflow on a branch (it makes flyers for made-up orders and checks them).

Claude runs in an empty temporary folder with only read, write and web-search tools. The price, offer and deadline on a paid flyer come only from the order; `leadfinder/factcheck.py` holds a flyer that says anything else, and the notes list what to confirm with the customer. Edit `prompts/flyer-remake.md` to change how flyers are made.

## Running it on your own computer

Not needed for production. Useful for trying search settings or watching the scraper work.

### Setup (Mac, about 15 minutes)

```bash
git clone https://github.com/thomaswright03/ad-lead-finder.git
cd ad-lead-finder
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
playwright install chromium
cp config.example.yaml config.yaml
```

**Claude access.** Flyers and the bot use the Claude Code command line: signed in on the Mac, or `CLAUDE_CODE_OAUTH_TOKEN` set in your environment. The optional AI judging of ads (`ai.enabled: true`, off in production) is the only part that would use an Anthropic API key; leave it off unless you are experimenting.

### Running it

```bash
python -m leadfinder --dry-run --no-headless   # first time: watch it work, saves nothing
python -m leadfinder --limit 10                # check at most 10 companies
python -m leadfinder                           # full run
```

Edit `keywords` and `cities` in `config.yaml` to change what it searches. Every keyword is searched once per city.

**A daily schedule on a Mac (not needed: production runs on GitHub Actions).** Run `crontab -e` and add:

```
0 6 * * * cd ~/ad-lead-finder && .venv/bin/python -m leadfinder >> output/cron.log 2>&1
```

## Cost

Everything that runs costs one of these. Prices change; check the linked page before relying on a figure.

| What | Used for | What it costs |
|---|---|---|
| GitHub Actions minutes | paid-order flyers, text bot (hourly, 8 AM-7 PM), screenshots (every 3 hours, 7 AM-7 PM), nightly backup, CI on every pull request | The repository is public until January 1, 2027, and minutes are free while it is. Once it is private, minutes are billed against the account's monthly allowance ([github.com/settings/billing](https://github.com/settings/billing)); Pro includes 3,000. The lead search, which was the largest user (about 4,200 minutes a month at 2 runs of about 72 minutes a day), now runs in the public repository thomaswright03/ad-lead-search, where minutes are free. The two scheduled runs left here take about a minute each unless a paid order is waiting. Extra minutes are billed per minute only if the Actions spending budget is above $0; at $0 every job stops for the rest of the month once the minutes run out. |
| Claude plan (`CLAUDE_CODE_OAUTH_TOKEN`) | flyers, the text bot, screenshots, Ask AI, the golden set | Comes out of the owner's Claude subscription's usage limits, not per call. The default. A run that hits the limit fails and emails the owner. |
| Anthropic API key (`ANTHROPIC_API_KEY`, optional) | the same jobs (not the golden set), only while Settings > Usage says "API key" | Pay per use, billed by Anthropic per token ([claude.com/pricing](https://claude.com/pricing)). Settings > Usage shows what it cost ("Paid on the API key"). Set a spending limit in the Anthropic Console. |
| Vercel (two projects, Hobby) | the calling app and the order site | Free; at most 100 deployments a day (previews are off). |
| Neon | the database | Free plan (0.5 GB storage, a day of restore window). |
| Twilio | texts from the A2P number | Per text segment plus carrier fees, the number's monthly fee and the A2P campaign fee ([twilio.com/en-us/sms/pricing/us](https://www.twilio.com/en-us/sms/pricing/us)). |
| Resend | order, flyer and alert emails | Free up to its monthly email allowance ([resend.com/pricing](https://resend.com/pricing)). |
| Stripe | card payments | A percentage plus a fixed fee per successful charge ([stripe.com/pricing](https://stripe.com/pricing)). |
| Domains and Cloudflare | wrightaisolutions.org and its DNS | The yearly domain fee; Cloudflare DNS is free. |
| Google Maps phone lookup, Pexels, Openverse, Wikimedia | lead phones and flyer photos | Free (no key, or a free key). |

## Undo a bad release

A merge to `main` is a release: Vercel deploys both apps from it within a few minutes, and the
next scheduled GitHub run uses it. To undo one:

1. **Apps, at once (about a minute):** in Vercel open the project (`lead-calls` for the calling app,
   `ad-flyer-site` for the order site) > Deployments, find the last good one, and choose
   "Instant Rollback" (or "Promote to Production") from its menu. Do it for each app the release
   touched. Nothing is rebuilt, so it does not count toward the 100 deployments a day.
2. **The code, for good:** on GitHub open the merged pull request and press "Revert", then merge
   that pull request once CI is green. This also undoes it for the scheduled runs (lead runs, text
   bot, flyers), which always use `main`. Vercel's rollback stays in place until this deploys.
3. **Database changes:** `db/schema.sql` only ever adds tables and columns (`if not exists`), so an
   older release still runs on the newer database and nothing needs undoing. A one-time data fix
   (see `schema_fixes` in the schema) cannot be rolled back this way: restore the rows from a
   nightly copy (see Backups and restore below).
4. **Check:** open both apps' /admin pages; every Important row should be OK. If the release sent
   something wrong (a text, an email), the apps' Off switches stop it while you undo: Settings >
   Bot "Off" for texts.

Every merged pull request is listed at Actions > CI on `main` and in each app's Vercel deployments,
which serve as the release list.

## Staying out of trouble

- **Never log in** to Facebook in this browser. The scraper only reads public Ad Library pages.
- Keep volume modest (a few hundred ads a day). It pauses 6-12 seconds between searches and 2-4 seconds before each company lookup (`scrape.pause_between_searches`, `scrape.page_lookup_pause`, `scrape.scroll_delay`); raise these if Facebook ever shows a login wall. Each run ends with a per-search table (ads, companies looked up, leads): drop keywords that never produce leads, which saves the most time.
- If it reports a login wall or block, it stops; wait a few hours before running again.
- Meta's terms prohibit automated collection. Courts have sided with scrapers of public, logged-out data so far, but that's a risk you accept by running this.
- A phone number in an ad is not consent to text it. Call by hand.

## When it breaks

Meta changes the Ad Library from time to time. Run `python -m leadfinder --dry-run --no-headless -v` and watch. If the browser shows ads but the log says 0 found, the data format moved; `leadfinder/parse.py` is the only file that should need changes. `output/raw-ads.json` holds everything from the last run for debugging.

## Tests

```bash
pip install -r requirements.txt               # pinned with hashes, so nothing else can share this line
pip install ruff==0.16.9 mypy==2.4.1 pytest-cov==7.1.0   # the check tools, the versions CI uses
ruff check .                           # Python lint (rules in ruff.toml)
ruff format --check .                  # Python formatting (run `ruff format .` to fix)
mypy leadfinder                        # Python types
python -m pytest                       # the lead finder, text bot and flyer maker (offline)
cd web && npm ci && npm run lint && npm run typecheck && npm test && npm run build    # the calling app
cd site && npm ci && npm run lint && npm run typecheck && npm test && npm run build   # the order site
cd e2e && npm ci && npx playwright install chromium && npx playwright test          # browser tests (after both builds)
```

The Python tests run offline against a synthetic fixture shaped like the Ad Library's responses.
The database tests (the Postgres store, run records, and the call-outcome guard in
`web/test/outcomeSave.test.mjs`) need a throwaway Postgres: set `TEST_DATABASE_URL` (never the
production database). The browser tests (`e2e/`) start both built apps on a throwaway Postgres
(`E2E_DATABASE_URL`) with every outside service unset, and check the home page's example flyers keep
their 9:16 shape, the order form, the call queue, paging, and that `/admin` shows Down without a
database. `npm run typecheck` checks `lib/`, `app/` and `components/` in both apps with strict null
checks (JSDoc types, `tsconfig.check.json`). All of this runs on every pull request, once (`.github/workflows/ci.yml`, no secrets; it does not run again on the push to `main`; CI starts
its own Postgres). CI stops a merge only while the branch rule on `main` requires "Python tests", "web (lint, test, build)",
"site (lint, test, build)" and "Browser tests (both apps)" (GitHub > Settings > Rules). If that rule
is off, check all four are green before merging: a red build can ship if nobody looks.

**Shared files.** A few files are written once and copied into both apps, because Vercel builds
each app from its own folder: `prices.json` (the one price list), `db/schema.sql` (every table),
`shared/statusCore.js` and `shared/StatusView.js` (the status page), `shared/eslint.config.mjs` and
`area-codes.json` (the area codes we call, copied to `web/lib/areaCodes.js`).
After changing one, run `node scripts/sync-shared.mjs`. Tests and CI fail when a copy is out of date.

**The AI model and Claude Code version** are pinned in `claude.json` and used by every workflow.
The "Golden set" check (`.github/workflows/golden.yml`) runs by itself on every pull request that
changes `claude.json`, `prompts/`, `skills/` or `leadfinder/textbot.py`: it makes the sample replies
(and, when the flyer side changed, the flyers) in `tests/golden/set.json` with the pinned model and
fails if any case is off, listing each case on the run's summary page. It can also be run by hand
from the Actions tab.

## Texting bot (calling app)

The calling app has an **Import** page (paste a list or a CSV; tick the box only when everyone on
it said yes to texts) and a **Bot** page with a three-way switch: Off, Drafts only, On.

- The bot works only on leads tagged `ai-outreach-eligible` (ticking "OK to text" adds the tag).
  It sends one fixed opening text and answers their replies. When they go quiet it sends nudge 1
  after 23 hours and nudge 2 three days later (fixed wording, leadfinder/textbot.py NUDGES); any
  text from them starts that over. Emails get the same drip (leadfinder/emailbot.py).
  It never touches anyone without the tag.
- Replies are written by Claude Code on your Claude plan in the `Text bot` GitHub
  Actions run (`leadfinder/textbot.py`, secrets `DATABASE_URL` and `CLAUDE_CODE_OAUTH_TOKEN`; no
  API key). The run only saves drafts. The calling app sends them: when you press Send (Drafts
  only), or by itself (On). Replies go out at any hour; first texts and nudges only 8 AM to 8 PM where the business is (by area code, see "Area codes we call").
- Rules enforced in code, outside the AI (`web/lib/safety.js`, `web/lib/inbound.js`): stop
  requests in everyday words end texting and get one confirmation text; a legal or refund
  message, a request for a call, an order question or angry words hand the lead to you; a bot
  text may only link to the site; a draft with a price not on the list, a promise, or over 320
  characters is never sent; after 30 bot texts to one number a person takes over (`MAX_BOT_TEXTS` in `leadfinder/textbot.py`).

### Orders and payment by text

The bot can take an order in the conversation. It asks for four things (which flyer, what it
advertises, the price or deal to show, the email for the finished flyer) and a photo of their work
if they have one, which they can send as a picture text. Then code takes over:

1. The order is saved as an unpaid order, the same shape the website's order form saves
   (`orders.data` with `"source": "text"` and the lead's id), with the pictures they texted and,
   for a lead the finder found, their current ad.
2. One fixed text goes out with the price from the price list and a pay link on your own site:
   `wrightaisolutions.org/pay/<order id>`. The lead gets the `ai-order-link-sent` tag and a note
   listing what they ordered.
3. The pay page shows the order and one button to Stripe's checkout. Opening the link changes
   nothing; only the button does.
4. When Stripe says it is paid, everything a website order does happens (flyer run, your alert
   email), and the bot texts one fixed confirmation and adds `ai-order-placed`, which ends nudges.

The bot never takes a card number, and never writes a total or a pay link itself: both texts
about money are fixed wording in `leadfinder/textbot.py` (`order_text`, `paid_text`). An order
with something missing is handed to you instead of becoming a pay link. Pictures a lead texts
are kept in `text_media` and shown in the inbox. The test page has **Send a picture** and
**Pretend they paid** to try the whole thing.

### Try the bot without sending anything (test page on your own computer)

From the top folder of your copy of this repository (wherever you cloned it):

```
python3 -m leadfinder.botlab
```

That opens `http://localhost:3077`. You play the lead: type what they might text and see what the
bot answers. **Start over** begins a new conversation, and **Skip ahead: they don't reply** jumps
to the next nudge. Each step shows what the live app would record: tags, notes, a hand-off to you,
a stop request. "What the bot is told" lets you try other instructions on that page only, and
**Copy this test** copies the conversation so you can paste it to Claude with what to change.

Nothing is sent and nothing is saved: no Twilio, no database, no leads. It runs the same fixed
rules as the app (through Node) and the same instructions and checks as the GitHub run, and the
texts are written by Claude Code on this computer, so it needs the `claude` command signed in
(the Claude plan, no API key). Stop it with Ctrl+C in Terminal.

If the bot ever can't run in GitHub (a bad token, say), the `Text bot` run now ends red with the
reason, and the lead is left for the next run; only a reply still unwritten after two hours is
handed to you.

### Tags, notes and the rest (built to match the Kaizen bot in GoHighLevel)

Every lead has **tags** (table `lead_tags`). The bot reads them to decide what it may do and
writes them to record what it did. You add or remove them in the inbox's Details panel or on the
lead, and removing one undoes what it stands for. Your own tags are allowed; the bot ignores them.

| Tag | Meaning |
| --- | --- |
| `ai-outreach-eligible` | They said yes to texts. The bot may text first and answers replies. |
| `ai-outreach-sent` | The bot's first text went out. |
| `ai-followup-1-sent`, `ai-followup-2-sent` | Nudge 1 (after 23 hours) and nudge 2 (3 days later) went out. Removed when they text. |
| `ai-followups-stopped` | No more nudges (they said no, or asked not to be followed up). The bot still answers. |
| `ai-needs-human` | A person has the conversation. The bot writes nothing until the tag is removed. |
| `ai-follow-up-promised` | The bot told them a person would do something. Do it, then remove the tag. |
| `ai-liability-flag` | The bot sent a text a person should read (a guarantee, an off-list price and so on). |
| `ai-dnd-review-needed` | The number is blocked but nothing shows they asked to stop. |
| `ai-opted-out` | They asked to stop. Nothing texts them (do-not-disturb). Only a person removes it. |
| `ai-order-placed` | A paid website order came from this phone number. Nudges stop. |

- **Notes**: the bot leaves a note each time it tags, stops or flags something, and you can add
  your own (Details panel).
- **Do not disturb**: "Block texts to this number" adds `ai-opted-out`; "Allow texts again" removes it.
- **Taking over**: texting a lead yourself in a conversation the bot is having adds `ai-needs-human`.
  "Give back to bot" removes it.
- **One lead now**: "Have the bot work on this lead now" starts a run for that number only
  (`python -m leadfinder.textbot --phone 6025550123`).
- **Kill switch and dry run**: the Bot page's Off stops everything except recording stop
  requests; Drafts only writes texts without sending any.
- **Daily report** (Bot page, "Open the daily report"): the `Bot daily report` workflow runs each
  morning. Claude reads yesterday's bot conversations, then the app runs its safety checks (no
  text after a stop request, hours, links, risky wording, duplicates and more), re-reads old texts
  for stop requests nothing recorded, and lists who is waiting on you. To get the report and
  flagged-text alerts by email, add `RESEND_API_KEY`, `EMAIL_FROM` and `BOT_ALERT_TO` to the
  calling app's Vercel settings.
- **Edit details / Delete this lead**: on the lead and in the Details panel. Delete asks for the PIN.
- For answers within a couple of minutes instead of the hourly run, add `GITHUB_REPO` and
  `GITHUB_DISPATCH_TOKEN` to the calling app's Vercel settings (same values as the flyer site).
- **Clearing a conversation** (Texts, under Details) deletes every text with that number and asks
  for the owner's PIN each time: set a 4-digit `PIN` setting on the calling app in Vercel. Five
  wrong tries lock it for 15 minutes. Stop requests are kept, and the lead is un-marked OK to text.

## People and payouts (calling app)

For someone who works leads and is paid a share of the flyers they sell.

- **Add them** on the Payouts page (owner only, needs the PIN): a name, a share in percent (45 by default) and, if you want, a promo code of their own. You get a one-time link to send them. They choose their own password there, so nobody else ever sees it. Do not give them the app's own password: it is the owner's, and it only works on the owner's own sign-in page (`/owner`).
- **Their name on a lead.** Everything a signed-in person does on a lead is kept with their name and the exact time (table `lead_touches`): importing it, logging a call, sending a text or the bot's draft, adding a note, taking a conversation over from the bot, editing it. The bot's own texts are nobody's. The lead's card shows who is on it.
- **Whose sale it is.** A paid order counts for a person when they imported its lead, logged a call on it or sent it a text before the moment of payment (`EARNS` in `web/lib/payoutRules.js`; notes and edits are kept under their name but do not earn). There is no time limit: an import counts even if the bot does all the texting afterwards. What they do after the payment never counts. Only a business's first paid order earns (the same lead, or the same phone number); repeat orders are the owner's alone. If two earning people were on the lead, the one the owner gave it to wins, otherwise whoever was first. A sale also counts when the customer typed that person's own promo code on the site (same price as the general code; the text scripts of whoever is signed in hand out their own code). Orders are matched to a lead by the lead id (orders by text) or by phone number (orders on the site).
- **The Payouts page** lists each person's orders for a month, what the customers paid, the share, and what is still owed. "I paid ..." only records the payout; no money moves. Refunds are not seen automatically: press Remove on an order you refunded. If that order was already paid out, its share is taken off the next payout that covers it. The owner can also credit any uncredited order to a person by hand. A credit keeps the percentage it was made with, so changing someone's share only affects later sales.
- **Payouts is locked** until the PIN (owner) or the person's own password is typed; it stays open on that device for 10 minutes, and "Lock Payouts" closes it sooner.
- **My profile** (side menu, under Results): each person's leads by pipeline step, each opening read-only with its whole conversation; their email and/or phone; how they want to be paid (Zelle, PayPal, Venmo or Apple Cash, with the handle); and a password change. The owner sees each person's payout method on Payouts and can open any person's leads from Profiles.
- **Forgot password** on the sign-in page sends a link to the email (Resend) and/or phone (Twilio) on the person's profile. It works once, for 30 minutes; one link per person every 2 minutes; five asks per 15 minutes from one address; the page says the same thing whether or not the account exists. The owner's password is APP_PASSWORD and is changed in Vercel.
- **Step in?** On Texts, a conversation the bot is handling (bot on, OK to text, nothing flagged for a person) shows a live Bot sign. Sending a text into it needs the PIN every time; the text then flags it for a person, as before.
- **What a person can do.** Everything in the app, importing leads included, except switching the bot's mode and anything that asks for the PIN. They see only their own payouts. Turning their sign-in off stops their password and their promo code at once, and new sales are no longer credited to them.

The rules are in `web/lib/payoutRules.js` (tested in `web/test/payoutRules.test.mjs`); the tables `people` and `payouts` and the sign-in are in `web/lib/people.js` and `web/lib/auth.js`.

## Status page, alerts and switches

- **`/admin` in both apps** shows whether the whole business is working: leads found today, the text
  bot, flyers made and emailed, each scheduled job (last run, next run, missed or failed), Claude
  Code, the database, backups, and each app's own parts (texting, email, Stripe, sign-in, version).
  It has its own sign-in (`ADMIN_USER`, `ADMIN_PASSWORD`, kept apart from the everyday password).
  `/admin/status.json` gives the same as JSON; send `Authorization: Bearer <ADMIN_STATUS_TOKEN>`
  to read it from a monitor. With the same `ADMIN_STATUS_TOKEN` in both apps, each page also shows
  the other app.
- **Owner emails: only when somebody pays** (Thomas, 2026-12-15). The order site emails you a paid
  order, a Stripe payment that needs a look (paid twice, not matched) and a paid order that is stuck
  (no photo, flyer failed or held). The calling app emails only your sign-in code and a text that
  reads like a crisis. Everything else (order agreed / pay link sent, daily report, records
  reminder, the run checks below) is shown in the apps but not emailed: see `OWNER_KINDS` in
  `web/lib/mail.js` and `site/lib/email.js`.
- **Missed or weak runs are checked (no longer emailed).** Every workflow records its run in the `job_runs` table
  (`python -m leadfinder.runs`) and then asks the calling app to check. A failed run, a day whose
  two lead runs together saved fewer than `daily_target` leads (judged once the 2:17 PM run is in, so
  a slow morning alone is never emailed), or a job that did not run at all sends one email (to
  `BOT_ALERT_TO`).
  A Vercel cron (`web/vercel.json`) checks once a day too, in case GitHub itself stops running.
- **Holding flyer emails.** Settings (calling app) or the admin page (site) has a switch that stops
  finished flyers being emailed to customers automatically. Held flyers wait on `/orders` for you to
  press Send. It takes effect for the next flyer with no redeploy.

## Emergency: what to switch off, and what to do when Claude is down

Nothing here needs a code change or a redeploy.

| Something is going wrong with... | Do this | What stops | What keeps working | How you know it worked |
|---|---|---|---|---|
| **Anything, and you do not know what** | Calling app **Settings > Pause everything** (or the order site's /admin, same button) | Every text, new order, payment page, text bot run, flyer maker run, lead run and screenshot run. Finished flyers wait for you | Payments already made are still recorded, calls, the apps, STOP requests | The card says Paused; the scheduled runs show "Paused" on the status page; press Resume everything to undo |
| Texts to leads | Calling app, Bot page, set the bot to **Off** | All texting by the bot | Recording a lead's STOP or ALTO, calls, orders | /admin "Text bot" row shows Off; Texts page shows no new sent texts |
| A flyer you do not trust going out | Calling app Settings (or site /admin), **hold flyer emails** | Flyers being emailed on their own | Flyers are still made; they wait on /orders for you to press Send | Orders page shows them as Held |
| The lead finder | GitHub, Actions tab, "Daily leads", the three dots, **Disable workflow** | New leads (twice a day) | The calling app, texts, orders | The workflow shows Disabled; enable it the same way |
| Paid orders turning into flyers | Disable the same "Daily leads" workflow or hold flyer emails | Automatic flyers | Payment still works; the order is saved | /admin "Flyers made" row |

Turn each one back on the same way you turned it off.

**If Claude (the plan token or the provider) is down.** The flyer maker, the text bot's replies and the daily bot report all use Claude, so they fail while it is down, and the failing run is recorded and emailed to you.

- Leads, calls, the calling app, payments and the order site do not use Claude and keep working.
- Paid orders are saved and wait. A flyer that fails 3 times stops and asks you; once Claude is back, run the "Daily leads" workflow by hand from the Actions tab (it picks up every paid order still waiting), or open the order's page on the Flyers menu (`/flyers/<order id>`) and make it again.
- Texts from leads still arrive and a STOP is still recorded, but the bot cannot answer. Set the bot to Off so leads are not left hanging, and answer from the Texts page yourself.
- If the token itself expired or was revoked, run `claude setup-token` in Terminal and replace the `CLAUDE_CODE_OAUTH_TOKEN` secret in GitHub (Settings, Secrets and variables, Actions).
- A customer who has paid and is waiting longer than a couple of hours should get a short email from you; the order's page has their email.

## Backups and restore

The database is Neon's free plan, which keeps a restore window (point-in-time restore) of the
last day of changes. For anything older, `.github/workflows/db-backup.yml` saves a full copy every
night (`pg_dump`, read only) as a private artifact of that run: weekday copies are kept 7 days, the
Sunday copy 35 days, so copies always reach back at least 30 days. The `BACKUP_PASSPHRASE`
secret is required: the copy is always encrypted (gpg, AES-256), and the run fails rather than save an unencrypted one. The status page's "Database backup and restore"
row shows the latest copy and the last restore test; a missed night emails you.

**Every night's copy is restore-tested automatically.** The backup run restores the fresh copy into
a scratch PostgreSQL 18 database on the runner (thrown away afterwards) and compares the row count of
every table with the live database (`leadfinder/restorecheck.py`, read only), and compares the
contents of the key tables (orders, leads, texts) by checksum. Each run records how long the
restore took, shown on the status page's backup row. If a table is missing
or short, the run fails and you are emailed; when it passes, the status page shows it as the latest
restore test ("all N rows restored into a scratch database").

To restore from a nightly copy: Actions > Database backup > the run > Artifacts, download it, then
(after `gpg --decrypt` if it is encrypted) `pg_restore --no-owner --dbname=<a new Neon branch's
connection string> leads-YYYY-MM-DD.dump`. Check it on that branch before switching anything over.

To test Neon's own restore window by hand as well (optional now that every copy is restore-tested):

1. In Neon, open the project, then Branches > Create branch, and pick "Past point in time" (for
   example an hour ago). Name it `restore-test`.
2. Open the branch's SQL editor and run `select count(*) from leads; select count(*) from orders;`.
   The counts should be close to today's.
3. Delete the `restore-test` branch.
4. In the calling app, open Settings > Database backup and record the day of the test.

To really restore after a mistake, do steps 1 and 2, then in Neon make that branch the primary
branch (or copy the needed rows back) and redeploy both apps. Nothing in this repository ever writes
to a restore branch.

## Every setting

Set these in each Vercel project (Settings > Environment Variables) or as GitHub Actions secrets.
There is no `.env` file to keep. "Required" means that part does nothing without it.

**Calling app (`web/`, Vercel project lead-calls)**

| Variable | What it does |
| --- | --- |
| `DATABASE_URL` | The Neon database. Required. |
| `APP_PASSWORD` | The owner's password for the app. Required. |
| `APP_TIMEZONE` | Time zone for "today" (default America/Phoenix). |
| `PIN` | 4-digit owner PIN asked before clearing a conversation. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | Texting through your Twilio number. |
| `INTAKE_TOKEN`, `CONTRACT_EVENTS_SECRET` (at least 32 characters each, the same two in the contract app; `CONTRACT_APP_URL` optional) | Buyers, and leads marked "Interested in more than flyers", go to the contract app, and it tells us when a contract is signed or bounces (web/lib/contracts.js, `/api/contract-events`). |
| `TEXT_PROVIDER=telnyx`, `TELNYX_API_KEY`, `TELNYX_FROM`, `TELNYX_PUBLIC_KEY` (`TELNYX_MESSAGING_PROFILE_ID` optional) | Texting through Telnyx instead of Twilio (web/lib/telnyx.js). Set the messaging profile's webhook to `https://<the app>/api/telnyx`. `TELNYX_API_KEY` alone moves only the line check to Telnyx (`LINE_CHECK=twilio` keeps Twilio's). |
| `TEXT_WEBHOOK_URL` | The exact address Twilio posts replies to, when it differs from the address the app sees (used to check Twilio's signature). |
| `RESEND_API_KEY`, `EMAIL_FROM` | Email through Resend for alerts and the daily report. |
| `BOT_ALERT_TO` | Where alerts and the daily report go (falls back to `ORDER_ALERT_TO`). |
| `GITHUB_REPO`, `GITHUB_DISPATCH_TOKEN` | Lets the app start the text bot right away instead of waiting for the hourly run. |
| `APP_URL` | This app's public address, used in links in emails and texts (falls back to `CALLING_APP_URL`). |
| `CALLING_APP_URL` | Same as `APP_URL`; either one works. |
| `SITE_URL` | The order site's address, used for its status on `/admin`. |
| `PROMO_CODE` | The promo code (FLYER40 when unset). The prices come from `prices.json`. |
| `TEXT_COMPANY` | Company name in texts (default Wright AI Solutions). |
| `TEXT_SENDER` | Who signs texts when the lead has no caller (default Thomas with Wright AI Solutions). |
| `TEXT_SITE` | The only website a bot text may link to (default wrightaisolutions.org). |
| `TEXT_PRICE` | How the price is written in texts (default the lowest promo price with the code). |
| `ADMIN_USER`, `ADMIN_PASSWORD` | Sign-in for `/admin`. Without both it stays closed. |
| `ADMIN_STATUS_TOKEN` | Lets a monitor, or the other app, read `/admin/status.json`. The same value in both apps, at least 16 characters (a shorter one is refused; Settings and `/admin` say so). |
| `CRON_SECRET` | Optional. Vercel sends it with the daily watchdog cron; set it so nobody else can trigger it. |
| `CALL_AREA_CODES` | Optional. The area codes we call and text, comma-separated (for example `480,520,602,623,928,801`). Overrides `area-codes.json`; set the same value as a GitHub Actions variable or secret for the lead finder and the bot. |

**Order site (`site/`)**: see `site/README.md`, "Settings".

**Trying the calling app on your own computer** (a throwaway test only; production never uses a
file of settings): start a scratch Postgres, then set the variables in the same terminal and run it,
for example `export DATABASE_URL=postgresql://localhost:5432/leads_test APP_PASSWORD=test` and
`npm run dev` in `web/`. Leave Twilio, Resend and GitHub unset so nothing can be sent. Never point
it at the real database.

**GitHub Actions secrets**: `DATABASE_URL`, `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`),
and optionally `MAPS_SCRAPER` (path to a local Google Maps scraper; GitHub uses Docker). The workflows also read `TEXT_HELP_EMAIL`,
`TEXT_COMPANY`, `TEXT_SENDER`, `TEXT_SITE`, `TEXT_PRICE`, `PROMO_CODE`, `FLYER_MODEL`, `TEXT_BOT_MODEL` and
`TEXT_CHECK_MODEL` when they are set; the model names override `claude.json` for one run only.
The texting bot's yes/no handoff check uses the smaller `check_model` from `claude.json`, and every
bot run ends its log with a "Claude use" line: calls, tokens and cost for each part (replies,
nudges, handoff check, daily review).
