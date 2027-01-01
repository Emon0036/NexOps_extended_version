-- NexOps AI 3.0 Phase 10: Supplier Management, Purchase Orders, Stock Receiving & Supplier Payments.
-- Additive only.
--
-- Rollback after success:
--   DROP TABLE IF EXISTS supplier_payments;
--   DROP TABLE IF EXISTS purchase_order_items;
--   DROP TABLE IF EXISTS purchase_orders;
--   DROP TABLE IF EXISTS suppliers;
--   DELETE FROM schema_migrations WHERE version = 44;

CREATE TABLE suppliers (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(160) NOT NULL,
  contact_name VARCHAR(120) NULL,
  phone VARCHAR(32) NULL,
  email VARCHAR(254) NULL,
  address VARCHAR(300) NULL,
  lead_time_days INT UNSIGNED NOT NULL DEFAULT 7,
  notes VARCHAR(1000) NULL,
  status ENUM('active', 'archived') NOT NULL DEFAULT 'active',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_suppliers_business_id (business_id, id),
  KEY ix_suppliers_business_status (business_id, status),
  CONSTRAINT fk_suppliers_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE purchase_orders (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  supplier_id BIGINT UNSIGNED NOT NULL,
  po_number VARCHAR(40) NOT NULL,
  status ENUM('draft', 'ordered', 'partially_received', 'received', 'returned', 'cancelled') NOT NULL DEFAULT 'draft',
  total_cost DECIMAL(12,2) UNSIGNED NOT NULL DEFAULT 0.00,
  paid_amount DECIMAL(12,2) UNSIGNED NOT NULL DEFAULT 0.00,
  expected_date DATE NULL,
  notes VARCHAR(1000) NULL,
  created_by_user_id BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_purchase_orders_business_id (business_id, id),
  UNIQUE KEY uq_purchase_orders_number (business_id, po_number),
  CONSTRAINT fk_po_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE RESTRICT,
  CONSTRAINT fk_po_supplier FOREIGN KEY (business_id, supplier_id)
    REFERENCES suppliers (business_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_po_user FOREIGN KEY (created_by_user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE purchase_order_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  purchase_order_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  quantity_ordered INT UNSIGNED NOT NULL,
  quantity_received INT UNSIGNED NOT NULL DEFAULT 0,
  unit_cost DECIMAL(12,2) UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  KEY ix_po_items_po (business_id, purchase_order_id),
  CONSTRAINT fk_po_items_po FOREIGN KEY (business_id, purchase_order_id)
    REFERENCES purchase_orders (business_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_po_items_product FOREIGN KEY (business_id, product_id)
    REFERENCES products (business_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_po_items_qty CHECK (quantity_ordered > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE supplier_payments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  supplier_id BIGINT UNSIGNED NOT NULL,
  purchase_order_id BIGINT UNSIGNED NULL,
  amount DECIMAL(12,2) UNSIGNED NOT NULL,
  method VARCHAR(40) NOT NULL DEFAULT 'bank',
  reference VARCHAR(120) NULL,
  paid_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  actor_user_id BIGINT UNSIGNED NULL,
  PRIMARY KEY (id),
  KEY ix_supplier_payments_supplier (business_id, supplier_id, id),
  CONSTRAINT fk_supplier_payments_supplier FOREIGN KEY (business_id, supplier_id)
    REFERENCES suppliers (business_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_supplier_payments_po FOREIGN KEY (business_id, purchase_order_id)
    REFERENCES purchase_orders (business_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_supplier_payments_actor FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
