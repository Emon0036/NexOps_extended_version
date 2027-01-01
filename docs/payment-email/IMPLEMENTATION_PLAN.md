# Payments and email: implementation plan

Started 2027-01-01. Database: MySQL 8.4 (kept). Next migration at the start: 0036.

## Audit (Phase 00)

What already exists and is reused:

| Area             | Where                                                           | Used for                                                                   |
| ---------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Order creation   | `operations/orderPlacement.js`                                  | One atomic path: stock, items, audit, request key. Unchanged.              |
| Checkout         | `storefront/checkout.service.js`                                | Quote, guest and signed-in orders, tracking by hashed token.               |
| Status changes   | `operations.service.js` `applyStatus`                           | Confirm, cancel (restocks once), return. Payment review calls it.          |
| Money state      | `orders.payment_status` (`pending`, `paid`, `void`, `refunded`) | Stays the only money state used by reports.                                |
| Order emails     | `order_notifications`, `notifications.service.js`               | Queue with lease, retries and one row per event. Extended.                 |
| Mailer           | `shared/mail/mailer.js`                                         | `outbox`, `disabled`, `memory`. Resend and HTML are added.                 |
| Customer sign-in | `storeAccounts/*`                                               | Verify, reset and change-email links already exist, hashed and single-use. |
| Contact form     | `storeContent/content.service.js`, Inbox › Contact messages     | Messages are stored and listed. Email and replies are added.               |
| Settings         | Storefront › Store settings                                     | Gains Payments and Email tabs.                                             |
| Permissions      | `shared/security/permissions.js`                                | Gains `payments.read` and `payments.verify`.                               |

What was missing:

- Any payment method other than cash on delivery, and any owner check of a payment.
- Live email delivery, HTML emails, emails to guests, emails to the owner.
- Forgotten password for the owner and team. The page said it was unavailable.
- Email for team invitations. Email settings. Contact replies.

## Design decisions

1. **One money state.** `orders.payment_status` keeps its meaning. `order_payments` holds what the
   customer claimed and what the owner decided. The two change in one transaction.

   | Verification state         | `order_payments.status` | `orders.payment_status` |
   | -------------------------- | ----------------------- | ----------------------- |
   | pending (nothing sent yet) | no row                  | `pending`               |
   | under review               | `under_review`          | `pending`               |
   | verified                   | `verified`              | `paid`                  |
   | rejected                   | `rejected`              | `pending`               |
   | refunded                   | `refunded`              | `refunded`              |

2. **Cash on delivery stays** in `storefronts.cod_enabled`. It is not copied into the new table.
3. **A wallet order cannot be confirmed before its payment is verified.** Only an owner verifies.
4. **Stock** is taken once, when the order is placed, and given back once, when it is cancelled.
   Verifying, rejecting and sending payment details again never touch stock.
5. **Demo orders** are marked on the order and left out of every money report.
6. **One email queue.** `order_notifications` is extended instead of adding a second queue. The name
   stays, so the release running during a deploy keeps working.
7. **No secret is stored in the queue.** Links are created when the email is sent; only their hash
   is stored.
8. **Guests now get order emails** when they type an address. Before, only confirmed accounts did.
   Because a typed address is not proven, these emails leave out the phone number and street.

## Sequence

1. Migration `0036_payments_and_email` and tests.
2. Payment settings, checkout, owner verification.
3. Email service, templates, queue, order emails.
4. Owner and customer sign-in emails, contact replies, owner notifications, email settings.
5. Full test run, security review, documentation.
