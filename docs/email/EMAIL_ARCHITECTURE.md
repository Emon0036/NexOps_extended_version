# NexOps AI — Centralized Email Architecture

```mermaid
flowchart LR
  Ev[Order / Auth / Contact / Newsletter Event] --> Q[(order_notifications Queue)]
  Q --> W[Background Worker every 5s / Immediate Dispatch]
  W --> B[emailBuilder.js + templates.js EN/BN + PDF Invoice]
  B --> M[Centralized mailer.js]
  M -->|MAIL_TRANSPORT=gmail| G[Gmail OAuth 2.0 REST API]
  M -->|MAIL_TRANSPORT=resend| R[Resend HTTPS API]
  M -->|MAIL_TRANSPORT=outbox| O[Local .eml Outbox]
  M -->|MAIL_TRANSPORT=disabled| D[No-op / Skipped]
```

## Strict Recipient Separation

1. **Application Sender (`MAIL_FROM`)**: The authorized Gmail account (e.g. `emonk42065@gmail.com`) used to authenticate and send mail.
2. **Business Owner Alerts**: Sent to the verified `store_email_settings.notify_email` for that business, falling back to the business's first verified owner `users.email`. Never leaked across businesses.
3. **Customer Notifications**: Sent to the customer's verified store account email, or their validated checkout email for guest storefront orders. Never redirected to `MAIL_FROM`.

## Queue & Priority Ordering

1. Password resets (`priority: 1`)
2. Account verification & email changes (`priority: 2`)
3. Order received & order confirmed with A4 PDF invoice (`priority: 3`)
4. Payment rejections & payment alerts (`priority: 4`)
5. Shipping, delivery, cancellation & refund updates (`priority: 5`)
6. Contact enquiries & replies (`priority: 6`)
7. Optional daily stock & failure digests (`priority: 7`)

Email failures never roll back orders, payments, or inventory updates.
