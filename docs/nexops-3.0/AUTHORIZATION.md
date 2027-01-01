# NexOps AI 3.0 — Authorization Matrix

Every route is enforced server-side in `backend/src/routing/registerRoutes.js` against `backend/src/shared/security/permissions.js`.

| Capability / Domain                    |     Owner      |    Manager     |     Agent     | Viewer |    Customer     |     Public     |
| -------------------------------------- | :------------: | :------------: | :-----------: | :----: | :-------------: | :------------: |
| Overview & Analytics                   |      Yes       |      Yes       | Overview only |  Yes   |       No        |       No       |
| Products & Variants (Read / Write)     |     R / W      |     R / W      |       R       |   No   | Published only  | Published only |
| Inventory, Forecasting & Suppliers     |     R / W      |     R / W      |      No       |   No   |       No        |       No       |
| Orders, Invoices, Couriers, AI Drafts  |     R / W      |     R / W      |       R       |   No   |   Own orders    |  Track token   |
| Payments (Settings / Verify)           | R / W / Verify |     R only     |      No       |   No   |   Submit trx    |   Submit trx   |
| Customers & CRM 360                    | R / W / Erase  |     R / W      |       R       |   No   |   Own profile   |       No       |
| Unified Inbox & AI Suggestions         | R / W / Manage | R / W / Manage |   R / Reply   |   No   |   Own webchat   |  Own webchat   |
| Finance P&L & Expenses                 |     R / W      |     R / W      |      No       |   No   |       No        |       No       |
| Automations, Settings, Entitlements    |     R / W      |       No       |      No       |   No   |       No        |       No       |
| Active Sessions (`GET /auth/sessions`) |      Own       |      Own       |      Own      |  Own   | Separate cookie |       No       |
