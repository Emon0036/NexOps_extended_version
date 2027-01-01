# NexOps AI 3.0 — Entity Relationship Diagram (ERD)

```mermaid
erDiagram
  businesses ||--o{ business_members : has
  businesses ||--o{ products : owns
  businesses ||--o{ product_families : groups
  businesses ||--o{ customers : manages
  businesses ||--o{ orders : receives
  businesses ||--o{ courier_accounts : configures
  businesses ||--o{ automation_rules : runs
  businesses ||--o{ suppliers : sources_from
  businesses ||--|| business_entitlements : has_plan

  products ||--o{ product_bundle_items : bundle_components
  products ||--o{ back_in_stock_alerts : alerts
  products ||--o{ inventory_movements : ledger

  orders ||--o{ order_items : contains
  orders ||--o{ order_payments : manual_wallet_attempts
  orders ||--o{ order_events : timeline
  orders ||--o{ order_requests : cancel_return_exchange
  orders ||--o| order_risk_reviews : human_review
  orders ||--o{ courier_consignments : shipments

  conversations ||--o{ messenger_order_drafts : ai_extracted
  messenger_order_drafts }o--o| orders : confirmed_as

  copilot_conversations ||--o{ copilot_messages : history
  automation_rules ||--o{ automation_runs : executions
  automation_rules ||--o{ internal_tasks : creates

  suppliers ||--o{ purchase_orders : supplies
  purchase_orders ||--o{ purchase_order_items : lines
  suppliers ||--o{ supplier_payments : paid_by

  customers ||--o| loyalty_accounts : earns
  loyalty_accounts ||--o{ loyalty_transactions : history
  customers ||--o{ customer_tag_links : tagged_with
  users ||--o| user_totp_factors : two_factor
  users ||--o{ user_backup_codes : recovery
```
