-- NexOps AI — Advanced Conversational Intelligence:
-- Persistent human handoff requests (with open-handoff deduplication) and
-- bounded, scoped multi-turn conversational memory. Additive only.
--
-- Rollback after success:
--   DROP TABLE IF EXISTS ai_conversation_memory;
--   DROP TABLE IF EXISTS ai_handoff_requests;
--   DELETE FROM schema_migrations WHERE version = 48;

CREATE TABLE ai_handoff_requests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  channel ENUM('messenger', 'webchat') NOT NULL,
  conversation_key VARCHAR(120) NOT NULL,
  conversation_id BIGINT UNSIGNED NULL,
  web_chat_session_id BIGINT UNSIGNED NULL,
  customer_name VARCHAR(160) NULL,
  source_page_name VARCHAR(160) NULL,
  status ENUM('pending', 'assigned', 'in_progress', 'resolved') NOT NULL DEFAULT 'pending',
  priority ENUM('normal', 'high', 'urgent') NOT NULL DEFAULT 'normal',
  reason VARCHAR(80) NOT NULL,
  summary VARCHAR(1000) NULL,
  assigned_user_id BIGINT UNSIGNED NULL,
  resolved_by_user_id BIGINT UNSIGNED NULL,
  resolved_at DATETIME(3) NULL,
  active_key VARCHAR(160) GENERATED ALWAYS AS (
    CASE
      WHEN status IN ('pending', 'assigned', 'in_progress')
        THEN CONCAT(channel, ':', conversation_key)
      ELSE NULL
    END
  ) STORED,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_ai_handoff_open (business_id, active_key),
  KEY idx_ai_handoff_biz_status (business_id, status, priority, created_at),
  CONSTRAINT fk_ai_handoff_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT fk_ai_handoff_assigned_user FOREIGN KEY (assigned_user_id) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_ai_handoff_resolved_user FOREIGN KEY (resolved_by_user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ai_conversation_memory (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  channel ENUM('messenger', 'webchat') NOT NULL,
  conversation_key VARCHAR(120) NOT NULL,
  state JSON NOT NULL,
  summary VARCHAR(1000) NULL,
  turn_count INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_ai_memory_scope (business_id, channel, conversation_key),
  KEY idx_ai_memory_updated (business_id, updated_at),
  CONSTRAINT fk_ai_memory_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
