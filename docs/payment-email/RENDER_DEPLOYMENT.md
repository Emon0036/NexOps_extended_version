# Put payments and email online

The normal steps are in [DEPLOY.md](../DEPLOY.md). This page has only what is new.

1. Save a backup: `npm run cloud:backup`.
2. Push to `main`. Render builds, runs migration 0036 on the Aiven database, then starts the new
   version. If the migration fails, the old version keeps running.
3. Email stays off. Payments work at once: open **Storefront › Payments** and turn on a wallet.
4. To turn on email, add these in **Render › Environment** ([how to get them](../email/GMAIL_SETUP.md)):

   | Key                   | Value                           | Secret  |
   | --------------------- | ------------------------------- | ------- |
   | `MAIL_TRANSPORT`      | `gmail`                         | No      |
   | `GMAIL_CLIENT_ID`     | from Google Cloud               | No      |
   | `GMAIL_CLIENT_SECRET` | from Google Cloud               | **Yes** |
   | `GMAIL_REFRESH_TOKEN` | from OAuth Playground           | **Yes** |
   | `MAIL_FROM`           | the Gmail address you connected | No      |
   | `MAIL_FROM_NAME`      | `NexOps AI`                     | No      |
   | `SUPPORT_EMAIL`       | your help address (optional)    | No      |

   `APP_ORIGIN` must be the public `https://` address, because every link in an email starts with it.
   Left empty, it is the `onrender.com` address.

**Worker.** There is no separate service. The email worker runs inside the web service, so run exactly
one instance. Render's free plan sleeps after about 15 minutes without visitors. Email then waits
until the next visit. Use a paid plan for real customers.

**Health.** `GET /api/v1/health` is unchanged and does not depend on the email provider.
