-- Manual wallet payments and transactional email. Additive; no existing row changes its meaning.
--   storefronts.cod_position       place of cash on delivery among the payment methods
--   store_payment_methods          one row per mobile wallet a store set up. Cash on delivery stays
--                                  in storefronts.cod_enabled
--   orders.is_demo                 placed with a demo payment; left out of money reports
--   orders.emails_off              the buyer deleted their store account: no more email to them
--   order_payments                 what the customer said they paid and what the owner decided.
--                                  Rows are never overwritten by a new attempt, so this is also the
--                                  history. orders.payment_status stays the only money state
--     live_order_id                one unfinished or accepted payment per order
--     claimed_transaction          a transaction ID counts once per store and provider; a rejected
--                                  one is free again
--   order_links                    emailed order links: only the SHA-256 of each token is stored
--   users.email_verified_at, user_tokens   owner and team email confirmation and password reset
--   sessions.revoked_reason        gains 'password_reset'
--   store_email_settings           per store: language, which emails are sent, owner address
--   order_notifications            becomes the one email queue: order_id and business_id may be
--                                  NULL, subject_id names the account, user, message or invitation
--   contact_messages, contact_replies      subject, phone, order number and answers by email
--
-- Recovery: MySQL DDL auto-commits per statement. If this file fails part-way, drop
-- contact_replies, store_email_settings, user_tokens, order_links, order_payments and
-- store_payment_methods if they exist, then whichever of the new columns and keys exist, and
-- re-run the file.
-- Rollback after success: see docs/payment-email/ROLLBACK.md.

ALTER TABLE storefronts
  ADD COLUMN cod_position SMALLINT UNSIGNED NOT NULL DEFAULT 0;

