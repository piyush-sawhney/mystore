-- 0072_order_completed_status.sql
-- Restore "completed" as a merchant-only fulfilment milestone. Payment and
-- invoicing stay independent: a completed order may be unpaid, and an invoice
-- may be issued before or after completion.

ALTER TABLE orders DROP CONSTRAINT orders_order_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_order_status_check
    CHECK (order_status IN ('requested', 'accepted', 'completed', 'cancelled'));

ALTER TABLE orders DROP CONSTRAINT orders_accepted_at_required;
ALTER TABLE orders ADD CONSTRAINT orders_accepted_at_required
    CHECK (order_status NOT IN ('accepted', 'completed') OR accepted_at IS NOT NULL);

ALTER TABLE orders ADD CONSTRAINT orders_completed_at_required
    CHECK (order_status <> 'completed' OR completed_at IS NOT NULL);

ALTER TABLE orders DROP CONSTRAINT chk_orders_accepted_pricing_finalized;
ALTER TABLE orders ADD CONSTRAINT chk_orders_accepted_pricing_finalized
    CHECK (order_status NOT IN ('accepted', 'completed') OR has_unfinalized_pricing = false);

-- Keep the database-side guards in step with the fourth status.
CREATE OR REPLACE FUNCTION app.enforce_order_pricing_finalized()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.order_status IN ('accepted', 'completed') THEN
        IF EXISTS (
            SELECT 1
              FROM order_items oi
             WHERE oi.merchant_id = NEW.merchant_id
               AND oi.order_id = NEW.id
               AND (oi.is_price_finalized = false OR oi.unit_price_paise IS NULL)
        ) THEN
            RAISE EXCEPTION 'ORDER_PRICE_FINALIZATION_REQUIRED: All variable or ask-price items must have a finalized unit price before accepting order %', NEW.id
                USING ERRCODE = '23514';
        END IF;

        NEW.has_unfinalized_pricing := false;
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app.block_unfinalized_item_on_confirmed_order()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_order_status text;
BEGIN
    IF NEW.is_price_finalized = false OR NEW.unit_price_paise IS NULL THEN
        SELECT order_status INTO v_order_status
          FROM orders
         WHERE merchant_id = NEW.merchant_id
           AND id = NEW.order_id;

        IF v_order_status IN ('accepted', 'completed') THEN
            RAISE EXCEPTION 'ORDER_ITEM_MUST_BE_FINALIZED: Cannot attach unfinalized pricing to order % in status %', NEW.order_id, v_order_status
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

-- Trial bonus progress and plan limits count every order that was accepted,
-- whether still in fulfilment or already completed.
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
       AND order_status IN ('accepted', 'completed')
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

