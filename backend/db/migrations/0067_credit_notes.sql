-- 0067_credit_notes.sql
--
-- A credited invoice keeps its number for audit; the credit note draws the
-- next number from the same GST-safe sequence (app.next_invoice_number), so
-- invoice and credit-note numbers can never collide. Cancelling an invoiced
-- order issues the credit note automatically.

ALTER TABLE orders ADD COLUMN IF NOT EXISTS credit_note_number text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS credited_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS orders_credit_note_number_idx
    ON orders (merchant_id, credit_note_number)
    WHERE credit_note_number IS NOT NULL;

-- Credit-note fields are the other post-invoice mutation the lock allows.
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
                - 'updated_at'
                - 'balance_due_paise') THEN
            RAISE EXCEPTION 'INVOICE_LOCKED';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