CREATE TABLE store_payment_methods (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  code VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(40) NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  demo BOOLEAN NOT NULL DEFAULT TRUE,
  account_name VARCHAR(100) NULL,
  account_number VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NULL,
  account_type ENUM('personal', 'agent', 'merchant') NOT NULL DEFAULT 'personal',
  instructions VARCHAR(500) NULL,
  position SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  updated_by_user_id BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_store_payment_methods_code (business_id, code),
  CONSTRAINT fk_store_payment_methods_store FOREIGN KEY (business_id) REFERENCES storefronts (business_id) ON DELETE RESTRICT,
  CONSTRAINT fk_store_payment_methods_user FOREIGN KEY (updated_by_user_id) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT ck_store_payment_methods_live CHECK (
    enabled = FALSE OR demo = TRUE OR (account_name IS NOT NULL AND account_number IS NOT NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE orders
  ADD COLUMN is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  -- Set when the buyer deletes their store account: no more email about their orders.
  ADD COLUMN emails_off BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE order_payments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  order_id BIGINT UNSIGNED NOT NULL,
  provider VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  provider_name VARCHAR(40) NOT NULL,
  is_demo BOOLEAN NOT NULL,
  receiver_number VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  sender_number VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NULL,
  transaction_id VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  amount DECIMAL(12,2) UNSIGNED NOT NULL,
  currency CHAR(3) NOT NULL,
  status ENUM('under_review', 'verified', 'rejected', 'refunded') NOT NULL DEFAULT 'under_review',
  rejection_reason VARCHAR(300) NULL,
  can_resubmit BOOLEAN NOT NULL DEFAULT FALSE,
  reviewed_by_user_id BIGINT UNSIGNED NULL,
  reviewed_at DATETIME(3) NULL,
  submitted_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  live_order_id BIGINT UNSIGNED GENERATED ALWAYS AS (IF(status = 'rejected', NULL, order_id)) STORED,
  claimed_transaction VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin
    GENERATED ALWAYS AS (IF(status = 'rejected', NULL, transaction_id)) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uq_order_payments_live (live_order_id),
  UNIQUE KEY uq_order_payments_transaction (business_id, provider, claimed_transaction),
  KEY ix_order_payments_order (business_id, order_id, id),
  KEY ix_order_payments_status (business_id, status, submitted_at),
  CONSTRAINT fk_order_payments_order FOREIGN KEY (business_id, order_id) REFERENCES orders (business_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_order_payments_reviewer FOREIGN KEY (reviewed_by_user_id) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT ck_order_payments_rejected CHECK (status <> 'rejected' OR rejection_reason IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE order_links (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  order_id BIGINT UNSIGNED NOT NULL,
  token_hash BINARY(32) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_order_links_token (token_hash),
  KEY ix_order_links_order (business_id, order_id),
  KEY ix_order_links_expiry (expires_at),
  CONSTRAINT fk_order_links_order FOREIGN KEY (business_id, order_id) REFERENCES orders (business_id, id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE users
  ADD COLUMN email_verified_at DATETIME(3) NULL;

ALTER TABLE sessions
  MODIFY COLUMN revoked_reason ENUM('logout', 'password_change', 'replay_detected', 'user_disabled', 'password_reset') NULL;

CREATE TABLE user_tokens (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  purpose ENUM('verify_email', 'reset_password') NOT NULL,
  token_hash BINARY(32) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  used_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_user_tokens_hash (token_hash),
  KEY ix_user_tokens_user (user_id, purpose, used_at),
  KEY ix_user_tokens_expiry (expires_at),
  CONSTRAINT fk_user_tokens_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE store_email_settings (
  business_id BIGINT UNSIGNED NOT NULL,
  language ENUM('en', 'bn') NOT NULL DEFAULT 'en',
  footer_note VARCHAR(300) NULL,
  -- Only the choices that differ from the defaults in code.
  choices JSON NULL,
  notify_email VARCHAR(254) NULL,
  notify_verified_at DATETIME(3) NULL,
  notify_token_hash BINARY(32) NULL,
  notify_token_expires_at DATETIME(3) NULL,
  stock_digest_hash BINARY(32) NULL,
  updated_by_user_id BIGINT UNSIGNED NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (business_id),
  UNIQUE KEY uq_store_email_settings_token (notify_token_hash),
  CONSTRAINT fk_store_email_settings_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE RESTRICT,
  CONSTRAINT fk_store_email_settings_user FOREIGN KEY (updated_by_user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE order_notifications
  MODIFY COLUMN business_id BIGINT UNSIGNED NULL,
  MODIFY COLUMN order_id BIGINT UNSIGNED NULL,
  ADD COLUMN subject_id BIGINT UNSIGNED NULL,
  -- Short facts the email needs, such as the old address after a change. Cleared once finished.
  ADD COLUMN payload JSON NULL,
  ADD COLUMN dedupe_key VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NULL,
  ADD COLUMN priority TINYINT UNSIGNED NOT NULL DEFAULT 5,
  ADD COLUMN provider_message_id VARCHAR(200) NULL,
  ADD COLUMN requeued_at DATETIME(3) NULL,
  ADD UNIQUE KEY uq_order_notifications_dedupe (dedupe_key),
  ADD KEY ix_order_notifications_usage (business_id, created_at);

ALTER TABLE contact_messages
  ADD COLUMN phone VARCHAR(20) NULL,
  ADD COLUMN subject VARCHAR(120) NULL,
  ADD COLUMN order_number VARCHAR(40) NULL,
  ADD COLUMN dedupe_hash BINARY(32) NULL,
  ADD UNIQUE KEY uq_contact_messages_business_id (business_id, id),
  ADD UNIQUE KEY uq_contact_messages_dedupe (business_id, dedupe_hash);

CREATE TABLE contact_replies (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  message_id BIGINT UNSIGNED NOT NULL,
  body VARCHAR(4000) NOT NULL,
  author_user_id BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_contact_replies_message (business_id, message_id, id),
  CONSTRAINT fk_contact_replies_message FOREIGN KEY (business_id, message_id) REFERENCES contact_messages (business_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_contact_replies_author FOREIGN KEY (author_user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
