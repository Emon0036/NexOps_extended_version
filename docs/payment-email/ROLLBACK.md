# Undo payments and email

## Turn off a part, without a new version

- **Email:** set `MAIL_TRANSPORT=disabled` in Render and restart. Orders and payments continue.
- **Wallet payments:** turn the wallets off in **Storefront › Payments**. Open orders can still be
  reviewed.

## Go back to the earlier version

**First set `MAIL_TRANSPORT=disabled` in Render.** The earlier version does not know `resend` and
refuses to start with it. Then use Render › Events › **Rollback**.

Leave the new tables in place: the earlier version does not read
them, skips emails it does not know, and no data is lost. Before you go back, decide every payment that still waits, because the
earlier version cannot show wallet payments.

## Remove the tables as well

This **deletes** all payment attempts, payment settings, email settings and contact replies. Do it
only with a fresh backup, with the site stopped, and after the earlier version is chosen.

```sql
DROP TABLE contact_replies;
ALTER TABLE contact_messages
  DROP KEY uq_contact_messages_dedupe, DROP KEY uq_contact_messages_business_id,
  DROP COLUMN dedupe_hash, DROP COLUMN order_number, DROP COLUMN subject, DROP COLUMN phone;
DELETE FROM order_notifications WHERE order_id IS NULL OR business_id IS NULL;
ALTER TABLE order_notifications
  DROP KEY ix_order_notifications_usage, DROP KEY uq_order_notifications_dedupe,
  DROP COLUMN requeued_at, DROP COLUMN provider_message_id, DROP COLUMN priority,
  DROP COLUMN dedupe_key, DROP COLUMN payload, DROP COLUMN subject_id,
  MODIFY COLUMN business_id BIGINT UNSIGNED NOT NULL,
  MODIFY COLUMN order_id BIGINT UNSIGNED NOT NULL;
DROP TABLE store_email_settings;
DROP TABLE user_tokens;
UPDATE sessions SET revoked_reason = 'password_change' WHERE revoked_reason = 'password_reset';
ALTER TABLE sessions MODIFY COLUMN revoked_reason
  ENUM('logout', 'password_change', 'replay_detected', 'user_disabled') NULL;
ALTER TABLE users DROP COLUMN email_verified_at;
DROP TABLE order_links;
DROP TABLE order_payments;
ALTER TABLE orders DROP COLUMN emails_off, DROP COLUMN is_demo;
DROP TABLE store_payment_methods;
ALTER TABLE storefronts DROP COLUMN cod_position;
DELETE FROM schema_migrations WHERE version = '0036';
```

After this, demo orders look like normal orders and count in reports.
