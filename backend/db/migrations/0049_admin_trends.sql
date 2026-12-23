-- 0049_admin_trends.sql
-- 30-day daily series for the founder overview: new shops, collected revenue
-- and confirmed orders per day. Aggregate-only SECURITY DEFINER resolver for
-- the same reason as 0047/0048 - app_admin has no grants on orders.

CREATE OR REPLACE FUNCTION app.admin_daily_series()
RETURNS TABLE (day date, new_shops bigint, revenue_paise bigint, orders bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    WITH days AS (
        SELECT generate_series(current_date - 29, current_date, interval '1 day')::date AS day
    ),
    shop_stats AS (
        SELECT created_at::date AS day, count(*) AS c
        FROM merchants
        WHERE created_at >= current_date - 29
        GROUP BY 1
    ),
    revenue_stats AS (
        SELECT COALESCE(paid_at, created_at)::date AS day, sum(gross_amount_paise) AS amount
        FROM billing_invoices
        WHERE status = 'paid'
          AND COALESCE(paid_at, created_at) >= current_date - 29
        GROUP BY 1
    ),
    order_stats AS (
        SELECT confirmed_at::date AS day, count(*) AS c
        FROM orders
        WHERE confirmed_at >= current_date - 29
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

REVOKE ALL ON FUNCTION app.admin_daily_series() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.admin_daily_series() TO app_admin;
