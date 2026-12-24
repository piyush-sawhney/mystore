-- Enforce catalog pricing and make manual-payment retries UTR-idempotent.
CREATE OR REPLACE FUNCTION app.admin_record_manual_payment(
    p_merchant_id uuid,
    p_amount_paise bigint,
    p_plan_code text,
    p_billing_interval text,
    p_utr varchar,
    p_note varchar,
    p_admin_user_id uuid
)
RETURNS billing_invoices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    invoice_id uuid;
    provider_payment_id text;
    plan billing_plans%ROWTYPE;
    cfg platform_billing_config%ROWTYPE;
    existing billing_invoices%ROWTYPE;
    buyer_state char(2);
    taxable bigint;
    gst_total bigint;
    cgst bigint := 0;
    sgst bigint := 0;
    igst bigint := 0;
    seats integer;
    storage integer;
    result billing_invoices%ROWTYPE;
BEGIN
    IF NOT app.current_user_is_admin() THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    IF p_amount_paise IS NULL OR p_amount_paise <= 0
       OR p_utr IS NULL OR btrim(p_utr) = ''
       OR char_length(btrim(p_utr)) > 40 THEN
        RAISE EXCEPTION 'INVALID_PAYMENT';
    END IF;

    SELECT * INTO plan FROM billing_plans
     WHERE plan_code = p_plan_code
       AND billing_interval = p_billing_interval
       AND kind = 'base'
       AND is_active = true;
    IF plan.plan_code IS NULL THEN
        RAISE EXCEPTION 'PLAN_NOT_FOUND';
    END IF;
    IF p_amount_paise <> plan.base_price_paise THEN
        RAISE EXCEPTION 'PAYMENT_AMOUNT_MISMATCH';
    END IF;

    provider_payment_id := 'manual_' || btrim(p_utr);
    SELECT * INTO existing FROM billing_invoices
     WHERE razorpay_payment_id = provider_payment_id;
    IF existing.id IS NOT NULL THEN
        IF existing.merchant_id <> p_merchant_id
           OR existing.target_plan_code <> p_plan_code
           OR existing.target_interval <> p_billing_interval
           OR existing.gross_amount_paise <> p_amount_paise THEN
            RAISE EXCEPTION 'DUPLICATE_UTR';
        END IF;
        RETURN existing;
    END IF;

    SELECT * INTO cfg FROM platform_billing_config WHERE id;
    SELECT state_code INTO buyer_state FROM merchant_finance_profiles
     WHERE merchant_id = p_merchant_id;
    SELECT extra_staff_seats, extra_storage_packs INTO seats, storage
      FROM merchant_subscriptions WHERE merchant_id = p_merchant_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'MERCHANT_NOT_FOUND';
    END IF;

    IF cfg.is_gst_registered THEN
        taxable := round(p_amount_paise * 100.0 / 118.0)::bigint;
        gst_total := p_amount_paise - taxable;
        IF buyer_state IS NOT DISTINCT FROM cfg.platform_state_code
           OR buyer_state IS NULL THEN
            cgst := gst_total / 2;
            sgst := gst_total - cgst;
        ELSE
            igst := gst_total;
        END IF;
    ELSE
        taxable := p_amount_paise;
    END IF;

    invoice_id := uuidv7();
    INSERT INTO billing_invoices (
        id, merchant_id, payment_purpose, target_plan_code, target_interval,
        extra_seats_delta, total_extra_seats_snapshot, total_storage_packs_snapshot,
        status, gross_amount_paise, taxable_amount_paise, gst_rate_bps,
        cgst_paise, sgst_paise, igst_paise,
        subtotal_paise, credit_applied_paise, net_payable_paise,
        is_gst_invoice, base_plan_code, seats_purchased, storage_packs_purchased,
        buyer_state_code_snapshot, created_by, razorpay_payment_id, payment_method
    ) VALUES (
        invoice_id, p_merchant_id, 'plan_upgrade', p_plan_code, p_billing_interval,
        0, COALESCE(seats, 0), COALESCE(storage, 0),
        'pending', p_amount_paise, taxable,
        CASE WHEN cfg.is_gst_registered THEN 1800 ELSE 0 END,
        cgst, sgst, igst,
        p_amount_paise, 0, p_amount_paise,
        cfg.is_gst_registered, p_plan_code, 0, 0,
        buyer_state, p_admin_user_id, provider_payment_id, 'manual'
    );

    BEGIN
        result := app.settle_billing_invoice(invoice_id, provider_payment_id, 'manual');
        UPDATE billing_invoices
           SET payment_method = 'manual'
         WHERE id = invoice_id
        RETURNING * INTO result;
    EXCEPTION WHEN unique_violation THEN
        SELECT * INTO existing FROM billing_invoices
         WHERE razorpay_payment_id = provider_payment_id;
        IF existing.id IS NULL
           OR existing.merchant_id <> p_merchant_id
           OR existing.target_plan_code <> p_plan_code
           OR existing.target_interval <> p_billing_interval
           OR existing.gross_amount_paise <> p_amount_paise THEN
            RAISE EXCEPTION 'DUPLICATE_UTR';
        END IF;
        RETURN existing;
    END;

    RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION app.admin_record_manual_payment(uuid, bigint, text, text, varchar, varchar, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.admin_record_manual_payment(uuid, bigint, text, text, varchar, varchar, uuid) TO app_admin;

-- 0052 also refreshes the growth resolver so deployed databases receive the
-- corrected weekly-habit booking semantics.
CREATE OR REPLACE FUNCTION app.admin_growth_metrics()
RETURNS TABLE (cohort_size integer, activated integer, weekly_habit integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    WITH cohort AS (
        SELECT m.id, m.created_at
        FROM merchants m
        WHERE m.created_at >= now() - interval '90 days'
    ), scored AS (
        SELECT c.id,
               (SELECT count(*) FROM orders o
                 WHERE o.merchant_id = c.id
                   AND o.confirmed_at IS NOT NULL
                   AND o.confirmed_at <= c.created_at + interval '30 days'
               ) AS orders_30d
        FROM cohort c
    ), activated AS (
        SELECT id FROM scored WHERE orders_30d >= 10
    )
    SELECT (SELECT count(*)::integer FROM cohort),
           (SELECT count(*)::integer FROM activated),
           (SELECT count(*)::integer FROM activated a
             WHERE (
                (SELECT count(*) FROM orders o
                  WHERE o.merchant_id = a.id
                    AND o.confirmed_at IS NOT NULL
                    AND o.confirmed_at >= now() - interval '7 days')
                + (SELECT count(*) FROM slot_bookings b
                    WHERE b.merchant_id = a.id
                      AND b.created_at >= now() - interval '7 days'
                      AND b.booking_status IN ('confirmed', 'completed'))
             ) >= 3);
$$;

REVOKE ALL ON FUNCTION app.admin_growth_metrics() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.admin_growth_metrics() TO app_admin;
