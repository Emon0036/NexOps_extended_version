-- NexOps AI 3.0 Phase 09: No-Code Automation Center (WHEN -> IF -> THEN rules, execution log,
-- idempotency, cooldowns, and internal tasks). Additive only.
--
-- Rollback after success:
--   DROP TABLE IF EXISTS internal_tasks;
--   DROP TABLE IF EXISTS automation_runs;
--   DROP TABLE IF EXISTS automation_rules;
--   DELETE FROM schema_migrations WHERE version = 43;

CREATE TABLE automation_rules (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(120) NOT NULL,
  description VARCHAR(300) NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  dry_run BOOLEAN NOT NULL DEFAULT FALSE,
  trigger_event VARCHAR(60) NOT NULL,
  conditions JSON NOT NULL,
  actions JSON NOT NULL,
  cooldown_minutes INT UNSIGNED NOT NULL DEFAULT 60,
  max_runs_per_day INT UNSIGNED NOT NULL DEFAULT 100,
  timezone VARCHAR(60) NOT NULL DEFAULT 'Asia/Dhaka',
  last_triggered_at DATETIME(3) NULL,
  created_by_user_id BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_automation_rules_business_id (business_id, id),
  KEY ix_automation_rules_trigger (business_id, trigger_event, enabled),
  CONSTRAINT fk_automation_rules_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE RESTRICT,
  CONSTRAINT fk_automation_rules_user FOREIGN KEY (created_by_user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE automation_runs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  rule_id BIGINT UNSIGNED NOT NULL,
  event_key VARCHAR(120) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  status ENUM('executed', 'dry_run', 'skipped', 'failed') NOT NULL,
  detail JSON NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_automation_runs_event (business_id, rule_id, event_key),
  KEY ix_automation_runs_rule (business_id, rule_id, id),
  CONSTRAINT fk_automation_runs_rule FOREIGN KEY (business_id, rule_id)
    REFERENCES automation_rules (business_id, id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE internal_tasks (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(160) NOT NULL,
  notes VARCHAR(1000) NULL,
  status ENUM('open', 'done') NOT NULL DEFAULT 'open',
  assigned_user_id BIGINT UNSIGNED NULL,
  source_rule_id BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_internal_tasks_business (business_id, status, id),
  CONSTRAINT fk_internal_tasks_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE RESTRICT,
  CONSTRAINT fk_internal_tasks_user FOREIGN KEY (assigned_user_id) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_internal_tasks_rule FOREIGN KEY (business_id, source_rule_id)
    REFERENCES automation_rules (business_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
