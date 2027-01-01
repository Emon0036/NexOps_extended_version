-- NexOps AI 3.0 Phase 07 (Flagship): AI Business Copilot conversation history.
-- Additive only.
--
-- Rollback after success:
--   DROP TABLE IF EXISTS copilot_messages;
--   DROP TABLE IF EXISTS copilot_conversations;
--   DELETE FROM schema_migrations WHERE version = 42;

CREATE TABLE copilot_conversations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(160) NOT NULL DEFAULT 'New conversation',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_copilot_conv_business_id (business_id, id),
  KEY ix_copilot_conv_user (business_id, user_id, updated_at),
  CONSTRAINT fk_copilot_conv_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE RESTRICT,
  CONSTRAINT fk_copilot_conv_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE copilot_messages (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  conversation_id BIGINT UNSIGNED NOT NULL,
  role ENUM('user', 'assistant') NOT NULL,
  content VARCHAR(4000) NOT NULL,
  tool_name VARCHAR(60) NULL,
  payload JSON NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_copilot_msgs_conv (business_id, conversation_id, id),
  CONSTRAINT fk_copilot_msgs_conv FOREIGN KEY (business_id, conversation_id)
    REFERENCES copilot_conversations (business_id, id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
