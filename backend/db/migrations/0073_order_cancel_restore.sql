-- 0073_order_cancel_restore.sql
-- Remember what a cancellation changed so a mistaken cancellation can be
-- restored atomically. Existing cancelled rows keep NULL metadata and stay
-- non-restorable; only cancellations made after this migration record it.

ALTER TABLE orders
    ADD COLUMN cancelled_from_status text,
    ADD COLUMN cancelled_khata_paise bigint NOT NULL DEFAULT 0;

ALTER TABLE orders ADD CONSTRAINT orders_cancelled_from_status_check
    CHECK (cancelled_from_status IS NULL
           OR cancelled_from_status IN ('requested', 'accepted'));

ALTER TABLE orders ADD CONSTRAINT orders_cancelled_khata_paise_check
    CHECK (cancelled_khata_paise >= 0);

ALTER TABLE orders ADD CONSTRAINT orders_cancelled_metadata_only_when_cancelled
    CHECK (order_status = 'cancelled'
           OR (cancelled_from_status IS NULL AND cancelled_khata_paise = 0));

-- Cancelling an invoiced order writes the cancellation snapshot in the same
-- statement that changes order_status. Keep that legal post-invoice mutation
-- set in step with the new columns.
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
                - 'credit_note_number'
                - 'credited_at'
                - 'status_reason'
                - 'completed_at'
                - 'canceled_at'
                - 'cancelled_from_status'
                - 'cancelled_khata_paise'
                - 'billed_to_khata_paise'
                - 'updated_at'
                - 'balance_due_paise')
           IS DISTINCT FROM
           (to_jsonb(NEW)
                - 'order_status'
                - 'payment_status'
                - 'paid_paise'
                - 'customer_note'
                - 'credit_note_number'
                - 'credited_at'
                - 'status_reason'
                - 'completed_at'
                - 'canceled_at'
                - 'cancelled_from_status'
                - 'cancelled_khata_paise'
                - 'billed_to_khata_paise'
                - 'updated_at'
                - 'balance_due_paise') THEN
            RAISE EXCEPTION 'INVOICE_LOCKED';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

-- Cancelling an invoiced order also restores its stock, which writes only the
-- stock-tracking fields on order_items. Keep every price, quantity and item
-- snapshot immutable, while allowing that bookkeeping update.
CREATE OR REPLACE FUNCTION app.order_items_invoice_lock()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    locked_invoice varchar(40);
    target_merchant uuid;
    target_order uuid;
BEGIN
    target_merchant := COALESCE(NEW.merchant_id, OLD.merchant_id);
    target_order := COALESCE(NEW.order_id, OLD.order_id);

    SELECT invoice_number INTO locked_invoice
    FROM orders
    WHERE merchant_id = target_merchant AND id = target_order;

    IF locked_invoice IS NOT NULL THEN
        IF TG_OP = 'UPDATE'
           AND (to_jsonb(OLD)
                    - 'stock_deducted_qty'
                    - 'modifier_stock_deducted'
                    - 'updated_at')
               IS NOT DISTINCT FROM
               (to_jsonb(NEW)
                    - 'stock_deducted_qty'
                    - 'modifier_stock_deducted'
                    - 'updated_at') THEN
            RETURN NEW;
        END IF;
        RAISE EXCEPTION 'INVOICE_LOCKED';
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;
