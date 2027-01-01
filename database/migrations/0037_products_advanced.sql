-- NexOps AI 3.0 Phase 02: Advanced products & inventory (barcodes, size guides, bundles with
-- derived component stock, and storefront back-in-stock notifications).
-- Additive only: existing simple and variant products stay untouched.
--
-- Rollback after success:
--   DROP TABLE IF EXISTS back_in_stock_alerts;
--   DROP TABLE IF EXISTS product_bundle_items;
--   ALTER TABLE products DROP INDEX uq_products_business_barcode,
--     DROP COLUMN product_type, DROP COLUMN size_guide, DROP COLUMN barcode;
--   DELETE FROM schema_migrations WHERE version = 37;

ALTER TABLE products
  ADD COLUMN barcode VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER sku,
  ADD COLUMN size_guide VARCHAR(4000) NULL AFTER description,
  ADD COLUMN product_type ENUM('simple', 'bundle') NOT NULL DEFAULT 'simple' AFTER status,
  ADD UNIQUE KEY uq_products_business_barcode (business_id, barcode);

CREATE TABLE product_bundle_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  bundle_product_id BIGINT UNSIGNED NOT NULL,
  component_product_id BIGINT UNSIGNED NOT NULL,
  quantity INT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_bundle_component (business_id, bundle_product_id, component_product_id),
  KEY ix_bundle_component_lookup (business_id, component_product_id),
  CONSTRAINT fk_bundle_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE RESTRICT,
  CONSTRAINT fk_bundle_parent FOREIGN KEY (business_id, bundle_product_id)
    REFERENCES products (business_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_bundle_component FOREIGN KEY (business_id, component_product_id)
    REFERENCES products (business_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_bundle_qty CHECK (quantity > 0),
  CONSTRAINT ck_bundle_not_self CHECK (bundle_product_id <> component_product_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE back_in_stock_alerts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  email VARCHAR(254) NOT NULL,
  status ENUM('waiting', 'notified', 'cancelled') NOT NULL DEFAULT 'waiting',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  notified_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_restock_alert (business_id, product_id, email),
  KEY ix_restock_waiting (business_id, product_id, status),
  CONSTRAINT fk_restock_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE RESTRICT,
  CONSTRAINT fk_restock_product FOREIGN KEY (business_id, product_id)
    REFERENCES products (business_id, id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
