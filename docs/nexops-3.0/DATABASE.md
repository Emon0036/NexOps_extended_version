# NexOps AI 3.0 — Database Architecture

## Engine & Rules

- **Engine**: MySQL 8.0 (local dev) / MySQL 8.4 (CI & Aiven Cloud). **Preserved** — no engine migration.
- **Migrations**: Forward-only SQL files in `database/migrations/` tracked by SHA-256 checksums in `schema_migrations` (`backend/src/db/migrator.js`). Never edit applied migrations.
- **Baseline Head**: `0036_payments_and_email.sql` (36 migrations). Next free migration: **`0037`**.
- **Tenant Isolation**: Every business-scoped table carries `business_id` with composite foreign keys `(business_id, id)` where applicable. All queries use bound parameters (`?`).
- **Money & Stock**: Money stored as `DECIMAL(12,2)` (calculated in `BigInt` minor units in services). Stock decremented atomically under `SELECT ... FOR UPDATE` in ascending `(business_id, id)` order inside `orderPlacement.js`.

## Baseline Schema Summary (0001–0036)

| Migrations                           | Domain                        | Key Tables                                                                                                                                                                                                                                                                                   |
| ------------------------------------ | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0001`–`0006`                        | Identity & Tenancy            | `users`, `sessions`, `businesses`, `business_members`, `business_invitations`, `audit_logs`                                                                                                                                                                                                  |
| `0007`                               | Core Operations               | `products`, `inventory_movements`, `customers`, `orders`, `order_items`, `expenses`                                                                                                                                                                                                          |
| `0008`–`0011`, `0015`, `0034`–`0035` | Messenger & Meta              | `channels`, `contacts`, `conversations`, `messages`, `meta_webhook_events`, `meta_oauth_flows`                                                                                                                                                                                               |
| `0012`–`0014`                        | AI Core                       | `ai_settings`, `ai_knowledge`, `ai_usage`, `ai_quota_days`                                                                                                                                                                                                                                   |
| `0016`–`0019`, `0033`                | Storefront, Media, Web Chat   | `media_assets`, `media_blobs`, `storefronts`, `storefront_delivery_options`, `product_images`, `web_chat_sessions`, `web_chat_messages`                                                                                                                                                      |
| `0020`, `0031`                       | External Stores               | `external_store_connections`, `external_product_mappings`, `external_order_events`, `external_order_links`                                                                                                                                                                                   |
| `0021`–`0022`, `0030`, `0032`        | Order Ops & Requests          | `order_events`, `order_requests`, `order_request_items`, `order_notifications`                                                                                                                                                                                                               |
| `0023`–`0024`                        | Shared Store & Visual Editor  | `product_families`, `collections`, `store_page_links`, `store_listings`, `collection_listings`, `listing_page_promotions`, `storefront_revisions`, `storefront_revision_media`                                                                                                               |
| `0025`–`0027`                        | Customer Accounts & Community | `customer_accounts`, `customer_sessions`, `customer_tokens`, `customer_addresses`, `customer_carts`, `customer_wishlists`, `promotions`, `promotion_targets`, `promotion_redemptions`, `product_reviews`, `product_questions`, `store_content`, `contact_messages`, `newsletter_subscribers` |
| `0028`–`0029`                        | Mixed Checkout & Scoped Chat  | Columns on `orders`, `order_items`, `web_chat_sessions`, `store_page_links`, `ai_knowledge`                                                                                                                                                                                                  |
| `0036`                               | Manual Payments & Email       | `store_payment_methods`, `order_payments`, `order_links`, `user_tokens`, `store_email_settings`, `contact_replies`                                                                                                                                                                           |

## Planned NexOps 3.0 Additive Migrations (`0037+`)

- `0037`: Product enhancements (barcode, product bundles/components, size guides, back-in-stock subscriptions).
- `0038`: Order management enhancements (`packed` status, exchange requests, invoice numbering).
- `0039`: Courier integrations (`courier_accounts`, `courier_consignments`, `courier_events`).
- `0040`: CRM enhancements (`customer_tags`, `customer_tag_links`, `customer_segment_rules`, `order_risk_reviews`).
- `0041`: AI Messenger order drafts (`messenger_order_drafts`).
- `0042`: AI Business Copilot conversations (`copilot_conversations`, `copilot_messages`).
- `0043`: No-Code Automation Center (`automation_rules`, `automation_runs`, `internal_tasks`).
- `0044`: Advanced Finance & Suppliers (`suppliers`, `purchase_orders`, `purchase_order_items`, `supplier_payments`, expense categories).
- `0045`: Customer Retention (`loyalty_settings`, `loyalty_accounts`, `loyalty_transactions`, `abandoned_cart_reminders`).
- `0046`: Advanced Security & SaaS Entitlements (`user_totp_factors`, `user_backup_codes`, `subscription_plans`, `business_entitlements`).
- `0047`: Email Customization (`store_email_settings.sender_name`, `reply_to`, `texts`).

_(Migrations will be created incrementally as each phase is implemented and verified against `nexops_test`.)_
