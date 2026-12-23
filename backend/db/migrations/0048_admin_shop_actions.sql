-- 0048_admin_shop_actions.sql
-- Founder actions on one shop (extend trial/paid period, allocate extra
-- seats, suspend/reactivate) plus platform-wide KPIs for the overview.
--
-- Each action is a narrow SECURITY DEFINER function that re-checks the admin
-- flag itself, so app_admin keeps its least-privilege grants (no direct
-- UPDATE on merchants, no access to billing_invoices).

-- ---------------------------------------------------------------------------
-- 1. Extend a trial or a paid period.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.admin_extend_subscription(
    p_merchant_id uuid,
    p_days integer
)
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
    IF p_days IS NULL OR p_days < 1 OR p_days > 3650 THEN
        RAISE EXCEPTION 'DAYS_INVALID';
    END IF;

    UPDATE merchant_subscriptions
       SET trial_ends_at = CASE
               WHEN status = 'trialing'
               THEN GREATEST(trial_ends_at, now()) + make_interval(days => p_days)
               ELSE trial_ends_at
           END,
           current_period_end = CASE
               WHEN status <> 'trialing'
               THEN GREATEST(COALESCE(current_period_end, now()), now())
                    + make_interval(days => p_days)
               ELSE current_period_end
           END,
           status = CASE WHEN status = 'trialing' THEN status ELSE 'active' END
     WHERE merchant_id = p_merchant_id
     RETURNING * INTO result;

    IF result.merchant_id IS NULL THEN
        RAISE EXCEPTION 'MERCHANT_NOT_FOUND';
    END IF;
    RETURN result;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Allocate extra staff seats (comp or paid out of band).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.admin_set_extra_seats(
    p_merchant_id uuid,
    p_seats integer
)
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
    IF p_seats IS NULL OR p_seats < 0 OR p_seats > 22 THEN
        RAISE EXCEPTION 'SEATS_INVALID';
    END IF;

    UPDATE merchant_subscriptions
       SET extra_staff_seats = p_seats,
           scheduled_extra_staff_seats = NULL
     WHERE merchant_id = p_merchant_id
     RETURNING * INTO result;

    IF result.merchant_id IS NULL THEN
        RAISE EXCEPTION 'MERCHANT_NOT_FOUND';
    END IF;
    RETURN result;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Suspend / reactivate a shop.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.admin_set_merchant_status(
    p_merchant_id uuid,
    p_status text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    result text;
BEGIN
    IF NOT app.current_user_is_admin() THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    IF p_status NOT IN ('active', 'suspended') THEN
        RAISE EXCEPTION 'STATUS_INVALID';
    END IF;

    UPDATE merchants SET status = p_status
     WHERE id = p_merchant_id
     RETURNING status INTO result;

    IF result IS NULL THEN
        RAISE EXCEPTION 'MERCHANT_NOT_FOUND';
    END IF;
    RETURN result;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Platform KPIs (counts and sums only - no tenant rows leave the function).
-- ---------------------------------------------------------------------------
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
    revenue_total_paise bigint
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
        (SELECT COALESCE(sum(orders_confirmed_total), 0) FROM merchant_usage_snapshots),
        (SELECT COALESCE(sum(gmv_paise_total), 0) FROM merchant_usage_snapshots),
        (SELECT COALESCE(sum(active_items), 0) FROM merchant_usage_snapshots),
        (SELECT COALESCE(sum(gross_amount_paise), 0) FROM billing_invoices
          WHERE status = 'paid'
            AND COALESCE(paid_at, created_at) >= now() - interval '30 days'),
        (SELECT COALESCE(sum(gross_amount_paise), 0) FROM billing_invoices
          WHERE status = 'paid');
$$;

-- ---------------------------------------------------------------------------
-- Grants.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION app.admin_extend_subscription(uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.admin_set_extra_seats(uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.admin_set_merchant_status(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.admin_platform_stats() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION app.admin_extend_subscription(uuid, integer) TO app_admin;
GRANT EXECUTE ON FUNCTION app.admin_set_extra_seats(uuid, integer) TO app_admin;
GRANT EXECUTE ON FUNCTION app.admin_set_merchant_status(uuid, text) TO app_admin;
GRANT EXECUTE ON FUNCTION app.admin_platform_stats() TO app_admin;
