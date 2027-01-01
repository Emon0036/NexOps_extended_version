# Gmail API OAuth 2.0 Setup Guide

NexOps AI sends transactional emails over HTTPS using the official Gmail REST API (`users/me/messages/send`) and OAuth 2.0 refresh tokens. No Gmail password, SMTP port, or App Password is used.

## Scope Used

- `https://www.googleapis.com/auth/gmail.send` (send-only; NexOps never reads your inbox).

## Required Environment Variables

| Variable              | Description                                                                 |
| --------------------- | --------------------------------------------------------------------------- |
| `MAIL_TRANSPORT`      | Set to `gmail`                                                              |
| `MAIL_FROM`           | Your authorized Gmail sender address (e.g. `emonk42065@gmail.com`)          |
| `MAIL_FROM_NAME`      | Display name (e.g. `NexOps AI`)                                             |
| `GMAIL_CLIENT_ID`     | Google Cloud OAuth 2.0 Client ID                                            |
| `GMAIL_CLIENT_SECRET` | Google Cloud OAuth 2.0 Client Secret                                        |
| `GMAIL_REFRESH_TOKEN` | OAuth 2.0 Refresh Token authorized with `gmail.send`                        |
| `APP_ORIGIN`          | Public HTTPS site URL (e.g. `https://nexops-extended-version.onrender.com`) |

Never commit credentials to Git or paste them into chat. Set them only in local `backend/.env` (git-ignored) and in Render's **Environment** tab.

## 7-Day Testing Mode Refresh Token Limitation

While your Google Cloud OAuth Consent Screen is in **Testing** status, Google automatically expires refresh tokens after **7 days** (`invalid_grant`).

- NexOps **cannot** automatically renew an expired refresh token without reauthorization.
- When this happens:
  1. NexOps marks Gmail as **Authorization required** (`GMAIL_REAUTH_REQUIRED`) and stops retrying dead credentials.
  2. Pending/failed emails remain preserved in **Storefront → Email notifications**.
  3. Generate a fresh refresh token via OAuth Playground (using your own Client ID & Secret + scope `https://www.googleapis.com/auth/gmail.send`).
  4. Update `GMAIL_REFRESH_TOKEN` in Render (or `backend/.env`), restart the service, and click **Retry** on any failed emails.
- To remove the 7-day expiry permanently, publish the Google OAuth app (Google Auth Platform → **Audience** → **Publish app**), then make a new refresh token. A token made while the app was in Testing still expires.
