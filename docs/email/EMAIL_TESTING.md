# Email Testing Guide

## Automated Tests (Zero Live Emails Sent)

- `backend/tests/gmail.test.js`: Gmail env validation, MIME/Bangla/PDF Base64URL encoding, OAuth token caching & auto-refresh, 401 single retry, `invalid_grant` 7-day expiry (`GMAIL_REAUTH_REQUIRED`), 429 rate limits, timeouts, header injection protection.
- `backend/tests/mailer.test.js`: local outbox, header validation, EN/BN templates.
- `backend/tests/db/email.test.js`: End-to-end transactional outbox, guest & signed-in orders, payment verification/rejection, staff recovery, contact form, retries, cross-tenant isolation.
- `frontend/src/features/storefront/EmailPanel.test.jsx`: Email notification settings dashboard.

## Local Development Testing

Keep `MAIL_TRANSPORT=outbox` in `backend/.env` during daily development. Every email is saved as an `.eml` file in `backend/storage/mail-outbox/`.

## Check the Gmail Connection

`npm run mail:check -w backend` checks the credentials, the scope, how long the refresh token lasts and whether the Gmail API is turned on. It sends no email.

## Live Acceptance Checklist (Run Only With Explicit Authorization)

1. Set `MAIL_TRANSPORT=gmail`, `MAIL_FROM`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` on Render.
2. Open Storefront → **Email notifications** → verify status shows **Connected** (`Gmail`).
3. Click **Send a test to my email** and confirm receipt.
4. Open `/store/:slug` in a private browser window, register a customer account with a second valid email (e.g. `emon.rahman.contact@gmail.com`), and verify the email link.
5. Place an order → confirm customer gets **Order received** (with payment details & delivery ETA) and owner gets **New order**.
6. Confirm the order in Dashboard → confirm customer gets **Order confirmed** with attached **PDF invoice** and tracking link.
7. Test Forgot Password, Contact Us enquiry (owner receives with `Reply-To: customer`), and Newsletter double opt-in.
