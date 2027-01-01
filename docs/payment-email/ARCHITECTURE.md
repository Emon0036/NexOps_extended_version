# Payments and email: architecture

## Payments

NexOps is not connected to bKash, Nagad or any other provider. A shopper pays the store directly in
their own app, then types the sending number and the transaction ID. **A transaction ID is not proof
of payment.** Only an owner, after looking in their own account, can verify a payment.

```
checkout ──> order (pending, stock taken) + payment (under review)
                 │ owner: verify            │ owner: ask for new details / reject
                 v                          v
          payment verified            payment rejected ──> shopper sends new details (up to 5)
          order confirmed                                └─> or the owner cancels: stock goes back once
```

| Payment shown                        | `order_payments.status` | `orders.payment_status` |
| ------------------------------------ | ----------------------- | ----------------------- |
| Waiting for the store                | `under_review`          | `pending`               |
| Verified                             | `verified`              | `paid`                  |
| Rejected (may allow another attempt) | `rejected`              | `pending`               |
| Refunded (recorded by staff)         | `refunded`              | `refunded`              |

Rules held by the server, not only by the screen:

- `orders.payment_status` is the only money state that reports use.
- A wallet order cannot be confirmed before its payment is verified. Both change in one transaction.
- One unfinished or accepted payment per order, and a transaction ID counts once per store and
  provider. Unique keys enforce both, so two requests at the same moment cannot pass.
- Stock is taken when the order is placed and given back once, when it is cancelled. Verifying,
  rejecting and sending details again never touch stock.
- Unknown fields are refused, so a PIN, OTP, password or card code can never be stored.
- Demo payments use a made-up account, are labelled everywhere, and never count as revenue.
- Managers see payment details and settings. Only owners decide or change settings.

Code: `backend/src/modules/payments/`, `frontend/src/features/store/WalletPayment.jsx`,
`frontend/src/features/orders/PaymentReview.jsx`, `frontend/src/features/storefront/PaymentsPanel.jsx`.

**A future official gateway** would add a way to create an `order_payments` row and to set
`verified` from a signed provider message. The states, emails and reports can stay as they are.

## Email

```
event (same transaction) ──> order_notifications ──> worker, every 5 s ──> mailer ──> Resend
                                                     or at once for sign-in emails
```

- Every email is one row in `order_notifications`, written in the transaction of its event. Nothing
  waits for email: if Resend is down, orders and payments still work.
- The address, text and links are made when the email is sent. The row holds none of them. Links
  are random tokens, and only their SHA-256 is stored.
- A failed email is tried five times over about two and a half hours. When Resend asks for a pause,
  or the daily limit is used up, it waits until then. Emails older than 48 hours are dropped, and
  reset links after one hour.
- When many emails wait, they go out in order of importance: password resets, then sign-in, receipts
  and confirmations, rejected payments, other order news, messages and alerts.
- Delivery is **at least once**. Each request has an idempotency key made from the row and its
  content, so Resend drops an identical repeat for 24 hours. An email with a new one-time link is a
  different email: after a time-out the person may get two, and the newer link works.

| Transport  | Used for                                                          |
| ---------- | ----------------------------------------------------------------- |
| `resend`   | Real delivery over HTTPS                                          |
| `outbox`   | Local work. Each email is a file in `backend/storage/mail-outbox` |
| `disabled` | Nothing is sent. Default in production until Resend is set up     |
| `memory`   | Tests only                                                        |

Code: `backend/src/shared/mail/` (transports), `backend/src/modules/email/` (templates, settings),
`backend/src/modules/operations/notifications.*` (queue).

## Which emails are sent

| Event                                    | To                 | Can be turned off     |
| ---------------------------------------- | ------------------ | --------------------- |
| Order placed                             | Customer           | Yes                   |
| Order confirmed, or payment verified     | Customer           | Yes                   |
| Payment rejected, with the reason        | Customer           | Yes                   |
| Packed (off by default)                  | Customer           | Yes                   |
| Shipped, delivered, cancelled            | Customer           | Yes                   |
| Return answered, refund recorded         | Customer           | Yes                   |
| Contact form: receipt                    | The sender         | Yes                   |
| Contact form: reply                      | The sender         | Sent when staff reply |
| New order, payment to check              | Store              | Yes                   |
| New contact message (Reply-To: sender)   | Store              | Yes                   |
| Stock to refill, failed emails           | Store, once a day  | Yes                   |
| Confirm address, welcome, reset password | Customer, team     | No                    |
| Password changed, email changed          | Customer, team     | No                    |
| Team invitation                          | The invited person | No                    |

Store alerts go to the confirmed alert address, or else to the first owner with a confirmed address.
An unconfirmed address gets nothing but the link to confirm it. Emails to guests leave out the phone
number and street, because nobody has proven that the typed address is theirs. Team accounts and
store customer accounts are separate: a reset link for one never works for the other.
