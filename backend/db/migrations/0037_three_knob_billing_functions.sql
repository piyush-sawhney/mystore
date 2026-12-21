-- 0037_three_knob_billing_functions.sql
-- Owner-checked helpers for the billing flows. The workspace role cannot
-- UPDATE merchant_subscriptions directly (RLS + least-privilege grants), so
-- every subscription mutation goes through a SECURITY DEFINER function.

-- ---------------------------------------------------------------------------
-- Trial bonus: +N days once the merchant confirms the configured order count.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.grant_trial_bonus(p_merchant_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    bonus_days integer;
    bonus_orders integer;
    confirmed_count bigint;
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

    SELECT count(*) INTO confirmed_count
      FROM orders
     WHERE merchant_id = p_merchant_id
       AND confirmed_at IS NOT NULL
       AND order_status IN ('confirmed', 'in_progress', 'completed');

    IF confirmed_count >= bonus_orders THEN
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

-- ---------------------------------------------------------------------------
-- Settle an invoice (Razorpay webhook, admin bridge or the Rs 0 credit path).
-- ---------------------------------------------------------------------------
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
    credit_balance bigint;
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

    IF inv.credit_applied_paise > 0 THEN
        SELECT COALESCE(sum(delta_paise), 0) INTO credit_balance
          FROM billing_credit_ledger WHERE merchant_id = inv.merchant_id;
        IF credit_balance < inv.credit_applied_paise THEN
            RAISE EXCEPTION 'INSUFFICIENT_CREDITS';
        END IF;
        INSERT INTO billing_credit_ledger
            (merchant_id, delta_paise, source, invoice_id, note)
        VALUES
            (inv.merchant_id, -inv.credit_applied_paise, 'invoice_redemption',
             inv.id, 'Applied at checkout')
        ON CONFLICT DO NOTHING;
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

-- ---------------------------------------------------------------------------
-- Storage usage: exact sum of attached media (staging rows are reserved).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.refresh_storage_usage(p_merchant_id uuid)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    total bigint;
BEGIN
    IF app.access_mode() = 'workspace' THEN
        IF NOT EXISTS (
            SELECT 1 FROM merchant_members
            WHERE merchant_id = p_merchant_id
              AND user_id = app.current_user_id()
              AND is_active = true
        ) THEN
            RAISE EXCEPTION 'NOT_WORKSPACE_MEMBER';
        END IF;
    ELSIF app.access_mode() <> 'worker' THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;

    SELECT COALESCE(sum(size_bytes), 0) INTO total
      FROM catalog_item_media WHERE merchant_id = p_merchant_id;
    UPDATE merchants SET storage_bytes_used = total WHERE id = p_merchant_id;
    RETURN total;
END;
$$;

-- ---------------------------------------------------------------------------
-- Account deletion: owner request -> 15-day cool-off -> worker anonymisation.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.request_account_deletion(p_merchant_id uuid)
RETURNS merchants
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    result merchants%ROWTYPE;
BEGIN
    IF app.access_mode() <> 'workspace' OR NOT EXISTS (
        SELECT 1 FROM merchant_members
        WHERE merchant_id = p_merchant_id
          AND user_id = app.current_user_id()
          AND role = 'owner'
          AND is_active = true
    ) THEN
        RAISE EXCEPTION 'NOT_WORKSPACE_OWNER';
    END IF;
    UPDATE merchants
       SET deletion_requested_at = now(),
           deletion_scheduled_for = now() + interval '15 days',
           status = 'paused'
     WHERE id = p_merchant_id
     RETURNING * INTO result;
    UPDATE merchant_storefronts
       SET is_live = false, accepting_orders = false
     WHERE merchant_id = p_merchant_id;
    UPDATE merchant_subscriptions
       SET status = 'canceled', autopay_enabled = false
     WHERE merchant_id = p_merchant_id;
    RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION app.cancel_account_deletion(p_merchant_id uuid)
RETURNS merchants
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    result merchants%ROWTYPE;
BEGIN
    IF app.access_mode() <> 'workspace' OR NOT EXISTS (
        SELECT 1 FROM merchant_members
        WHERE merchant_id = p_merchant_id
          AND user_id = app.current_user_id()
          AND role = 'owner'
          AND is_active = true
    ) THEN
        RAISE EXCEPTION 'NOT_WORKSPACE_OWNER';
    END IF;
    UPDATE merchants
       SET deletion_requested_at = NULL,
           deletion_scheduled_for = NULL,
           status = 'active'
     WHERE id = p_merchant_id
     RETURNING * INTO result;
    UPDATE merchant_storefronts
       SET is_live = true
     WHERE merchant_id = p_merchant_id;
    RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION app.anonymize_merchant(p_merchant_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    owner record;
BEGIN
    IF app.access_mode() <> 'worker' THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM merchants
        WHERE id = p_merchant_id
          AND deletion_scheduled_for IS NOT NULL
          AND deletion_scheduled_for <= now()
    ) THEN
        RETURN;
    END IF;

    FOR owner IN
        SELECT user_id FROM merchant_members
        WHERE merchant_id = p_merchant_id AND role = 'owner'
    LOOP
        IF NOT EXISTS (
            SELECT 1 FROM merchant_members
            WHERE user_id = owner.user_id
              AND merchant_id <> p_merchant_id
              AND is_active = true
        ) THEN
            UPDATE users
               SET full_name = 'Deleted user',
                   primary_email = NULL,
                   primary_phone = NULL
             WHERE id = owner.user_id;
            UPDATE user_sessions SET revoked_at = now()
             WHERE user_id = owner.user_id AND revoked_at IS NULL;
            DELETE FROM push_subscriptions WHERE user_id = owner.user_id;
        END IF;
    END LOOP;

    UPDATE merchant_members
       SET is_active = false, deactivated_at = now()
     WHERE merchant_id = p_merchant_id AND is_active = true;

    UPDATE merchant_storefronts
       SET is_live = false,
           accepting_orders = false,
           whatsapp_number = '+910000000000',
           contact_name = NULL,
           tagline = NULL,
           logo_key = NULL,
           banner_key = NULL,
           pinned_notice = NULL,
           location_label = NULL,
           full_address = NULL,
           maps_url = NULL,
           address_display = '',
           links = '{}'::jsonb,
           description = NULL
     WHERE merchant_id = p_merchant_id;

    UPDATE customers
       SET name = 'Deleted customer',
           phone = NULL,
           email = NULL,
           address = NULL,
           notes = NULL,
           company_name = NULL,
           gstin = NULL,
           state_code = NULL,
           address_line1 = NULL,
           address_line2 = NULL,
           locality = NULL,
           city = NULL,
           state = NULL,
           pincode = NULL,
           blocked_reason = NULL
     WHERE merchant_id = p_merchant_id;

    UPDATE orders
       SET buyer_name = 'Deleted customer',
           buyer_phone = NULL,
           buyer_address = NULL,
           buyer_company_name = NULL,
           buyer_gstin = NULL
     WHERE merchant_id = p_merchant_id;

    UPDATE merchants
       SET display_name = 'Deleted shop', status = 'suspended'
     WHERE id = p_merchant_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- Founder-admin manual payment bridge (pilot shops while KYC is pending).
-- ---------------------------------------------------------------------------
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
    plan billing_plans%ROWTYPE;
    cfg platform_billing_config%ROWTYPE;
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
    IF p_amount_paise < 0 OR p_utr IS NULL OR btrim(p_utr) = '' THEN
        RAISE EXCEPTION 'INVALID_PAYMENT';
    END IF;

    SELECT * INTO plan FROM billing_plans
     WHERE plan_code = p_plan_code AND billing_interval = p_billing_interval
       AND kind = 'base' AND is_active = true;
    IF plan.plan_code IS NULL THEN
        RAISE EXCEPTION 'PLAN_NOT_FOUND';
    END IF;
    SELECT * INTO cfg FROM platform_billing_config WHERE id;
    SELECT state_code INTO buyer_state FROM merchant_finance_profiles
     WHERE merchant_id = p_merchant_id;
    SELECT extra_staff_seats, extra_storage_packs INTO seats, storage
      FROM merchant_subscriptions WHERE merchant_id = p_merchant_id;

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
        buyer_state_code_snapshot, created_by
    ) VALUES (
        invoice_id, p_merchant_id, 'plan_upgrade', p_plan_code, p_billing_interval,
        0, COALESCE(seats, 0), COALESCE(storage, 0),
        'pending', p_amount_paise, taxable,
        CASE WHEN cfg.is_gst_registered THEN 1800 ELSE 0 END,
        cgst, sgst, igst,
        p_amount_paise, 0, p_amount_paise,
        cfg.is_gst_registered, p_plan_code, 0, 0,
        buyer_state, p_admin_user_id
    );

    result := app.settle_billing_invoice(
        invoice_id, 'manual_' || btrim(p_utr), 'manual');
    UPDATE billing_invoices
       SET payment_method = 'manual'
     WHERE id = invoice_id
     RETURNING * INTO result;
    RETURN result;
END;
$$;

-- ---------------------------------------------------------------------------
-- Grants.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION app.grant_trial_bonus(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.settle_billing_invoice(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.refresh_storage_usage(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.request_account_deletion(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.cancel_account_deletion(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.anonymize_merchant(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.admin_record_manual_payment(uuid, bigint, text, text, varchar, varchar, uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION app.grant_trial_bonus(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.settle_billing_invoice(uuid, text, text) TO app_runtime, app_worker, app_admin;
GRANT EXECUTE ON FUNCTION app.refresh_storage_usage(uuid) TO app_runtime, app_worker;
GRANT EXECUTE ON FUNCTION app.request_account_deletion(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.cancel_account_deletion(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.anonymize_merchant(uuid) TO app_worker;
GRANT EXECUTE ON FUNCTION app.admin_record_manual_payment(uuid, bigint, text, text, varchar, varchar, uuid) TO app_admin;

-- Worker needs to see referral/credit context for hold release.
GRANT SELECT ON merchants TO app_worker;
GRANT SELECT ON merchant_storefronts TO app_worker;
GRANT UPDATE (storage_bytes_used) ON merchants TO app_runtime;
