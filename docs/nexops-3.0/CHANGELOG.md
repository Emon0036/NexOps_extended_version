# NexOps AI 3.0 — Changelog

## v3.0.0 (2027-01-01)

Built incrementally on top of commit `85548aa` (preserving all prior Claude Code work including manual mobile wallet payments, Resend transactional email, and product archive/restore).

### Added

- **Phase 01**: Stabilized frontend checkout test timeout (`testTimeout: 15000` in `frontend/vite.config.js`), verified all manual wallet payment & Resend email flows.
- **Phase 02 (`0037`)**: Variant Matrix Generator (`Size × Color`, `Volume × Type`), product duplication, bulk edit, formula-safe CSV import/export, product bundles with derived component stock (`product_bundle_items`), printable Code 128B barcode/QR labels, and storefront back-in-stock alerts (`back_in_stock_alerts`).
- **Phase 03 (`0038`)**: `packed` order fulfillment status, zero-dependency downloadable A4 & 80mm thermal PDF invoices (`backend/src/shared/pdf.js`), invoice numbering, invoice email audit trail, and exchange request schema support.
- **Phase 04 (`0039`)**: Modular Bangladesh courier integration (`Pathao`, `Steadfast`, `RedX`, `Manual`, `Simulation`), encrypted per-business credentials (AES-256-GCM), delivery charge estimation, duplicate-consignment prevention, and COD settlement tracking.
- **Phase 05 (`0040`)**: Customer 360 profile, configurable transparent segmentation (`new`, `returning`, `vip`, `high_value`, `frequent`, `inactive`, `needs_follow_up`), customer tags, and explainable human-in-the-loop order risk reviews.
- **Phase 06 (`0041`) [Flagship]**: AI-Assisted Messenger Order Creation — English/Bangla/Banglish purchase-intent & structured draft extractor grounded strictly in authorized catalog products, editable `OrderDraftPanel`, and explicit staff confirmation through `orderPlacement.js` with idempotent `requestKey`.
- **Phase 07 (`0042`) [Flagship]**: AI Business Copilot 3.0 — 10 modular permission-checked analytics tools (`getSalesSummary`, `getProfitSummary`, `getTopProducts`, `getLowStockProducts`, `getOrderStatistics`, `getCustomerRetention`, `getExpenseBreakdown`, `getPaymentSummary`, `getBusinessComparison`, `getInventoryForecast`) with persistent conversation history.
- **Phase 08**: Customer sales intent classifier (`salesIntent.js`) and prompt-injection guard with automatic human handoff on complaints and payment disputes.
- **Phase 09 (`0043`)**: No-Code Automation Center (`Management → Automations`) with `WHEN → IF → THEN` rule engine, 8 starter templates, dry-run mode, cooldowns, daily limits, idempotent `event_key` deduplication, execution history, and internal tasks.
- **Phase 10 (`0044`)**: Supplier directory, Purchase Orders, atomic stock receiving (updating `products.stock_qty` & `inventory_movements`), supplier payments, inventory valuation, and documented P&L financial overview.
- **Phase 11**: Machine Learning Demand Forecasting (`MA`, `WMA`, `Exponential Smoothing`, `Weekly Seasonal`) with chronological walk-forward MAE/WAPE/Bias evaluation, data sufficiency indicators, reorder points, and stockout date estimates.
- **Phase 12 (`0045`)**: Loyalty program settings & transactional point ledger (`earn`, `redeem`, `refund_adjust`), abandoned cart reminder tracking, and newsletter campaign drafts.
- **Phase 13 & 15 (`0046`)**: RFC 6238 TOTP 2FA & SHA-256 backup code engine, active staff session viewer & revoke-all-other-sessions endpoint, and feature-flagged SaaS subscription entitlements (`free`, `starter`, `professional`, `business`; enforcement disabled by default).
