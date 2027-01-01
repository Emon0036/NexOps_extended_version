-- Owners choose the sender name, the reply address and the words of customer emails.
-- Additive only: NULL keeps today's behaviour (store name, store contact email, built-in words).
--
-- Rollback after success:
--   ALTER TABLE store_email_settings DROP COLUMN sender_name, DROP COLUMN reply_to, DROP COLUMN texts;
--   DELETE FROM schema_migrations WHERE version = 47;

ALTER TABLE store_email_settings
  ADD COLUMN sender_name VARCHAR(70) NULL,
  ADD COLUMN reply_to VARCHAR(254) NULL,
  -- Only what differs from the built-in words: { template: { en|bn: { subject, heading, message } } }.
  ADD COLUMN texts JSON NULL;
