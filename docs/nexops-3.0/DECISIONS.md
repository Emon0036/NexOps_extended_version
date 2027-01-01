# NexOps AI 3.0 — Architecture & Engineering Decisions

## D-01 · Preserve Existing Stack & Modular Monolith

- **Decision**: Continue on Node 24+ / Express 5 / MySQL 8 / React 19 / Vite 8 / Tailwind 4 modular monolith.
- **Rationale**: Existing codebase has 36 clean migrations, 19 well-structured modules, and 600+ passing tests. No microservices, Redis, or separate Python services are justified.

## D-02 · Preserve Resend as Transactional Email Provider (superseded)

- **Superseded on 2 January 2027**: the owner replaced Resend with the Gmail API, which needs no custom domain. The Resend code, settings and setup guide were removed. See `docs/email/GMAIL_SETUP.md`.
- **Decision**: Keep the existing Resend integration (`backend/src/shared/mail/resend.js`) instead of replacing it with Brevo.
- **Rationale**: `docs/payment-email/PROGRESS.md` records that the owner explicitly chose Resend over Brevo, and Claude Code already completed full Resend + outbox + memory transports with 38 mailer tests and full EN/BN templates.

## D-03 · Preserve Existing Manual Mobile Wallet Payments

- **Decision**: Reuse `backend/src/modules/payments/` (supports bKash, Nagad, Rocket, upay, mCash, OK Wallet, tap, MYCash, RupaliCash, SureCash, custom wallets, COD, and Demo mode) rather than duplicating it.
- **Rationale**: Commit `acf1913` already implemented migration `0036`, strict schema validation (no PIN/OTP), atomic verification/rejection/resubmission, and frontend checkout/review UIs.

## D-04 · Pure-JS PDF Invoice Generation (Zero Native Binary Dependencies)

- **Decision**: Build clean PDF invoice generation (A4 + thermal receipt) using a lightweight, well-tested JS PDF library or minimal compliant PDF builder that supports Unicode/Bangla or HTML-to-print + downloadable PDF without requiring headless Chrome in production.
- **Rationale**: Render free/starter Node containers have limited memory and no Chromium binary; pure-JS PDF generation + print-ready A4/thermal templates ensure reliable downloads everywhere.

## D-05 · Deterministic Analytics & Forecasting in Node.js + MySQL

- **Decision**: Implement AI Business Copilot analytics tools and Phase 11 ML Demand Forecasting (moving average, weighted MA, exponential smoothing, seasonal baseline, MAE/WAPE/bias backtesting) directly in deterministic JS + parameterized SQL.
- **Rationale**: Zero external ML service overhead, exact decimal/BigInt financial accuracy, strict tenant isolation, and zero risk of AI-fabricated numbers.

## D-06 · Feature-Flagged SaaS Entitlements (Disabled by Default)

- **Decision**: Implement Phase 15 plans (`free`, `starter`, `professional`, `business`) and usage tracking behind `ENFORCE_SUBSCRIPTION_LIMITS=false` by default.
- **Rationale**: Preserves unrestricted access for all existing users while establishing a clean commercial foundation.
