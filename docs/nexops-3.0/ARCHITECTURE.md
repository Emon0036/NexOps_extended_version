# NexOps AI 3.0 — System Architecture

## Overview

NexOps AI is a multi-tenant commerce and business management SaaS built as a **modular monolith** in an npm-workspaces ESM repository (`NexOps_AI/`):

- **Backend**: Node.js (`>=24`), Express 5, raw parameterized `mysql2/promise` (MySQL 8.0 / 8.4), Zod 4, `jose` (JWT), `bcrypt`, `helmet`, `express-rate-limit`, `pino`, `socket.io`.
- **Frontend**: React 19, React Router 8 (lazy route-split data router), Tailwind CSS 4, Vite 8, `lucide-react`, `recharts`, `socket.io-client`, self-hosted `@fontsource` fonts (Fraunces, Plus Jakarta Sans, Caveat, Hind Siliguri).
- **Deployment**: Single-instance Render web service (`render.yaml`, `WEB_DIST_DIR`) + Aiven MySQL 8.4 with TLS (`DB_CA_CERT`) and `MEDIA_STORAGE_DRIVER=database`.

## Request Pipeline (`backend/src/app.js`)

```mermaid
flowchart LR
  Req[HTTP Request] --> Ctx[requestContext + clientIp]
  Ctx --> Sec[helmet + single-origin CORS + rateLimit]
  Sec --> Parse[cookieParser + raw webhook parsers + JSON 100kb]
  Parse --> Csrf[requireTrustedOrigin + requireCsrfToken]
  Csrf --> Reg[registerRoutes /api/v1]
  Reg --> Auth[requireAuth / requireCustomer]
  Auth --> Member[resolveBusinessMembership + requirePermission]
  Member --> Val[Zod validate]
  Val --> Handler[Module Handler -> Service -> Repository -> MySQL]
```

## Backend Modules (`backend/src/modules/`)

| Module                               | Responsibility                                                                                                                                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth`                               | Staff registration/login, JWT access + rotating refresh sessions, password reset, email verification                                                                                              |
| `businesses`                         | Multi-tenant workspaces, memberships, roles, invitations                                                                                                                                          |
| `operations`                         | Products, inventory stock ledger, customers, single transactional `placeOrder`, order lifecycle, returns, part refunds, customer cancel/return requests, expenses, analytics, notification worker |
| `payments`                           | Configurable Bangladesh mobile wallets (bKash, Nagad, Rocket, upay, etc.), demo mode, owner payment review/verify/reject/resubmit                                                                 |
| `email`                              | Centralized transactional email builder, EN/BN templates, store email settings, Resend + outbox + memory transports                                                                               |
| `records`                            | Owner/manager tabular records (accounts, cancellations, sold products, defects) and `.xlsx` export                                                                                                |
| `storefront`                         | Public store DTOs, shared-store multi-business SKU grants & Page links, immutable theme revisions & visual editor, COD & wallet checkout, order tracking                                          |
| `storeAccounts`                      | Store-scoped shopper accounts (`nexops_shopper` cookie), addresses, persistent cart & wishlist                                                                                                    |
| `promotions`                         | Exact-money (`BigInt` cents) coupon & automatic offer engine, atomic redemptions                                                                                                                  |
| `storeContent`                       | Verified product reviews, product Q&A, About/FAQ/Journal pages, contact form + email replies, double opt-in newsletter                                                                            |
| `webchat`                            | Public storefront AI chat widget, staff handoff/inbox, retention                                                                                                                                  |
| `messenger`, `metaOAuth`, `webhooks` | Facebook Messenger unified inbox, Meta OAuth, encrypted Page tokens, immediate webhook processing, auto/manual scan worker, unknown-delivery review                                               |
| `ai`                                 | Groq provider, Messenger reply suggestions & auto-pilot, inventory assistant, deterministic SQL-backed Business Copilot, atomic daily quota (`ai_quota_days`), PII redaction                      |
| `external`                           | Signed custom store & WooCommerce webhook ingestion, variant/shared-stock mapping worker                                                                                                          |
| `media`                              | Byte-sniffed JPEG/PNG/WebP uploads with EXIF stripping, `local` disk or `database` (`media_blobs`) storage                                                                                        |
| `audit`, `health`                    | Activity log and `/health` + `/health/ready` probes                                                                                                                                               |

## Background Workers (`backend/src/server.js`)

1. **Meta Webhook Worker** — processes queued Meta Messenger events + emits Socket.IO updates.
2. **Messenger Auto-Scan Worker** — polls connected Pages in `auto` mode and triggers AI auto-pilot when enabled.
3. **External Store Import Worker** — ingests normalized external/WooCommerce orders through `orderPlacement.js`.
4. **Order & Transactional Email Worker** — drains `order_notifications` queue with priority ordering and retries.
5. **Web Chat & Data Retention Worker** — hourly cleanup of expired chats, sessions, tokens, webhook payloads, and old notifications.

## NexOps 3.0 Planned Modular Extensions

All 3.0 features extend the existing modular monolith cleanly:

- **Product & Inventory 3.0** (`operations`, `storefront`): variant generator/matrix, bundles/combos (derived availability), CSV import/export, barcode/QR labels, back-in-stock alerts.
- **Order Management 3.0** (`operations`, `invoices`): `packed` fulfillment state, downloadable PDF invoices (A4 + thermal) & email invoice, exchange requests.
- **Courier Integrations** (`couriers`): modular provider registry (Pathao, Steadfast, RedX, Manual, Simulation adapter), consignment lifecycle, COD settlement tracking.
- **CRM 3.0** (`crm` / `operations`): customer 360 profile, configurable segments, explainable human-in-the-loop order risk review.
- **AI Messenger Order Drafts** (`ai`, `messenger`): structured purchase-intent extraction → validated editable draft → staff approval → `placeOrder`.
- **AI Business Copilot 3.0** (`ai`): modular server-side analytics tools (`getSalesSummary`, `getProfitSummary`, `getTopProducts`, `getLowStockProducts`, `getOrderStatistics`, `getCustomerRetention`, `getExpenseBreakdown`, `getPaymentSummary`, `getBusinessComparison`, `getInventoryForecast`), conversation history, charts.
- **No-Code Automation Center** (`automations`): `WHEN → IF → THEN` rule engine with cooldowns, idempotency, dry-run, and execution log.
- **Advanced Finance & Suppliers** (`finance`, `suppliers`): supplier directory, purchase orders, stock receiving, purchase returns, full P&L breakdown.
- **ML Demand Forecasting** (`forecasting`): chronological moving average, weighted MA, exponential smoothing, MAE/WAPE/bias evaluation.
- **Retention & Security & SaaS** (`loyalty`, `auth` 2FA/sessions, `entitlements` feature-flagged).
