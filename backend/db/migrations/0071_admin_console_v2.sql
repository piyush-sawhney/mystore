-- 0071_admin_console_v2.sql
--
-- Founder console v2: richer platform metrics (growth, revenue mix, comps /
-- overrides, activity, storage, snapshot freshness), a parameterised daily
-- series, per-shop usage aggregates, direct plan-change / override-reset /
-- credit-adjustment actions, and a platform-admin directory for audit actor
-- labels.
--
-- Every aggregate across tenant tables stays inside a SECURITY DEFINER
-- function (never rows), so app_admin keeps its least-privilege grants - no
-- customer, Khata, order or catalog access (see 0047/0049/0062/0069).
-- Every mutating function re-checks the admin flag itself.

-- ---------------------------------------------------------------------------
-- 1. Audit request context + recent auth-event index.
-- ---------------------------------------------------------------------------
ALTER TABLE admin_audit_log
    ADD COLUMN IF NOT EXISTS actor_ip inet,
    ADD COLUMN IF NOT EXISTS actor_user_agent text;

CREATE INDEX IF NOT EXISTS auth_events_created_idx
    ON auth_events (created_at DESC, id DESC);

-- ---------------------------------------------------------------------------
-- 1b. Platform credit ledger (removed in 0061; kept for founder adjustments).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS billing_credit_ledger (
    id           uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id  uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    delta_paise bigint NOT NULL CHECK (delta_paise <> 0),
    source       text NOT NULL CHECK (source IN ('admin_adjustment')),
    note         varchar(240),
    created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS billing_credit_ledger_merchant_idx
    ON billing_credit_ledger (merchant_id, created_at DESC, id DESC);

ALTER TABLE billing_credit_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_credit_ledger FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'billing_credit_ledger'
          AND policyname = 'billing_credit_ledger_migrator_full'
    ) THEN
        CREATE POLICY billing_credit_ledger_migrator_full ON billing_credit_ledger
            FOR ALL USING (current_user = 'app_migrator')
            WITH CHECK (current_user = 'app_migrator');
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'billing_credit_ledger'
          AND policyname = 'billing_credit_ledger_admin_select'
    ) THEN
        CREATE POLICY billing_credit_ledger_admin_select ON billing_credit_ledger
            FOR SELECT USING (app.current_user_is_admin());
    END IF;
END;
$$;

GRANT SELECT ON billing_credit_ledger TO app_admin;

-- ---------------------------------------------------------------------------
-- 2. Platform KPIs (superset of 0062; existing columns keep their order).
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS app.admin_platform_stats();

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
                    AND o.order_status = 'accepted'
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

-- ---------------------------------------------------------------------------
-- 3. Daily series over a caller-chosen window (7-365 days, default 60).
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS app.admin_daily_series();

