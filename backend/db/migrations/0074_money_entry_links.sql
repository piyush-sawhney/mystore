-- 0074_money_entry_links.sql
-- Expenses can optionally be linked to an order and/or a customer so an order
-- can reconcile its money-out entries. Links are metadata only: they never
-- change cashflow or profit totals. Composite FKs mirror tasks_customer_fk /
-- tasks_order_fk so a link can never point at another merchant's row.

ALTER TABLE money_entries
    ADD COLUMN order_id uuid,
    ADD COLUMN customer_id uuid;

ALTER TABLE money_entries
    ADD CONSTRAINT money_entries_order_fk
        FOREIGN KEY (merchant_id, order_id)
        REFERENCES orders (merchant_id, id)
        ON DELETE SET NULL (order_id),
    ADD CONSTRAINT money_entries_customer_fk
        FOREIGN KEY (merchant_id, customer_id)
        REFERENCES customers (merchant_id, id)
        ON DELETE SET NULL (customer_id);

CREATE INDEX money_entries_order_idx
    ON money_entries (merchant_id, order_id)
    WHERE order_id IS NOT NULL;

CREATE INDEX money_entries_customer_idx
    ON money_entries (merchant_id, customer_id)
    WHERE customer_id IS NOT NULL;
