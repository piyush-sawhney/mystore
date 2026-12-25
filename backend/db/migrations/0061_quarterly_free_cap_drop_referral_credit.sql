-- 0061_quarterly_free_cap_drop_referral_credit.sql
--
-- The free plan's accepted-order cap and the trial bonus now run on a
-- calendar-quarter window (was monthly): 10 accepted orders per quarter is
-- free forever, and crossing 10 accepted orders within the trial quarter
-- grants the one-time +90 days. The referral-credit system (attribution,
-- holds, credit ledger, checkout redemption) is removed altogether;
-- platform billing is now plain paid plans plus seat/storage add-ons.

UPDATE billing_plans
   SET default_limits = (default_limits - 'max_monthly_accepted_orders')
       || jsonb_build_object(
           'max_quarterly_accepted_orders',
           default_limits -> 'max_monthly_accepted_orders')
 WHERE default_limits ? 'max_monthly_accepted_orders';

UPDATE merchant_subscriptions
   SET plan_limits = (plan_limits - 'max_monthly_accepted_orders')
       || jsonb_build_object(
           'max_quarterly_accepted_orders',
           plan_limits -> 'max_monthly_accepted_orders')
 WHERE plan_limits IS NOT NULL
   AND plan_limits ? 'max_monthly_accepted_orders';

CREATE OR REPLACE FUNCTION app.grant_trial_bonus(p_merchant_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    bonus_days integer;
    bonus_orders integer;
    accepted_count bigint;
BEGIN
    IF app.access_mode() <> 'workspace' THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM merchant_members
        WHERE merchant_id = p_merchant_id
          AND user_id = app.current_user_id()
          AND is_active = true
    ) THEN
        RAISE EXCEPTION 'NOT_WORKSPACE_MEMBER';
    END IF;

    SELECT trial_bonus_days, trial_bonus_orders
      INTO bonus_days, bonus_orders
      FROM platform_billing_config WHERE id;

    SELECT count(*) INTO accepted_count
      FROM orders
     WHERE merchant_id = p_merchant_id
       AND accepted_at IS NOT NULL
       AND order_status = 'accepted'
       AND accepted_at >= date_trunc('quarter', now() AT TIME ZONE 'Asia/Kolkata')
                           AT TIME ZONE 'Asia/Kolkata';

    IF accepted_count >= bonus_orders THEN
        UPDATE merchant_subscriptions
           SET trial_ends_at = GREATEST(trial_ends_at, now())
                               + make_interval(days => bonus_days),
               trial_bonus_granted_at = now()
         WHERE merchant_id = p_merchant_id
           AND plan_code = 'trial_90_plus_90'
           AND trial_bonus_granted_at IS NULL;
    END IF;
END;
$$;


-- Recreated without the credit-redemption branch (latest definitions were
-- in 0037 and 0052; copied here with only the credit pieces removed).
CREATE OR REPLACE FUNCTION app.settle_billing_invoice(
    p_invoice_id uuid,
    p_razorpay_payment_id text DEFAULT NULL,
    p_payment_method text DEFAULT NULL
)
RETURNS billing_invoices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    inv billing_invoices%ROWTYPE;
    plan billing_plans%ROWTYPE;
    new_start timestamptz;
    new_end timestamptz;
