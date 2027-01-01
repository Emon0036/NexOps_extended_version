# NexOps AI 3.0 — API Reference (3.0 Additions)

All business endpoints live under `/api/v1/businesses/:businessId/...`, enforce `requireAuth → resolveBusinessMembership → requirePermission → Zod`, and require trusted `Origin` + CSRF token on mutations.

| Module                  | Method & Path                                                                                                     | Capability                                                  |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| **Products 3.0**        | `POST /products/variants/generate`                                                                                | `products.write`                                            |
|                         | `PATCH /products/bulk`                                                                                            | `products.write`                                            |
|                         | `POST /products/import-csv` / `GET /products/export-csv`                                                          | `products.write` / `products.read`                          |
|                         | `POST /products/:id/duplicate`                                                                                    | `products.write`                                            |
|                         | `GET/PUT /products/:id/bundle`                                                                                    | `products.read` / `products.write`                          |
|                         | `GET /products/:id/label`                                                                                         | `products.read`                                             |
|                         | `GET /products/restock-alerts`                                                                                    | `inventory.read`                                            |
|                         | `POST /storefronts/:slug/products/:productSlug/restock-alert`                                                     | `public`                                                    |
| **Orders & Invoices**   | `GET /orders/:id/invoice` / `GET /orders/:id/invoice.pdf?format=a4\|thermal`                                      | `orders.read`                                               |
|                         | `POST /orders/:id/invoice/email`                                                                                  | `orders.write`                                              |
| **Couriers**            | `GET /couriers/accounts` / `PUT /couriers/accounts`                                                               | `orders.read` / `settings.manage`                           |
|                         | `GET/POST /couriers/consignments` / `PATCH /couriers/consignments/:id`                                            | `orders.read` / `orders.write`                              |
| **CRM & Risk**          | `GET /customers/:id/profile`                                                                                      | `customers.read`                                            |
|                         | `GET/POST /crm/tags`, `PUT /customers/:id/tags`                                                                   | `customers.read` / `customers.write`                        |
|                         | `PUT /crm/segment-rules`                                                                                          | `settings.manage`                                           |
|                         | `GET/POST /orders/:id/risk-review`                                                                                | `orders.read` / `orders.write`                              |
| **AI Order Drafts**     | `POST/GET /conversations/:conversationId/order-draft`                                                             | `orders.write` / `orders.read`                              |
|                         | `PATCH /order-drafts/:id`, `POST /order-drafts/:id/confirm\|discard`                                              | `orders.write`                                              |
| **AI Copilot 3.0**      | `GET /ai/copilot/conversations`, `POST /ai/copilot/tool`                                                          | `orders.read` (+ per-tool caps)                             |
| **Automations**         | `GET/POST /automations`, `PATCH/DELETE /automations/:id`, `GET /automations/history`, `POST /automations/trigger` | `settings.manage`                                           |
| **Forecasting**         | `GET /inventory/forecast?days=45&limit=25`                                                                        | `inventory.read`                                            |
| **Suppliers & Finance** | `GET/POST /suppliers`, `POST /purchase-orders`, `POST /purchase-orders/:id/receive`                               | `inventory.read` / `inventory.adjust`                       |
|                         | `GET /finance/overview?from=YYYY-MM-DD&to=YYYY-MM-DD`                                                             | `finance.read`                                              |
| **Retention**           | `GET/PUT /loyalty/settings`, `POST /loyalty/adjust`                                                               | `storefront.read` / `storefront.manage` / `customers.write` |
|                         | `GET/POST /newsletter/campaigns`                                                                                  | `storefront.read` / `storefront.edit`                       |
| **Security & SaaS**     | `GET /auth/sessions`, `POST /auth/sessions/revoke-others`                                                         | `authenticated`                                             |
|                         | `GET/PUT /entitlements`                                                                                           | `business.read` / `settings.manage`                         |
