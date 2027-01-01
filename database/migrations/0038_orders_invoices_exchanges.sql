-- NexOps AI 3.0 Phase 03: Packed fulfillment state, invoice numbers, tax amount, and exchange
-- requests with evidence attachments. Additive and backward compatible.
--
-- Rollback after success:
--   ALTER TABLE order_requests DROP FOREIGN KEY fk_order_requests_replacement,
--     DROP COLUMN evidence_note, DROP COLUMN replacement_product_id,
--     MODIFY COLUMN kind ENUM('cancel', 'return') NOT NULL;
--   ALTER TABLE orders DROP INDEX uq_orders_business_invoice,
--     DROP COLUMN tax_amount, DROP COLUMN invoice_number,
--     MODIFY COLUMN status ENUM('pending','confirmed','processing','shipped','delivered','cancelled','returned') NOT NULL DEFAULT 'pending';
--   DELETE FROM schema_migrations WHERE version = 38;

ALTER TABLE orders
  MODIFY COLUMN status ENUM('pending', 'confirmed', 'processing', 'packed', 'shipped', 'delivered', 'cancelled', 'returned') NOT NULL DEFAULT 'pending',
  ADD COLUMN invoice_number VARCHAR(40) NULL AFTER order_number,
  ADD COLUMN tax_amount DECIMAL(12,2) UNSIGNED NOT NULL DEFAULT 0.00 AFTER delivery_fee,
  ADD UNIQUE KEY uq_orders_business_invoice (business_id, invoice_number);

ALTER TABLE order_requests
  MODIFY COLUMN kind ENUM('cancel', 'return', 'exchange') NOT NULL,
  ADD COLUMN replacement_product_id BIGINT UNSIGNED NULL AFTER note,
  ADD COLUMN evidence_note VARCHAR(500) NULL AFTER replacement_product_id,
  ADD CONSTRAINT fk_order_requests_replacement FOREIGN KEY (business_id, replacement_product_id)
    REFERENCES products (business_id, id) ON DELETE RESTRICT;
