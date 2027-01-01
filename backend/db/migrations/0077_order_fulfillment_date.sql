-- 0077_order_fulfillment_date.sql
-- One delivery/pickup date for the whole order (separate from per-item preferred_date).

ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS fulfillment_date date;
