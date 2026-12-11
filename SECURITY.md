# Security

This is a private project. If you find a security problem (a way to see or change data you should not, to send texts or take payments without permission, or to see a secret), email **admin@wright-ai-solutions.com** and do not post it anywhere public. Include what you did and what you saw.

## In an emergency
Use **Settings > Pause everything** in the calling app (or the same button on the order site's /admin page). It stops every text, new order, payment page and scheduled job at once, with no redeploy. The README's "Emergency" section lists the other switches.

### Proving the switch works (do this once after each change to it, and write the result here)
The automated tests press the switch against a test database on every pull request. A live proof needs a person, because it stops the real business for a minute:
1. Pick a quiet minute. On Settings in the calling app, press **Pause everything**.
2. Check: the order form on the website says orders are paused; a pay link says the same; `/admin` on both apps shows the kill switch row as paused; "Run bot now" on the Bot page reports that it is paused.
3. Press the button again to resume, and check the order form takes an order again.
4. Add a line below with the date, who did it and what you saw.

Live tests on record:
- **December 11, 2026, about 2:33 to 2:37 AM Phoenix, by the owner (Thomas), on the live apps.** Pressed Pause everything on Settings in the calling app: the page showed "Paused." with the Resume everything button. On wrightaisolutions.org/order, a filled-in order was refused with "Orders are paused for a short while. Please try again later, or email us and we will help." and no payment page opened. Pressed Resume everything: the same order form then went through to the Stripe checkout page. Screenshots of the paused Settings page and the refused order are in the project thread. Not checked by hand in this test: the text bot and the flyer job (the automated tests cover them).

## Who can sign in, and how
- **The owner** signs in at `/owner` in the calling app with `APP_PASSWORD` (under `OWNER_NAME` when that is set). On a browser not seen before, a six-digit code is emailed to the owner's alert address (`BOT_ALERT_TO`) and must be typed; the browser is then remembered for 90 days. An owner sign-in lasts 12 hours and ends after 2 hours without use. `OWNER_SIGNIN_CODE=off` turns the code step off (only if that mailbox is ever unreachable; turn it back on afterwards). Without email set up there is no code step.
- **People** (salespeople, partners) sign in at `/login` with their own name and password. The app password does nothing there, and nothing in their cookie or their table of sessions can make anyone the owner.
- **The status pages** (`/admin` on both apps) and the **Orders** page of the order site each have their own sign-in.
- Wrong tries close a sign-in for 15 minutes: 5 from one address, or 20 at one account or door from anywhere. The owner gets one email each time that happens.

## How long things are kept, and what deleting reaches
- **Leads, orders, texts, emails:** until deleted on the lead or order, or by the Old records buttons (Settings), which the monthly reminder asks for.
- **Database backups:** 7 days (35 for the first of each month), as GitHub artifacts, encrypted with `BACKUP_PASSPHRASE`. Something deleted today is still inside those files until they expire; nothing removes it sooner except deleting the artifacts by hand.
- **Outside services keep their own copies** and deleting here does not reach them: Twilio (texts), Resend (emails), Stripe (payments and receipts), Vercel and GitHub (logs). To erase a person completely, also delete their messages in the Twilio and Resend dashboards. Stripe's payment records are kept as the law requires.
- **Sign-in tries and one-time tokens:** minutes to days, cleared by the apps themselves.

## Known gaps (what is not solved)
- **The flyer maker and the screenshot reader** read text and pictures from strangers and run on a machine whose job holds the database address. They are fenced by a block list of folders (`leadfinder/fence.py`), a filtered environment and no shell. A block list allows whatever it does not name, and the flyer maker can fetch web pages. Running them where no secret exists at all is the real fix and is not built.
- **The order site's content policy** allows inline scripts, because its public pages are static files. The calling app's pages use a per-request nonce.
- **While the repository is public**, each night's encrypted backup and the job logs can be downloaded by anyone signed in to GitHub.
- **One database login** is shared by everything until the limited logins below are set up.

## If customer or lead information may have been seen by someone it should not (breach plan)
Not legal advice: this is the order of work, and step 4 is where a lawyer comes in.
1. **Who decides.** The owner (Thomas Wright) decides whether there was a breach and what to tell people. Anyone who notices something tells him the same day, by phone.
2. **Contain it, the same hour.** Press **Pause everything**. Change the leaked secret (next section). Press **Sign out everywhere** on Settings. If a backup file could have been taken, change `BACKUP_PASSPHRASE` and delete the old backup files from the repository's Actions artifacts.
3. **Work out what was exposed.** Write down when it started, when it was stopped, and which information was reachable. Where to look:
   - Vercel: the request logs of both projects (lead-calls and ad-flyer-site).
   - Neon: the database's monitoring and query history; the tables that hold personal information are `leads`, `orders`, `order_files`, `texts`, `emails`, `people`.
   - GitHub: the repository's Actions runs and artifact list, and the account's security log.
   - Twilio, Resend and Stripe: each console's message, email and event logs.
   - The calling app: `/admin` status page, a lead's History, and Settings > what partners did.
4. **Who must be told, and by when.** Arizona law (A.R.S. 18-552) asks a business to tell the people affected within **45 days** of deciding there was a breach of unencrypted personal information, and, when more than 1,000 people are affected, also the Arizona Attorney General, the Arizona Department of Homeland Security and the three credit bureaus. Other states have their own rules for their residents. "Personal information" in that law is narrow (a name together with things like a Social Security, driver licence or financial account number, or a sign-in name with its password), so talk to a lawyer before deciding that no notice is needed, and tell Stripe, Twilio or Resend if their account was involved.
5. **How to tell people.** By email or letter, from the contact details in the calling app (leads and customers) and the Payouts page (salespeople). Say roughly when it happened, what kind of information was involved, what you did about it, and how to reach you (admin@wright-ai-solutions.com). Arizona's notice must also give the credit bureaus' and the FTC's contact details.
6. **Afterwards.** Keep a dated note of what happened, what was decided and who was told, and fix the cause before turning Pause everything off.

## Rotating a leaked secret
Replace it where it lives, then redeploy or rerun: the Vercel environment variables (both projects), and the GitHub repository secrets (Settings > Secrets and variables > Actions). The database password is changed in Neon, then in both places.

## Separate database logins
By default every part of the project uses one owner login (`DATABASE_URL`). The safer setup uses three limited logins, created once in the Neon SQL editor (`create role app_web login;` and the same for `app_jobs` and `app_backup`, then set each password in Neon):
- `app_web`: the two websites (Vercel `DATABASE_URL`). Reads and writes rows, cannot create or drop tables.
- `app_jobs`: GitHub jobs (repository secret `DATABASE_URL`). Same, but cannot read sign-in sessions or password hashes.
- `app_backup`: the nightly backup (repository secret `BACKUP_DATABASE_URL`). Read only.
Tables and permissions are applied by the "Apply database schema" workflow, which uses the owner login stored only in the repository secret `MIGRATE_DATABASE_URL` (`scripts/migrate.mjs`). Runtime code skips schema creation when its login cannot create tables.
