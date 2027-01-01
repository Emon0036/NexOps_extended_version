-- NexOps AI 3.0 Phase 05: Advanced CRM (tags, contact preferences, configurable segmentation rules,
-- and explainable human-in-the-loop order risk reviews). Additive only.
--
-- Rollback after success:
--   DROP TABLE IF EXISTS order_risk_reviews;
--   DROP TABLE IF EXISTS customer_segment_rules;
--   DROP TABLE IF EXISTS customer_tag_links;
--   DROP TABLE IF EXISTS customer_tags;
--   ALTER TABLE customers DROP COLUMN contact_pref;
--   DELETE FROM schema_migrations WHERE version = 40;

ALTER TABLE customers
  ADD COLUMN contact_pref ENUM('any', 'phone', 'email', 'messenger', 'none') NOT NULL DEFAULT 'any' AFTER status;

CREATE TABLE customer_tags (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(40) NOT NULL,
  color VARCHAR(20) NOT NULL DEFAULT 'neutral',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_customer_tags_business_id (business_id, id),
  UNIQUE KEY uq_customer_tags_name (business_id, name),
  CONSTRAINT fk_customer_tags_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE customer_tag_links (
  business_id BIGINT UNSIGNED NOT NULL,
  customer_id BIGINT UNSIGNED NOT NULL,
  tag_id BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (business_id, customer_id, tag_id),
  CONSTRAINT fk_customer_tag_links_customer FOREIGN KEY (business_id, customer_id)
    REFERENCES customers (business_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_customer_tag_links_tag FOREIGN KEY (business_id, tag_id)
    REFERENCES customer_tags (business_id, id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE customer_segment_rules (
  business_id BIGINT UNSIGNED NOT NULL,
  vip_min_spend DECIMAL(12,2) UNSIGNED NOT NULL DEFAULT 10000.00,
  high_value_min_aov DECIMAL(12,2) UNSIGNED NOT NULL DEFAULT 2500.00,
  frequent_min_orders INT UNSIGNED NOT NULL DEFAULT 3,
  inactive_days INT UNSIGNED NOT NULL DEFAULT 60,
  updated_by_user_id BIGINT UNSIGNED NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (business_id),
  CONSTRAINT fk_segment_rules_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE RESTRICT,
  CONSTRAINT fk_segment_rules_user FOREIGN KEY (updated_by_user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE order_risk_reviews (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  order_id BIGINT UNSIGNED NOT NULL,
  risk_level ENUM('low', 'medium', 'high') NOT NULL DEFAULT 'low',
  reasons JSON NOT NULL,
  decision ENUM('pending', 'approved', 'flagged') NOT NULL DEFAULT 'pending',
  review_note VARCHAR(300) NULL,
  reviewed_by_user_id BIGINT UNSIGNED NULL,
  reviewed_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_order_risk_reviews_order (business_id, order_id),
  CONSTRAINT fk_order_risk_reviews_order FOREIGN KEY (business_id, order_id)
    REFERENCES orders (business_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_order_risk_reviews_user FOREIGN KEY (reviewed_by_user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
