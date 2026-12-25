-- 0056_order_status_simplification.sql
-- Order lifecycle collapses to requested / accepted / cancelled; payment
-- status to unpaid / partial / paid. accepted carries the old
-- confirmed/in_progress/completed row set (confirmed_at is stamped when an
-- order is accepted and doubles as the accepted-at timestamp).

ALTER TABLE orders DROP CONSTRAINT orders_order_status_check;
ALTER TABLE orders DROP CONSTRAINT orders_payment_status_check;

UPDATE orders SET order_status = 'accepted'
 WHERE order_status IN ('confirmed', 'in_progress', 'completed');
UPDATE orders SET order_status = 'cancelled'
 WHERE order_status IN ('declined', 'canceled');
UPDATE orders SET payment_status = 'paid'
 WHERE payment_status = 'overpaid';

ALTER TABLE orders ADD CONSTRAINT orders_order_status_check
    CHECK (order_status IN ('requested', 'accepted', 'cancelled'));
ALTER TABLE orders ADD CONSTRAINT orders_payment_status_check
    CHECK (payment_status IN ('unpaid', 'partial', 'paid'));

ALTER TABLE orders DROP CONSTRAINT orders_confirmed_at_required;
ALTER TABLE orders ADD CONSTRAINT orders_accepted_at_required
    CHECK (order_status <> 'accepted' OR confirmed_at IS NOT NULL);

ALTER TABLE orders DROP CONSTRAINT chk_orders_confirmed_pricing_finalized;
ALTER TABLE orders ADD CONSTRAINT chk_orders_confirmed_pricing_finalized
    CHECK (order_status <> 'accepted' OR has_unfinalized_pricing = false);

DROP INDEX idx_orders_customer_recency;
CREATE INDEX idx_orders_customer_recency
    ON orders (merchant_id, customer_id, created_at DESC)
    WHERE order_status <> 'cancelled';
