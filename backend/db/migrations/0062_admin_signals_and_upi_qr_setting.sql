-- 0062_admin_signals_and_upi_qr_setting.sql
--
-- Founder console: MRR + renewals-ending soon in platform stats, a 60-day
-- daily series (frontend shows last 30 vs prior 30), and the activation
-- window aligned to the trial quarter (90 days). Also adds the merchant
-- setting that controls whether the UPI QR renders on the customer bill
-- (default on; the public payload omits the UPI link when off).

ALTER TABLE merchant_storefronts
    ADD COLUMN show_upi_qr boolean NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_orders_merchant_accepted_at
    ON orders (merchant_id, accepted_at)
    WHERE accepted_at IS NOT NULL;

DROP FUNCTION app.admin_platform_stats();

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
    dormant_shops bigint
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
                                        AT TIME ZONE 'Asia/Kolkata') >= 8),
        (SELECT count(*) FROM merchant_usage_snapshots u
          WHERE u.orders_accepted_total >= 10
            AND u.last_order_at < now() - interval '30 days');
$$;

CREATE OR REPLACE FUNCTION app.admin_daily_series()
RETURNS TABLE (day date, new_shops bigint, revenue_paise bigint, orders bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    WITH days AS (
        SELECT generate_series(current_date - 59, current_date, interval '1 day')::date AS day
    ),
    shop_stats AS (
        SELECT created_at::date AS day, count(*) AS c
        FROM merchants
        WHERE created_at >= current_date - 59
        GROUP BY 1
    ),
    revenue_stats AS (
        SELECT COALESCE(paid_at, created_at)::date AS day, sum(gross_amount_paise) AS amount
        FROM billing_invoices
        WHERE status = 'paid'
          AND COALESCE(paid_at, created_at) >= current_date - 59
        GROUP BY 1
    ),
    order_stats AS (
        SELECT accepted_at::date AS day, count(*) AS c
        FROM orders
        WHERE accepted_at >= current_date - 59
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
                   AND o.accepted_at IS NOT NULL
                   AND o.accepted_at <= c.created_at + interval '90 days'
               ) AS orders_first_quarter
        FROM cohort c
    ), activated AS (
        SELECT id FROM scored WHERE orders_first_quarter >= 10
    )
    SELECT (SELECT count(*)::integer FROM cohort),
           (SELECT count(*)::integer FROM activated),
           (SELECT count(*)::integer FROM activated a
             WHERE (
                (SELECT count(*) FROM orders o
                  WHERE o.merchant_id = a.id
                    AND o.accepted_at IS NOT NULL
                    AND o.accepted_at >= now() - interval '7 days')
                + (SELECT count(*) FROM slot_bookings b
                    WHERE b.merchant_id = a.id
                      AND b.created_at >= now() - interval '7 days'
                      AND b.booking_status IN ('confirmed', 'completed'))
             ) >= 3);
$$;

REVOKE ALL ON FUNCTION app.admin_platform_stats() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.admin_platform_stats() TO app_admin;
REVOKE ALL ON FUNCTION app.admin_daily_series() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.admin_daily_series() TO app_admin;
REVOKE ALL ON FUNCTION app.admin_growth_metrics() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.admin_growth_metrics() TO app_admin;

-- The public-order transaction (mode public_order) could not read the
-- storefront row at all, so show_upi_qr (and logo/tagline/WhatsApp on the
-- bill) were invisible there. Allow the scoped read.
CREATE POLICY merchant_storefronts_public_order_select ON merchant_storefronts
    FOR SELECT USING (
        merchant_id = app.current_merchant_id()
        AND app.access_mode() = 'public_order'
    );
