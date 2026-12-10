# Security

This is a private project. If you find a security problem (a way to see or change data you should not, to send texts or take payments without permission, or to see a secret), email **admin@wright-ai-solutions.com** and do not post it anywhere public. Include what you did and what you saw.

## In an emergency
Use **Settings > Pause everything** in the calling app (or the same button on the order site's /admin page). It stops every text, new order, payment page and scheduled job at once, with no redeploy. The README's "Emergency" section lists the other switches.

## Rotating a leaked secret
Replace it where it lives, then redeploy or rerun: the Vercel environment variables (both projects), and the GitHub repository secrets (Settings > Secrets and variables > Actions). The database password is changed in Neon, then in both places.
