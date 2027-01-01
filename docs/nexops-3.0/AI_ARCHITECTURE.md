# NexOps AI 3.0 — AI Architecture & Workflows

## 1. AI-Assisted Messenger Order Creation (Flagship Phase 06)

```mermaid
sequenceDiagram
  participant C as Messenger Customer
  participant M as Messenger Inbox
  participant AI as Order Draft Extractor
  participant DB as Authorized Catalog (MySQL)
  participant S as Authorized Staff
  participant O as orderPlacement.js

  C->>M: "I want two black T-shirts in XL, Rahim, 017..., Mirpur 10 Dhaka, COD"
  S->>AI: POST /conversations/:id/order-draft
  AI->>DB: Fetch active products & stock for businessId
  AI->>DB: Save editable draft (missingFields, uncertaintyNotes)
  S->>S: Review / edit draft in Inbox panel
  S->>O: POST /order-drafts/:id/confirm (requestKey = messenger-draft-:id)
  O->>DB: Lock products FOR UPDATE, create order, decrement stock once, audit
```

**Safety guarantees**: Never invents products, prices, or missing fields; never auto-approves orders; idempotent `requestKey` prevents duplicate orders and double stock deductions.

## 2. AI Business Copilot 3.0 (Flagship Phase 07)

```mermaid
flowchart LR
  Q[Natural-Language Question] --> T[Allowlisted Tool Router]
  T --> P[Role Capability Check]
  P --> SQL[Parameterized MySQL Query]
  SQL --> Calc[Deterministic BigInt / Decimal Calculation]
  Calc --> Hist[Saved in copilot_conversations]
  Calc --> UI[Labeled: Recorded / Calculated / Prediction]
```

**10 Tools**: `getSalesSummary`, `getProfitSummary`, `getTopProducts`, `getLowStockProducts`, `getOrderStatistics`, `getCustomerRetention`, `getExpenseBreakdown`, `getPaymentSummary`, `getBusinessComparison`, `getInventoryForecast`.

## 3. Intelligent AI Sales Assistant (Phase 08)

- Classifies customer intent (`product_enquiry`, `price_enquiry`, `purchase_intent`, `delivery_enquiry`, `order_tracking`, `complaint`, `return_request`, `payment_issue`, `general_support`).
- Prompt-injection patterns are detected and neutralized before reaching any provider.
- Complaints, payment disputes, and explicit human requests trigger automatic handoff.
