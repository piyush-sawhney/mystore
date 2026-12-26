-- 0066_two_notes.sql
--
-- Exactly two merchant notes app-wide: the per-order Order Note
-- (orders.customer_note) and the per-customer Customer Note (internal)
-- (customers.notes). The pinned customer note and the order-scoped internal
-- note are folded into those two, then dropped.

UPDATE customers
SET notes = CASE
        WHEN notes IS NULL OR btrim(notes) = '' THEN pinned_note
        ELSE notes || E'\n' || pinned_note
    END
WHERE pinned_note IS NOT NULL AND btrim(pinned_note) <> '';

UPDATE orders
SET customer_note = CASE
        WHEN customer_note IS NULL OR btrim(customer_note) = '' THEN internal_note
        ELSE customer_note || E'\n' || internal_note
    END
WHERE internal_note IS NOT NULL AND btrim(internal_note) <> '';

-- Post-invoice immutability now exempts the Order Note instead of the
-- dropped internal_note column.
CREATE OR REPLACE FUNCTION app.orders_invoice_lock()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF OLD.invoice_number IS NOT NULL THEN
        IF (to_jsonb(OLD)
                - 'order_status'
                - 'payment_status'
                - 'paid_paise'
                - 'customer_note'
                - 'status_reason'
                - 'completed_at'
                - 'canceled_at'
                - 'updated_at'
                - 'balance_due_paise')
           IS DISTINCT FROM
           (to_jsonb(NEW)
                - 'order_status'
                - 'payment_status'
                - 'paid_paise'
                - 'customer_note'
                - 'status_reason'
                - 'completed_at'
                - 'canceled_at'
                - 'updated_at'
                - 'balance_due_paise') THEN
            RAISE EXCEPTION 'INVOICE_LOCKED';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

ALTER TABLE customers DROP COLUMN IF EXISTS pinned_note;
ALTER TABLE orders DROP COLUMN IF EXISTS internal_note;
