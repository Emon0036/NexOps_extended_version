# Payments and email: database

MySQL 8.4. One new migration: `database/migrations/0036_payments_and_email.sql`. It only adds; no
existing order, customer or product changes.

| Change                     | Purpose                                                                   |
| -------------------------- | ------------------------------------------------------------------------- |
| `store_payment_methods`    | One row per wallet of a store: number, name, type, demo, order, on or off |
| `order_payments`           | Every payment attempt and the owner's decision. Never overwritten         |
| `order_links`              | Hashes of order links sent by email                                       |
| `user_tokens`              | Hashes of team confirmation and reset links                               |
| `store_email_settings`     | Language, footer, switches, alert address                                 |
| `contact_replies`          | Answers to contact messages                                               |
| `orders.is_demo`           | Demo orders, left out of money reports                                    |
| `orders.emails_off`        | The buyer deleted their account, so no more email                         |
| `order_notifications`      | Becomes the queue for every email                                         |
| `users.email_verified_at`  | Team address confirmed                                                    |
| `contact_messages`         | Gains phone, subject and order number                                     |
| `storefronts.cod_position` | Place of cash on delivery in the list                                     |

Every store table has `business_id`, and order rows are linked by `(business_id, order_id)`, so a row
can never point to another store's order.

## Run it

```
npm run db:migrate
```

Back up first. On Render the migration runs by itself before the new version starts. MySQL cannot
undo a half-finished migration file; its first lines say how to recover.

Expired links are deleted automatically. Finished email rows are deleted after 90 days.
