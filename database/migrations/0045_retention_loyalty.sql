-- NexOps AI 3.0 Phase 12: Customer Retention & Marketing (Loyalty Program, Abandoned Cart
-- Recovery, Newsletter Campaigns). Additive only.
--
-- Rollback after success:
--   DROP TABLE IF EXISTS newsletter_campaigns;
--   DROP TABLE IF EXISTS abandoned_cart_reminders;
--   DROP TABLE IF EXISTS loyalty_transactions;
--   DROP TABLE IF EXISTS loyalty_accounts;
--   DROP TABLE IF EXISTS loyalty_settings;
--   DELETE FROM schema_migrations WHERE version = 45;

CREATE TABLE loyalty_settings (
  business_id BIGINT UNSIGNED NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  points_per_currency DECIMAL(8,4) UNSIGNED NOT NULL DEFAULT 0.1000,
  currency_per_point DECIMAL(8,4) UNSIGNED NOT NULL DEFAULT 1.0000,
  min_redeem_points INT UNSIGNED NOT NULL DEFAULT 50,
  expiry_days INT UNSIGNED NOT NULL DEFAULT 365,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (business_id),
  CONSTRAINT fk_loyalty_settings_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE loyalty_accounts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  customer_id BIGINT UNSIGNED NOT NULL,
  points_balance INT NOT NULL DEFAULT 0,
  lifetime_earned INT UNSIGNED NOT NULL DEFAULT 0,
  lifetime_redeemed INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_loyalty_accounts_business_id (business_id, id),
  UNIQUE KEY uq_loyalty_accounts_customer (business_id, customer_id),
  CONSTRAINT fk_loyalty_accounts_customer FOREIGN KEY (business_id, customer_id)
    REFERENCES customers (business_id, id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE loyalty_transactions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  loyalty_account_id BIGINT UNSIGNED NOT NULL,
  order_id BIGINT UNSIGNED NULL,
  kind ENUM('earn', 'redeem', 'refund_adjust', 'expire', 'manual') NOT NULL,
  points INT NOT NULL,
  note VARCHAR(200) NULL,
  expires_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_loyalty_tx_account (business_id, loyalty_account_id, id),
  CONSTRAINT fk_loyalty_tx_account FOREIGN KEY (business_id, loyalty_account_id)
    REFERENCES loyalty_accounts (business_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_loyalty_tx_order FOREIGN KEY (business_id, order_id)
    REFERENCES orders (business_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE abandoned_cart_reminders (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  customer_account_id BIGINT UNSIGNED NOT NULL,
  recovery_token_hash BINARY(32) NOT NULL,
  status ENUM('scheduled', 'sent', 'recovered', 'cancelled') NOT NULL DEFAULT 'scheduled',
  scheduled_for DATETIME(3) NOT NULL,
  sent_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_abandoned_cart_token (recovery_token_hash),
  KEY ix_abandoned_cart_account (business_id, customer_account_id, status),
  CONSTRAINT fk_abandoned_cart_account FOREIGN KEY (business_id, customer_account_id)
    REFERENCES customer_accounts (business_id, id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE newsletter_campaigns (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  subject VARCHAR(160) NOT NULL,
  body TEXT NOT NULL,
  status ENUM('draft', 'scheduled', 'sent') NOT NULL DEFAULT 'draft',
  recipient_count INT UNSIGNED NOT NULL DEFAULT 0,
  created_by_user_id BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_newsletter_campaigns_business (business_id, status, id),
  CONSTRAINT fk_newsletter_campaigns_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE RESTRICT,
  CONSTRAINT fk_newsletter_campaigns_user FOREIGN KEY (created_by_user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
