# Render Configuration for Gmail API

In your Render Web Service → **Environment**, set or update the following variables (do **not** commit real values into `render.yaml` or Git):

| Key                   | Value                                          |
| --------------------- | ---------------------------------------------- |
| `MAIL_TRANSPORT`      | `gmail`                                        |
| `MAIL_FROM`           | `emonk42065@gmail.com`                         |
| `MAIL_FROM_NAME`      | `NexOps AI`                                    |
| `GMAIL_CLIENT_ID`     | _(paste your Google OAuth Client ID)_          |
| `GMAIL_CLIENT_SECRET` | _(paste your Google OAuth Client Secret)_      |
| `GMAIL_REFRESH_TOKEN` | _(paste your Google OAuth Refresh Token)_      |
| `APP_ORIGIN`          | `https://nexops-extended-version.onrender.com` |

## After Saving in Render

1. Render automatically restarts the service with the new environment variables.
2. Open **Logs** in Render to verify `backend listening` with zero config errors.
3. Open **Storefront → Email notifications** in your dashboard:
   - Status should display **Connected** (`Emails are accepted through Gmail (emonk42065@gmail.com)`).
4. Click **Send a test to my email** to confirm end-to-end Gmail API connectivity.

## Note on Render Free Plan Sleep

On Render's free plan, the service sleeps after ~15 minutes of inactivity. Pending queued emails automatically resume as soon as the next request wakes the service.
