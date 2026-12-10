# Security

This is a private project. If you find a security problem (a way to see or change data you should not, to send texts or take payments without permission, or to see a secret), email **admin@wright-ai-solutions.com** and do not post it anywhere public. Include what you did and what you saw.

## In an emergency
Use **Settings > Pause everything** in the calling app (or the same button on the order site's /admin page). It stops every text, new order, payment page and scheduled job at once, with no redeploy. The README's "Emergency" section lists the other switches.

## Rotating a leaked secret
Replace it where it lives, then redeploy or rerun: the Vercel environment variables (both projects), and the GitHub repository secrets (Settings > Secrets and variables > Actions). The database password is changed in Neon, then in both places.

## Separate database logins
By default every part of the project uses one owner login (`DATABASE_URL`). The safer setup uses three limited logins, created once in the Neon SQL editor (`create role app_web login;` and the same for `app_jobs` and `app_backup`, then set each password in Neon):
- `app_web`: the two websites (Vercel `DATABASE_URL`). Reads and writes rows, cannot create or drop tables.
- `app_jobs`: GitHub jobs (repository secret `DATABASE_URL`). Same, but cannot read sign-in sessions or password hashes.
- `app_backup`: the nightly backup (repository secret `BACKUP_DATABASE_URL`). Read only.
Tables and permissions are applied by the "Apply database schema" workflow, which uses the owner login stored only in the repository secret `MIGRATE_DATABASE_URL` (`scripts/migrate.mjs`). Runtime code skips schema creation when its login cannot create tables.
