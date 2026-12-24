-- 0047_admin_growth_metrics.sql
-- The founder overview reads aggregate activation metrics across all shops.
-- app_admin deliberately has no grants on orders/slot_bookings, so the
-- aggregates live in a SECURITY DEFINER resolver: RLS bypass is intended here
-- because only counts leave the function, never rows.
--
-- Definitions: activated = 10 confirmed orders within 30 days of signup;
-- weekly habit = activated shops with 3+ orders/bookings in the last 7 days.
-- Window: shops created in the last 90 days.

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
