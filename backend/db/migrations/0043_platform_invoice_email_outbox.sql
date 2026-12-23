-- 0043_platform_invoice_email_outbox.sql
-- Queue one receipt email whenever an invoice becomes paid. The worker's
-- invoice_deliveries job drains the outbox through SMTP (app/email.py).
--
-- The trigger function is SECURITY DEFINER because billing_invoice_deliveries
-- is FORCE RLS and the settling role (app_runtime or app_worker) has no INSERT
-- policy on it.

CREATE OR REPLACE FUNCTION app.queue_platform_invoice_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    v_email text;
BEGIN
    IF NEW.status <> 'paid' OR OLD.status = 'paid' THEN
        RETURN NEW;
    END IF;

    SELECT u.primary_email
      INTO v_email
      FROM merchant_members mm
      JOIN users u ON u.id = mm.user_id
     WHERE mm.merchant_id = NEW.merchant_id
       AND mm.role = 'owner'
       AND mm.is_active = true
       AND u.primary_email IS NOT NULL
     ORDER BY mm.id
     LIMIT 1;

    IF v_email IS NOT NULL THEN
        INSERT INTO billing_invoice_deliveries (invoice_id, channel, recipient_email)
        VALUES (NEW.id, 'email', v_email)
        ON CONFLICT (invoice_id, channel) DO NOTHING;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS billing_invoices_queue_email ON billing_invoices;
CREATE TRIGGER billing_invoices_queue_email
    AFTER UPDATE OF status ON billing_invoices
    FOR EACH ROW
    EXECUTE FUNCTION app.queue_platform_invoice_email();

REVOKE ALL ON FUNCTION app.queue_platform_invoice_email() FROM PUBLIC;
