# NexOps AI 3.0 — External Credentials & Integration Guide

No secret values are stored or printed in this document. Local development and automated tests run safely with local outbox/memory transports and simulation adapters when live credentials are absent.

## 1. Transactional Email (Resend)

- **Status**: Implemented (owner chose Resend over Brevo; see `docs/payment-email/RESEND_SETUP.md`).
- **Why needed**: Live delivery of verification emails, password resets, order confirmations, payment alerts, contact replies, and newsletter confirmations.
- **Official Link**: https://resend.com/api-keys
- **Free Tier**: 3,000 emails/month (100/day).
- **Env Vars**: `MAIL_TRANSPORT=resend`, `RESEND_API_KEY`, `MAIL_FROM`, `MAIL_FROM_NAME`, `SUPPORT_EMAIL`.
- **Local / Test**: Uses `MAIL_TRANSPORT=outbox` (writes `.eml` files to `backend/storage/mail-outbox`) or `memory` in tests.
- **Render**: Add `MAIL_TRANSPORT=resend`, `RESEND_API_KEY`, and verified `MAIL_FROM` in Render Environment settings.
- **Verification**: Use Storefront → Email notifications → Send test email.

## 2. Cloud AI Provider (Groq)

- **Status**: Implemented & reused across Messenger AI, Web Chat, AI Order Drafts, and AI Business Copilot.
- **Official Link**: https://console.groq.com/keys
- **Free Tier**: Available with rate-limited developer tier.
- **Env Vars**: `AI_PROVIDER=groq`, `AI_MODEL`, `GROQ_API_KEY`.
- **Verification**: `npm run ai:models -w backend` and `npm run ai:smoke -w backend`.

## 3. Meta / Facebook Messenger

- **Status**: Implemented (OAuth, webhooks, auto/manual scan). Live public access requires Meta App Review & `pages_messaging` Advanced Access.
- **Official Link**: https://developers.facebook.com/apps/
- **Env Vars**: `META_APP_ID`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, `META_OAUTH_REDIRECT_URI`, `CHANNEL_TOKEN_ENCRYPTION_KEY` (or `TOKEN_ENCRYPTION_KEY`).

## 4. Bangladesh Courier Providers (Phase 04)

All three providers will be implemented behind a modular adapter with a **Manual** mode and a clearly labeled **Simulation** adapter for local dev & automated tests:

- **Pathao Courier**: Merchant Portal → Developers API (`client_id`, `client_secret`, `username`, `password`, `store_id`). Official docs: https://merchant.pathao.com/
- **Steadfast Courier**: Merchant Dashboard → API Key (`api_key`, `secret_key`). Official docs: https://portal.steadfast.com.bd/
- **RedX**: Merchant Portal → API Access Token (`api_token`). Official docs: https://redx.com.bd/
- **Storage**: Per-business credentials encrypted at rest using existing AES-256-GCM (`COMMERCE_ENCRYPTION_KEY`). Never stored in plain text or global env vars.