BEGIN
    IF app.access_mode() = 'workspace' THEN
        IF NOT EXISTS (
            SELECT 1 FROM merchant_members
            WHERE merchant_id = app.current_merchant_id()
              AND user_id = app.current_user_id()
              AND role = 'owner'
              AND is_active = true
        ) THEN
            RAISE EXCEPTION 'NOT_WORKSPACE_OWNER';
        END IF;
    ELSIF app.access_mode() <> 'worker' AND NOT app.current_user_is_admin() THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;

    SELECT * INTO inv FROM billing_invoices WHERE id = p_invoice_id FOR UPDATE;
    IF inv.id IS NULL THEN
        RAISE EXCEPTION 'INVOICE_NOT_FOUND';
    END IF;
    IF inv.status = 'paid' THEN
        RETURN inv;
    END IF;
    IF inv.status <> 'pending' THEN
        RAISE EXCEPTION 'INVOICE_NOT_PENDING';
    END IF;

    SELECT * INTO plan FROM billing_plans
     WHERE plan_code = inv.target_plan_code
       AND billing_interval = inv.target_interval;
    IF plan.plan_code IS NULL THEN
        RAISE EXCEPTION 'PLAN_NOT_FOUND';
    END IF;

    IF inv.payment_purpose IN ('plan_upgrade', 'plan_renewal') THEN
        SELECT GREATEST(now(), COALESCE(current_period_end, now()))
          INTO new_start
          FROM merchant_subscriptions WHERE merchant_id = inv.merchant_id;
        IF new_start IS NULL THEN
            RAISE EXCEPTION 'SUBSCRIPTION_NOT_FOUND';
        END IF;
        new_end := new_start + make_interval(days => plan.period_days);
        UPDATE merchant_subscriptions
           SET plan_code = inv.target_plan_code,
               billing_interval = inv.target_interval,
               status = 'active',
               plan_price_paise = plan.base_price_paise,
               current_period_start = new_start,
               current_period_end = new_end,
               grace_until = new_end + interval '7 days',
               extra_staff_seats = inv.total_extra_seats_snapshot,
               extra_storage_packs = inv.total_storage_packs_snapshot,
               scheduled_extra_staff_seats = NULL
         WHERE merchant_id = inv.merchant_id;
    ELSE
        SELECT current_period_start, current_period_end
          INTO new_start, new_end
          FROM merchant_subscriptions WHERE merchant_id = inv.merchant_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'SUBSCRIPTION_NOT_FOUND';
        END IF;
        UPDATE merchant_subscriptions
           SET extra_staff_seats = inv.total_extra_seats_snapshot,
               extra_storage_packs = inv.total_storage_packs_snapshot
         WHERE merchant_id = inv.merchant_id;
    END IF;

    UPDATE billing_invoices
       SET status = 'paid',
           captured_at = now(),
           paid_at = now(),
           razorpay_payment_id = COALESCE(p_razorpay_payment_id, razorpay_payment_id),
           payment_method = COALESCE(p_payment_method, payment_method),
           platform_invoice_number = COALESCE(
               platform_invoice_number, app.next_platform_invoice_number()),
           period_granted_start = new_start,
           period_granted_end = new_end
     WHERE id = inv.id
     RETURNING * INTO inv;

    RETURN inv;
END;
$$;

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
        subtotal_paise, net_payable_paise,
        is_gst_invoice, base_plan_code, seats_purchased, storage_packs_purchased,
        buyer_state_code_snapshot, created_by, razorpay_payment_id, payment_method
    ) VALUES (
        invoice_id, p_merchant_id, 'plan_upgrade', p_plan_code, p_billing_interval,
        0, COALESCE(seats, 0), COALESCE(storage, 0),
        'pending', p_amount_paise, taxable,
        CASE WHEN cfg.is_gst_registered THEN 1800 ELSE 0 END,
        cgst, sgst, igst,
        p_amount_paise, p_amount_paise,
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

ALTER TABLE billing_invoices
    DROP CONSTRAINT billing_invoices_amounts_exact;

ALTER TABLE billing_invoices
    DROP COLUMN credit_applied_paise;

ALTER TABLE billing_invoices
    ADD CONSTRAINT billing_invoices_amounts_exact
    CHECK (net_payable_paise = gross_amount_paise);

DROP TABLE billing_credit_ledger;
DROP TABLE referral_rewards;
DROP FUNCTION app.count_referred_merchants(uuid);

ALTER TABLE merchants
    DROP COLUMN referred_by_merchant_id;

ALTER TABLE platform_billing_config
    DROP COLUMN referral_credit_paise,
    DROP COLUMN referral_hold_days;
