# NexOps AI 3.0 — Security Architecture & Controls

## Core Security Invariants (Preserved & Extended)

1. **Deny-by-Default Routing** (`backend/src/routing/registerRoutes.js`):
   - Every `/api/v1` route must declare `access`: `'public'` (must be in `PUBLIC_ROUTES`), `'authenticated'`, `'business'` (must start with `/businesses/:businessId` and declare a valid capability from `permissions.js`), or `'customer'` (must start with `/storefronts/:slug/account/`).
2. **Strict Tenant Isolation**:
   - Business IDs always come from validated membership (`resolveBusinessMembership`), never trusted from request body alone.
   - Cross-tenant object lookups return `404` (never `403` leaking existence).
3. **CSRF & Origin Enforcement**:
   - `requireTrustedOrigin` + signed double-submit `requireCsrfToken` enforced on all non-GET `/api` requests (only exact signed machine-to-machine webhook endpoints are exempt).
4. **Authentication & Sessions**:
   - Staff: HttpOnly, SameSite=Lax JWT access + rotating refresh cookies (`__Host-`/`__Secure-` over HTTPS), bcrypt cost `>= 12`.
   - Shoppers: Separate `nexops_shopper` opaque session cookie scoped to `Path=/api/v1/storefronts/<slug>`, SHA-256 hashed in `customer_sessions`.
5. **Payment Safety**:
   - Manual mobile wallets (`bKash`, `Nagad`, `Rocket`, `upay`, etc.) never collect PINs/OTPs (strict Zod schemas reject unknown keys).
   - Customer transaction ID submission only creates `under_review`; only owners (`payments.verify`) can mark `verified`/`paid`.
   - Demo payments (`is_demo = TRUE`) are visibly labeled and excluded from revenue/profit reports.
6. **AI Safety**:
   - Prompt injection defense: customer text treated as untrusted, PII redacted (`redact.js`), allowlisted tool execution only, no arbitrary SQL generation.
   - AI never independently creates orders, verifies payments, issues refunds, modifies stock, or accesses another tenant/customer's data.
   - Atomic daily quota (`ai_quota_days`) prevents race-condition budget overruns.
7. **Secret & Log Hygiene**:
   - Pino redacts passwords, tokens, cookies, API keys, and auth headers.
   - Channel tokens and external store credentials encrypted with AES-256-GCM.
   - `.env.example` contains placeholders only.

## Planned Phase 13 Security Additions

- Optional TOTP Two-Factor Authentication (authenticator app + hashed single-use backup codes).
- Active staff session viewer + revoke individual session + "Log out from all devices".
- Login notification emails for new sessions.
- Complete 6-role authorization matrix (`owner`, `manager`, `agent`, `viewer`, `customer`, `public`) verified by automated regression tests.