CREATE OR REPLACE FUNCTION app.admin_quarterly_accepted_orders()
RETURNS TABLE (merchant_id uuid, quarterly_accepted_orders bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT o.merchant_id, count(*)
    FROM orders o
    WHERE o.order_status IN ('accepted', 'completed')
      AND o.accepted_at >= date_trunc('quarter', now() AT TIME ZONE 'Asia/Kolkata')
                                   AT TIME ZONE 'Asia/Kolkata'
    GROUP BY o.merchant_id;
$$;

CREATE OR REPLACE FUNCTION app.admin_platform_stats()
RETURNS TABLE (
    shops_total bigint,
    shops_active bigint,
    shops_suspended bigint,
    shops_new_30d bigint,
    trial_shops bigint,
    micro_shops bigint,
    base_qtr_shops bigint,
    base_yr_shops bigint,
    paying_shops bigint,
    trialing_shops bigint,
    grace_period_shops bigint,
    trials_ending_7d bigint,
    orders_total bigint,
    gmv_total_paise bigint,
    active_items bigint,
    revenue_30d_paise bigint,
    revenue_total_paise bigint,
    mrr_paise bigint,
    renewals_ending_7d bigint,
    near_cap_shops bigint,
    dormant_shops bigint,
    shops_new_7d bigint,
    shops_new_90d bigint,
    trials_ending_24h bigint,
    trials_ending_30d bigint,
    comped_shops bigint,
    overridden_shops bigint,
    active_shops_7d bigint,
    active_shops_30d bigint,
    storage_used_bytes_total bigint,
    snapshot_last_updated_at timestamptz,
    stale_snapshot_shops bigint,
    arr_paise bigint,
    revenue_this_month_paise bigint,
    manual_revenue_30d_paise bigint,
    online_revenue_30d_paise bigint,
    refunded_amount_paise bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT
        (SELECT count(*) FROM merchants),
        (SELECT count(*) FROM merchants WHERE status = 'active'),
        (SELECT count(*) FROM merchants WHERE status = 'suspended'),
        (SELECT count(*) FROM merchants WHERE created_at >= now() - interval '30 days'),
        (SELECT count(*) FROM merchant_subscriptions WHERE plan_code = 'trial_90_plus_90'),
        (SELECT count(*) FROM merchant_subscriptions WHERE plan_code = 'micro_free'),
        (SELECT count(*) FROM merchant_subscriptions WHERE plan_code = 'base_qtr_v1'),
        (SELECT count(*) FROM merchant_subscriptions WHERE plan_code = 'base_yr_v1'),
        (SELECT count(*) FROM merchant_subscriptions
          WHERE plan_code IN ('base_qtr_v1', 'base_yr_v1') AND status = 'active'),
        (SELECT count(*) FROM merchant_subscriptions WHERE status = 'trialing'),
        (SELECT count(*) FROM merchant_subscriptions WHERE status = 'grace_period'),
        (SELECT count(*) FROM merchant_subscriptions
          WHERE status = 'trialing'
            AND trial_ends_at BETWEEN now() AND now() + interval '7 days'),
        (SELECT COALESCE(sum(orders_accepted_total), 0) FROM merchant_usage_snapshots),
        (SELECT COALESCE(sum(gmv_paise_total), 0) FROM merchant_usage_snapshots),
        (SELECT COALESCE(sum(active_items), 0) FROM merchant_usage_snapshots),
        (SELECT COALESCE(sum(gross_amount_paise), 0) FROM billing_invoices
          WHERE status = 'paid'
            AND COALESCE(paid_at, created_at) >= now() - interval '30 days'),
        (SELECT COALESCE(sum(gross_amount_paise), 0) FROM billing_invoices
          WHERE status = 'paid'),
        (SELECT COALESCE(sum(p.base_price_paise * 30.0 / p.period_days), 0)::bigint
           FROM merchant_subscriptions s
           JOIN billing_plans p
             ON p.plan_code = s.plan_code
            AND p.billing_interval = s.billing_interval
          WHERE s.plan_code IN ('base_qtr_v1', 'base_yr_v1')
            AND s.status = 'active'
            AND s.current_period_end > now()),
        (SELECT count(*) FROM merchant_subscriptions
          WHERE plan_code IN ('base_qtr_v1', 'base_yr_v1')
            AND status = 'active'
            AND current_period_end BETWEEN now() AND now() + interval '7 days'),
        (SELECT count(*) FROM merchant_subscriptions s
          WHERE s.plan_code = 'micro_free'
            AND (SELECT count(*) FROM orders o
                  WHERE o.merchant_id = s.merchant_id
                    AND o.order_status IN ('accepted', 'completed')
                    AND o.accepted_at >= date_trunc('quarter', now() AT TIME ZONE 'Asia/Kolkata')
                                        AT TIME ZONE 'Asia/Kolkata')
                >= GREATEST(
                    (SELECT micro_free_order_cap FROM platform_billing_config WHERE id) - 2,
                    1
                )),
        (SELECT count(*) FROM merchant_usage_snapshots u
          WHERE u.orders_accepted_total >= 10
            AND u.last_order_at < now() - interval '30 days'),
        (SELECT count(*) FROM merchants WHERE created_at >= now() - interval '7 days'),
        (SELECT count(*) FROM merchants WHERE created_at >= now() - interval '90 days'),
        (SELECT count(*) FROM merchant_subscriptions
          WHERE status = 'trialing'
            AND trial_ends_at BETWEEN now() AND now() + interval '24 hours'),
        (SELECT count(*) FROM merchant_subscriptions
          WHERE status = 'trialing'
            AND trial_ends_at BETWEEN now() AND now() + interval '30 days'),
        (SELECT count(*) FROM merchant_subscriptions
          WHERE comp_until IS NOT NULL AND comp_until > now()),
        (SELECT count(*) FROM merchant_subscriptions s
          WHERE s.plan_limits IS NOT NULL
            AND jsonb_typeof(s.plan_limits) = 'object'
            AND EXISTS (
                SELECT 1 FROM jsonb_object_keys(s.plan_limits) AS k
                WHERE k NOT IN (
                    'gst_invoicing', 'cost_price', 'message_templates_edit',
                    'recurring_bills', 'money_tasks'
                )
            )),
        (SELECT count(*) FROM merchant_usage_snapshots
          WHERE last_order_at >= now() - interval '7 days'),
        (SELECT count(*) FROM merchant_usage_snapshots
          WHERE last_order_at >= now() - interval '30 days'),
        (SELECT COALESCE(sum(storage_bytes_used), 0) FROM merchants),
        (SELECT max(updated_at) FROM merchant_usage_snapshots),
        (SELECT count(*) FROM merchant_usage_snapshots
          WHERE updated_at < now() - interval '1 hour'),
        (SELECT COALESCE(sum(p.base_price_paise * 30.0 / p.period_days), 0)::bigint * 12
           FROM merchant_subscriptions s
           JOIN billing_plans p
             ON p.plan_code = s.plan_code
            AND p.billing_interval = s.billing_interval
          WHERE s.plan_code IN ('base_qtr_v1', 'base_yr_v1')
            AND s.status = 'active'
            AND s.current_period_end > now()),
        (SELECT COALESCE(sum(gross_amount_paise), 0) FROM billing_invoices
          WHERE status = 'paid'
            AND COALESCE(paid_at, created_at) >= date_trunc('month', now())),
        (SELECT COALESCE(sum(gross_amount_paise), 0) FROM billing_invoices
          WHERE status = 'paid'
            AND COALESCE(payment_method, '') = 'manual'
            AND COALESCE(paid_at, created_at) >= now() - interval '30 days'),
        (SELECT COALESCE(sum(gross_amount_paise), 0) FROM billing_invoices
          WHERE status = 'paid'
            AND COALESCE(payment_method, '') <> 'manual'
            AND COALESCE(paid_at, created_at) >= now() - interval '30 days'),
        (SELECT COALESCE(sum(gross_amount_paise), 0) FROM billing_invoices
          WHERE status = 'refunded');
$$;

CREATE OR REPLACE FUNCTION app.admin_merchant_usage(p_merchant_id uuid)
RETURNS TABLE (
    seats_active bigint,
    storage_bytes_used bigint,
    quarterly_accepted_orders bigint,
    orders_accepted_30d bigint,
    invoices_paid_count bigint,
    invoices_paid_paise bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT
        (SELECT count(*) FROM merchant_members mm
          WHERE mm.merchant_id = p_merchant_id AND mm.is_active = true),
        (SELECT COALESCE(storage_bytes_used, 0) FROM merchants WHERE id = p_merchant_id),
        (SELECT count(*) FROM orders o
          WHERE o.merchant_id = p_merchant_id
            AND o.order_status IN ('accepted', 'completed')
            AND o.accepted_at >= date_trunc('quarter', now() AT TIME ZONE 'Asia/Kolkata')
                                AT TIME ZONE 'Asia/Kolkata'),
        (SELECT count(*) FROM orders o
          WHERE o.merchant_id = p_merchant_id
            AND o.accepted_at IS NOT NULL
            AND o.accepted_at >= now() - interval '30 days'),
        (SELECT count(*) FROM billing_invoices bi
          WHERE bi.merchant_id = p_merchant_id AND bi.status = 'paid'),
        (SELECT COALESCE(sum(gross_amount_paise), 0) FROM billing_invoices bi
          WHERE bi.merchant_id = p_merchant_id AND bi.status = 'paid');
$$;
