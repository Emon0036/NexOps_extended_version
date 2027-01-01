-- NexOps AI 3.0 Phase 04: Modular Bangladesh courier integrations (Pathao, Steadfast, RedX,
-- Manual, Simulation). Per-business encrypted credentials, consignments, events, COD settlement.
-- Additive only.
--
-- Rollback after success:
--   DROP TABLE IF EXISTS courier_events;
--   DROP TABLE IF EXISTS courier_consignments;
--   DROP TABLE IF EXISTS courier_accounts;
--   DELETE FROM schema_migrations WHERE version = 39;

CREATE TABLE courier_accounts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  provider ENUM('pathao', 'steadfast', 'redx', 'manual', 'simulation') NOT NULL,
  display_name VARCHAR(80) NOT NULL,
  mode ENUM('live', 'simulation', 'manual') NOT NULL DEFAULT 'simulation',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  pickup_address VARCHAR(300) NULL,
  pickup_phone VARCHAR(32) NULL,
  default_delivery_charge DECIMAL(12,2) UNSIGNED NOT NULL DEFAULT 80.00,
  credentials_ciphertext VARBINARY(4096) NULL,
  credentials_nonce VARBINARY(16) NULL,
  credentials_auth_tag VARBINARY(16) NULL,
  updated_by_user_id BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_courier_accounts_business_id (business_id, id),
  UNIQUE KEY uq_courier_accounts_provider (business_id, provider),
  CONSTRAINT fk_courier_accounts_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE RESTRICT,
  CONSTRAINT fk_courier_accounts_user FOREIGN KEY (updated_by_user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE courier_consignments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  order_id BIGINT UNSIGNED NOT NULL,
  courier_account_id BIGINT UNSIGNED NOT NULL,
  provider ENUM('pathao', 'steadfast', 'redx', 'manual', 'simulation') NOT NULL,
  is_simulation BOOLEAN NOT NULL DEFAULT FALSE,
  consignment_id VARCHAR(100) NOT NULL,
  tracking_code VARCHAR(100) NOT NULL,
  delivery_area VARCHAR(120) NULL,
  delivery_charge DECIMAL(12,2) UNSIGNED NOT NULL DEFAULT 0.00,
  cod_amount DECIMAL(12,2) UNSIGNED NOT NULL DEFAULT 0.00,
  cod_settled BOOLEAN NOT NULL DEFAULT FALSE,
  cod_settled_at DATETIME(3) NULL,
  status ENUM('created', 'pickup_requested', 'in_transit', 'out_for_delivery', 'delivered', 'delivery_failed', 'returned', 'cancelled') NOT NULL DEFAULT 'created',
  failure_reason VARCHAR(300) NULL,
  active_order_id BIGINT UNSIGNED GENERATED ALWAYS AS (IF(status IN ('cancelled', 'returned'), NULL, order_id)) STORED,
  created_by_user_id BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_courier_consignments_business_id (business_id, id),
  UNIQUE KEY uq_courier_consignments_active_order (active_order_id),
  UNIQUE KEY uq_courier_consignments_tracking (business_id, provider, tracking_code),
  KEY ix_courier_consignments_order (business_id, order_id),
  CONSTRAINT fk_courier_consignments_order FOREIGN KEY (business_id, order_id)
    REFERENCES orders (business_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_courier_consignments_account FOREIGN KEY (business_id, courier_account_id)
    REFERENCES courier_accounts (business_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_courier_consignments_user FOREIGN KEY (created_by_user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE courier_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  consignment_id BIGINT UNSIGNED NOT NULL,
  status VARCHAR(40) NOT NULL,
  note VARCHAR(300) NULL,
  occurred_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_courier_events_consignment (business_id, consignment_id, id),
  CONSTRAINT fk_courier_events_consignment FOREIGN KEY (business_id, consignment_id)
    REFERENCES courier_consignments (business_id, id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