CREATE OR REPLACE FUNCTION app.admin_daily_series(p_days integer DEFAULT 60)
RETURNS TABLE (day date, new_shops bigint, revenue_paise bigint, orders bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    WITH bounds AS (
        SELECT LEAST(GREATEST(COALESCE(p_days, 60), 1), 365) AS span
    ),
    days AS (
        SELECT generate_series(
                   current_date - (b.span - 1),
                   current_date,
                   interval '1 day'
               )::date AS day
        FROM bounds b
    ),
    shop_stats AS (
        SELECT created_at::date AS day, count(*) AS c
        FROM merchants
        WHERE created_at >= current_date - (SELECT span - 1 FROM bounds)
        GROUP BY 1
    ),
    revenue_stats AS (
        SELECT COALESCE(paid_at, created_at)::date AS day, sum(gross_amount_paise) AS amount
        FROM billing_invoices
        WHERE status = 'paid'
          AND COALESCE(paid_at, created_at) >= current_date - (SELECT span - 1 FROM bounds)
        GROUP BY 1
    ),
    order_stats AS (
        SELECT accepted_at::date AS day, count(*) AS c
        FROM orders
        WHERE accepted_at >= current_date - (SELECT span - 1 FROM bounds)
        GROUP BY 1
    )
    SELECT d.day,
           COALESCE(s.c, 0),
           COALESCE(r.amount, 0),
           COALESCE(o.c, 0)
    FROM days d
    LEFT JOIN shop_stats s USING (day)
    LEFT JOIN revenue_stats r USING (day)
    LEFT JOIN order_stats o USING (day)
    ORDER BY d.day;
$$;

-- ---------------------------------------------------------------------------
-- 4. Per-shop usage aggregates for the shop detail screen.
-- ---------------------------------------------------------------------------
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
            AND o.order_status = 'accepted'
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

-- ---------------------------------------------------------------------------
-- 5. Direct plan change (override, no invoice), override reset, credit adjust.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.admin_set_subscription_plan(
    p_merchant_id uuid,
    p_plan_code text,
    p_period_end timestamptz
)
RETURNS merchant_subscriptions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    result merchant_subscriptions%ROWTYPE;
    v_interval text;
    v_status text;
    v_price bigint := 0;
    v_period_end timestamptz := p_period_end;
BEGIN
    IF NOT app.current_user_is_admin() THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    IF p_plan_code NOT IN (
        'trial_90_plus_90', 'micro_free', 'base_qtr_v1', 'base_yr_v1'
    ) THEN
        RAISE EXCEPTION 'PLAN_INVALID';
    END IF;

    IF p_plan_code = 'trial_90_plus_90' THEN
        v_interval := 'free';
        v_status := 'trialing';
    ELSIF p_plan_code = 'micro_free' THEN
        v_interval := 'free';
        v_status := 'downgraded';
    ELSE
        v_interval := CASE WHEN p_plan_code = 'base_qtr_v1' THEN 'quarterly' ELSE 'yearly' END;
        v_status := 'active';
        SELECT base_price_paise INTO v_price
          FROM billing_plans
         WHERE plan_code = p_plan_code
           AND billing_interval = v_interval
           AND kind = 'base'
           AND is_active = true;
        IF v_price IS NULL THEN
            RAISE EXCEPTION 'PLAN_NOT_FOUND';
        END IF;
        IF v_period_end IS NULL OR v_period_end <= now() THEN
            RAISE EXCEPTION 'PERIOD_INVALID';
        END IF;
    END IF;

    IF p_plan_code = 'trial_90_plus_90' AND v_period_end IS NULL THEN
        v_period_end := now() + interval '90 days';
    END IF;

    UPDATE merchant_subscriptions
       SET plan_code = p_plan_code,
           billing_interval = v_interval,
           status = v_status,
           plan_price_paise = v_price,
           trial_ends_at = CASE
               WHEN p_plan_code = 'trial_90_plus_90' THEN v_period_end
               ELSE trial_ends_at
           END,
           current_period_start = CASE
               WHEN p_plan_code IN ('base_qtr_v1', 'base_yr_v1') THEN now()
               ELSE NULL
           END,
           current_period_end = CASE
               WHEN p_plan_code IN ('base_qtr_v1', 'base_yr_v1') THEN v_period_end
               ELSE NULL
           END,
           grace_until = CASE
               WHEN p_plan_code IN ('base_qtr_v1', 'base_yr_v1')
               THEN v_period_end + interval '7 days'
               ELSE NULL
           END
     WHERE merchant_id = p_merchant_id
     RETURNING * INTO result;

    IF result.merchant_id IS NULL THEN
        RAISE EXCEPTION 'MERCHANT_NOT_FOUND';
    END IF;
    RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION app.admin_reset_overrides(p_merchant_id uuid)
RETURNS merchant_subscriptions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    result merchant_subscriptions%ROWTYPE;
BEGIN
    IF NOT app.current_user_is_admin() THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    UPDATE merchant_subscriptions
       SET comp_until = NULL,
           comp_plan_code = NULL,
           plan_limits = '{}'::jsonb,
           override_notes = NULL,
           extra_staff_seats = 0,
           scheduled_extra_staff_seats = NULL,
           extra_storage_packs = 0
     WHERE merchant_id = p_merchant_id
     RETURNING * INTO result;
    IF result.merchant_id IS NULL THEN
        RAISE EXCEPTION 'MERCHANT_NOT_FOUND';
    END IF;
    RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION app.admin_adjust_credit(
    p_merchant_id uuid,
    p_delta_paise bigint,
    p_note varchar
)
RETURNS billing_credit_ledger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    result billing_credit_ledger%ROWTYPE;
    v_note varchar(240);
BEGIN
    IF NOT app.current_user_is_admin() THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    IF p_delta_paise IS NULL OR p_delta_paise = 0 OR abs(p_delta_paise) > 5000000 THEN
        RAISE EXCEPTION 'CREDIT_AMOUNT_INVALID';
    END IF;
    v_note := btrim(COALESCE(p_note, ''));
    IF v_note = '' THEN
        RAISE EXCEPTION 'CREDIT_NOTE_REQUIRED';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM merchants WHERE id = p_merchant_id) THEN
        RAISE EXCEPTION 'MERCHANT_NOT_FOUND';
    END IF;

    INSERT INTO billing_credit_ledger (merchant_id, delta_paise, source, note, created_by)
    VALUES (
        p_merchant_id,
        p_delta_paise,
        'admin_adjustment',
        LEFT(v_note, 240),
        app.current_user_id()
    )
    RETURNING * INTO result;
    RETURN result;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Platform-admin directory (audit actor labels + Security page).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.admin_list_admins()
RETURNS TABLE (
    id uuid,
    email text,
    status text,
    mfa_enabled boolean,
    created_at timestamptz,
    last_admin_action_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT u.id,
           u.primary_email,
           u.status,
           (u.totp_enabled_at IS NOT NULL AND u.totp_secret IS NOT NULL),
           u.created_at,
           (SELECT max(a.created_at) FROM admin_audit_log a WHERE a.actor_user_id = u.id)
    FROM users u
    WHERE u.is_platform_admin = true
    ORDER BY u.created_at ASC, u.id ASC;
$$;

-- ---------------------------------------------------------------------------
-- 7. Grants.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION app.admin_platform_stats() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.admin_daily_series(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.admin_merchant_usage(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.admin_set_subscription_plan(uuid, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.admin_reset_overrides(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.admin_adjust_credit(uuid, bigint, varchar) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.admin_list_admins() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION app.admin_platform_stats() TO app_admin;
GRANT EXECUTE ON FUNCTION app.admin_daily_series(integer) TO app_admin;
GRANT EXECUTE ON FUNCTION app.admin_merchant_usage(uuid) TO app_admin;
GRANT EXECUTE ON FUNCTION app.admin_set_subscription_plan(uuid, text, timestamptz) TO app_admin;
GRANT EXECUTE ON FUNCTION app.admin_reset_overrides(uuid) TO app_admin;
GRANT EXECUTE ON FUNCTION app.admin_adjust_credit(uuid, bigint, varchar) TO app_admin;
GRANT EXECUTE ON FUNCTION app.admin_list_admins() TO app_admin;
