-- NexOps AI 3.0 Phases 13 & 15: Optional TOTP 2FA + backup codes, and feature-flagged
-- SaaS subscription entitlements (enforcement disabled by default). Additive only.
--
-- Rollback after success:
--   DROP TABLE IF EXISTS business_entitlements;
--   DROP TABLE IF EXISTS user_backup_codes;
--   DROP TABLE IF EXISTS user_totp_factors;
--   DELETE FROM schema_migrations WHERE version = 46;

CREATE TABLE user_totp_factors (
  user_id BIGINT UNSIGNED NOT NULL,
  secret_ciphertext VARBINARY(256) NOT NULL,
  secret_nonce VARBINARY(16) NOT NULL,
  secret_auth_tag VARBINARY(16) NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  verified_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id),
  CONSTRAINT fk_user_totp_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE user_backup_codes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  code_hash BINARY(32) NOT NULL,
  used_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_user_backup_code_hash (user_id, code_hash),
  CONSTRAINT fk_user_backup_codes_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE business_entitlements (
  business_id BIGINT UNSIGNED NOT NULL,
  plan ENUM('free', 'starter', 'professional', 'business') NOT NULL DEFAULT 'free',
  custom_limits JSON NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (business_id),
  CONSTRAINT fk_business_entitlements_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
