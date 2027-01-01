-- NexOps AI 3.0 Phase 06 (Flagship): AI-Assisted Messenger Order Creation.
-- Stores structured, editable order drafts extracted from Messenger conversations.
-- Staff MUST explicitly review and confirm before an order is created via orderPlacement.js.
-- Additive only.
--
-- Rollback after success:
--   DROP TABLE IF EXISTS messenger_order_drafts;
--   DELETE FROM schema_migrations WHERE version = 41;

CREATE TABLE messenger_order_drafts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  conversation_id BIGINT UNSIGNED NOT NULL,
  channel_id BIGINT UNSIGNED NULL,
  status ENUM('draft', 'confirmed', 'discarded') NOT NULL DEFAULT 'draft',
  detected_intent VARCHAR(40) NOT NULL DEFAULT 'purchase_intent',
  confidence DECIMAL(4,3) UNSIGNED NOT NULL DEFAULT 0.000,
  customer_name VARCHAR(160) NULL,
  customer_phone VARCHAR(32) NULL,
  delivery_address VARCHAR(500) NULL,
  delivery_city VARCHAR(80) NULL,
  payment_method VARCHAR(20) NOT NULL DEFAULT 'COD',
  customer_note VARCHAR(500) NULL,
  delivery_fee DECIMAL(12,2) UNSIGNED NOT NULL DEFAULT 80.00,
  items JSON NOT NULL,
  missing_fields JSON NOT NULL,
  uncertainty_notes JSON NOT NULL,
  source_message_id BIGINT UNSIGNED NULL,
  created_order_id BIGINT UNSIGNED NULL,
  confirmed_by_user_id BIGINT UNSIGNED NULL,
  confirmed_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_messenger_drafts_conv (business_id, conversation_id, status),
  CONSTRAINT fk_messenger_drafts_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE RESTRICT,
  CONSTRAINT fk_messenger_drafts_conversation FOREIGN KEY (business_id, conversation_id)
    REFERENCES conversations (business_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_messenger_drafts_order FOREIGN KEY (business_id, created_order_id)
    REFERENCES orders (business_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_messenger_drafts_user FOREIGN KEY (confirmed_by_user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
