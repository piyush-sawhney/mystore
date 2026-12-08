-- 0008_cross_domain_fks.sql
-- Deferred circular / forward composite foreign keys.

ALTER TABLE orders
    ADD CONSTRAINT orders_recurring_plan_fk
    FOREIGN KEY (merchant_id, recurring_plan_id)
    REFERENCES recurring_plans (merchant_id, id)
    ON DELETE SET NULL (recurring_plan_id);

ALTER TABLE catalog_stock_movements
    ADD CONSTRAINT catalog_stock_movements_order_fk
    FOREIGN KEY (merchant_id, reference_order_id)
    REFERENCES orders (merchant_id, id)
    ON DELETE RESTRICT;

ALTER TABLE customer_ledger_entries
    ADD CONSTRAINT customer_ledger_order_fk
    FOREIGN KEY (merchant_id, reference_order_id)
    REFERENCES orders (merchant_id, id)
    ON DELETE RESTRICT;

CREATE INDEX orders_recurring_plan_idx
    ON orders (merchant_id, recurring_plan_id)
    WHERE recurring_plan_id IS NOT NULL;
