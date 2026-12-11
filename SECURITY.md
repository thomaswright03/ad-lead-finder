# Security

This is a private project. If you find a security problem (a way to see or change data you should not, to send texts or take payments without permission, or to see a secret), email **admin@wright-ai-solutions.com** and do not post it anywhere public. Include what you did and what you saw.

## In an emergency
Use **Settings > Pause everything** in the calling app (or the same button on the order site's /admin page). It stops every text, new order, payment page and scheduled job at once, with no redeploy. The README's "Emergency" section lists the other switches.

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
