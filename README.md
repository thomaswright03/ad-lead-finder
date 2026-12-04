# ad-lead-finder

Finds local businesses that are paying to boost weak Facebook and Instagram ads (think: a screenshot of their phone number), scores each ad against an 8-point "bad ad" rubric, and drops the best leads into a Google Sheet with the phone number, what's wrong with the ad, and an opening line for the call.

```
Meta Ad Library  ->  free filters  ->  Claude scores the ad image  ->  Google Sheet (+ CSV)
 (our scraper)      (days running,      (rubric + reads the            one row per business,
                     ad count, likes,    phone number off the image)    never repeats a business
                     boosted post?)
```

## How it works

1. **Scrape** (`leadfinder/scraper.py`). Opens Ad Library searches like "free estimate Phoenix" in a real Chromium browser, logged out. It reads the ad data the page itself loads (server-rendered JSON and background GraphQL responses), scrolling slowly. It doesn't parse HTML, so most of Meta's page redesigns won't break it.
2. **Filter for free** (`leadfinder/filters.py`). Keeps active image ads that have been running 14+ days, from pages with 5 or fewer active ads and under 5,000 likes, that don't link to a website (the tell of a boosted post). One ad per business.
3. **Judge** (`leadfinder/scorer.py`). Right after each search, Claude looks at every surviving ad image and rates the creative `terrible`, `weak`, `decent` or `good`. Only `terrible` ads become leads (a screenshot, a bare phone-number graphic, a cluttered homemade flyer, AI slop). It also reads the phone number off the image and writes a one-line "what's wrong" and pitch angle.
4. **Output** (`leadfinder/output.py`). Leads are appended to your Google Sheet (with an ad thumbnail) and to `output/leads-YYYY-MM-DD.csv` as they're found. The run stops once it has `target_leads`.

**No account twice.** Every account Claude judges, good ad or bad, is saved in `data/leads.db` and skipped forever after. Keep that file; deleting it resets the memory. (`--dry-run` is a preview and remembers nothing.)

### The rubric (max 10)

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

## Setup (Mac, about 15 minutes)

```bash
git clone https://github.com/thomaswright03/ad-lead-finder.git
cd ad-lead-finder
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
playwright install chromium
cp config.example.yaml config.yaml
```

**Claude access.** Sign in with `ant auth login` (Claude Console account, opens your browser), or set `ANTHROPIC_API_KEY` from console.anthropic.com.

**Google Sheet.**
1. In Google Cloud Console, create a project, enable the **Google Sheets API**, and create a **service account**. Under Keys, add a JSON key and save it in this folder as `google-service-account.json`.
2. Create a blank Google Sheet and share it (Editor) with the service account's email (it looks like `name@project.iam.gserviceaccount.com`).
3. Paste the Sheet's ID (the long string in its URL between `/d/` and `/edit`) into `google_sheet.sheet_id` in `config.yaml`.

## Running it

```bash
python -m leadfinder --dry-run --no-headless   # first time: watch it scrape, no AI cost
python -m leadfinder --limit 10 --no-sheet     # judge 10 ads to check quality
python -m leadfinder                           # full run
```

Edit `keywords` and `cities` in `config.yaml` to change what it searches. Every keyword is searched once per city.

**Daily schedule (Mac).** Run `crontab -e` and add:

```
0 6 * * * cd ~/ad-lead-finder && .venv/bin/python -m leadfinder >> output/cron.log 2>&1
```

## Cost

- Scraping: free (runs on your computer).
- Scoring with `claude-opus-5-5` at low effort: roughly 1-2 cents per ad (estimate), and only ads that pass the free filters are scored. Set `ai.model: claude-haiku-5-5` in `config.yaml` to cut that by about 40x once you trust the scores.

## Staying out of trouble

- **Never log in** to Facebook in this browser. The scraper only reads public Ad Library pages.
- Keep volume modest (a few hundred ads a day). It pauses 20-45 seconds between searches on purpose.
- If it reports a login wall or block, it stops; wait a few hours before running again.
- Meta's terms prohibit automated collection. Courts have sided with scrapers of public, logged-out data so far, but that's a risk you accept by running this.
- A phone number in an ad is not consent to text it. Call by hand.

## When it breaks

Meta changes the Ad Library from time to time. Run `python -m leadfinder --dry-run --no-headless -v` and watch. If the browser shows ads but the log says 0 found, the data format moved; `leadfinder/parse.py` is the only file that should need changes. `output/raw-ads.json` holds everything from the last run for debugging.

## Tests

```bash
pytest
```

The tests run offline against a synthetic fixture shaped like the Ad Library's responses.
