# NexOps AI 3.0 — Summit & Presentation Demo Guide

Use realistic synthetic demo data (`npm run demo:seed -w backend` or fresh local accounts). Never send real emails or book live couriers during demos.

## 8-Step Live Demo Flow

1. **Multi-Tenant Workspace & NOVARA Storefront**: Open `/app/:id/overview` and `/store/:slug` in light & dark modes.
2. **Variant Matrix & Printable Barcode Labels**: In Products → **Variants**, generate `Cotton Crew T-Shirt` (Size S/M/L/XL × Color Black/White), then click **Label** to preview the Code 128B barcode and storefront link.
3. **Manual Wallet Payment & Owner Verification**: Place a Demo bKash checkout order on `/store/:slug`, then verify it as Owner in Orders (demo orders stay excluded from revenue reports).
4. **Packed Lifecycle & Downloadable PDF Invoice**: Transition order `pending → confirmed → packed`, then download the A4 and 80mm Thermal PDF invoices.
5. **Bangladesh Courier Simulation**: Configure Pathao in **Simulation** mode, book a consignment (`SIM-PAT-...`), and show duplicate consignment prevention.
6. **Flagship — AI-Assisted Messenger Order Draft**: Extract a structured draft from a Messenger conversation ("two black T-shirts in XL, Rahim, 017..., Mirpur 10, COD"), inspect missing-field alerts, and click **Confirm order** to create the real order and decrement stock once.
7. **Flagship — AI Business Copilot & ML Demand Forecast**: Run `getSalesSummary`, `getBusinessComparison`, and `getInventoryForecast` (showing chronological MAE/WAPE evaluation and reorder points).
8. **No-Code Automation Center**: Open Management → **Automations**, install the _Low stock notification_ template, trigger a test event, and inspect execution history & duplicate-event protection.

## Verification Status Distinction

- **Implemented & Locally Tested**: All 17 phases (unit, MySQL 8 integration, lint, production build).
- **Simulated Locally**: Courier live APIs (Simulation + Manual adapters), Email delivery (local `outbox` / `memory`), Meta webhooks & AI stubs in automated tests.
- **Pending External Credentials for Live Production**: Resend API key + verified domain, Groq API key, Meta App Review (`pages_messaging`), live Pathao/Steadfast/RedX merchant accounts.
